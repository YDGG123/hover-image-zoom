#!/usr/bin/env python3
"""
规则探针：把「老规则 / 候选改法」拿到真实页面上验证，再决定要不要重写成正式规则。

和 live_check.py 的区别：
  live_check.py   验「脚本在这个站能不能正常悬停」，是端到端验收；
  rule_probe.py   验「这条改法能不能真的换到更大的图」，是规则素材验证。

一次探测做的事：
  1. 打开站点页面，收集页面上的图片地址（含 CSS 背景图），只留够大的；
  2. 把候选改法交给 Node 用真实 replace 语义算出改写地址；
  3. 带着页面 Referer 分别请求「原图地址」和「改写后地址」；
  4. 比对状态码、内容类型、像素面积；
  5. 每域至少 3 张样本、至少 2 张改写后面积变大，才判 pass。

用法：
  python3 tools/live-check/rule_probe.py --only bilibili 1688
  python3 tools/live-check/rule_probe.py --file /tmp/domains.txt --json /tmp/probe.json
  python3 tools/live-check/rule_probe.py --only aucfan.com --entry https://aucfan.com/ --images 6
  python3 tools/live-check/rule_probe.py --only x.com --proxy http://127.0.0.1:7897

注意：
  - 云主机直连海外站基本不通，结果会是 blocked，不代表规则无效；
  - 站点首页未必有图，图不够会自动标记 no-image，可用 --entry 指定更合适的页面。
"""

from __future__ import annotations

import argparse
import io
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone, timedelta
from pathlib import Path

import requests
from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
JS_REWRITE = Path(__file__).resolve().parent / "js_rewrite.mjs"

CST = timezone(timedelta(hours=8))
UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")

# 图片来源：<img> 与 CSS 背景图都收，很多站的原图只在背景图里
COLLECT_JS = r"""
() => {
  const out = [];
  const push = (url, w, h, kind) => {
    if (!url || typeof url !== 'string') return;
    if (/^(data|blob):/i.test(url)) return;
    if (url.startsWith('//')) url = location.protocol + url;
    try { url = new URL(url, location.href).href; } catch (e) { return; }
    out.push({ url, w: w || 0, h: h || 0, kind });
  };
  for (const img of document.querySelectorAll('img')) {
    const w = img.naturalWidth || 0, h = img.naturalHeight || 0;
    const rw = img.width || 0, rh = img.height || 0;
    push(img.currentSrc || img.src, w || rw, h || rh, 'img');
    const ss = img.getAttribute('srcset') || '';
    if (ss) {
      const last = ss.split(',').map(s => s.trim().split(/\s+/)[0]).filter(Boolean).pop();
      if (last) push(last, w || rw, h || rh, 'img');
    }
  }
  for (const el of document.querySelectorAll('*')) {
    const bg = getComputedStyle(el).backgroundImage;
    if (!bg || bg === 'none') continue;
    const m = /url\((["']?)(.*?)\1\)/.exec(bg);
    if (m) push(m[2], el.clientWidth || 0, el.clientHeight || 0, 'bg');
  }
  return out;
}
"""

COLLECT_LINKS_JS = r"""
() => {
  const host = location.hostname.replace(/^www\./, '');
  const bad = /(login|signin|sign-in|signup|register|about|privacy|terms|help|contact|cookie|agreement|policy|account|cart|checkout|logout|subscribe|download-app)/i;
  const seen = new Set();
  const out = [];
  for (const a of document.querySelectorAll('a[href]')) {
    let u;
    try { u = new URL(a.href, location.href); } catch (e) { continue; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
    if (u.hostname.replace(/^www\./, '') !== host) continue;
    const path = u.pathname || '/';
    if (path.length < 2) continue;
    if (bad.test(path)) continue;
    const key = u.origin + path;
    if (seen.has(key)) continue;
    seen.add(key);
    let score = 0;
    // 像「内容页」的路径优先：详情、图集、文章、帖子
    if (/(article|post|photo|image|gallery|pic|detail|item|product|news|view|thread|topic|story|album|works|illust|p\/\d)/i.test(path)) score += 3;
    if (/\d{3,}/.test(path)) score += 2;
    out.push({ url: u.href, score });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 10);
}
"""


def find_chromium() -> str | None:
    """优先用环境变量，其次系统装好的 chromium / chrome；Playwright 自带浏览器可能没下载。"""
    env = os.environ.get("CHROME_PATH")
    if env and Path(env).exists():
        return env
    for cand in ("/usr/local/bin/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser",
                 "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable",
                 "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"):
        if Path(cand).exists():
            return cand
    return None


def log(msg: str) -> None:
    print(msg, flush=True)


def domain_key(url: str) -> str:
    """bilibili.com → bilibili；auctions.yahoo.co.jp → auctions.yahoo.co.jp"""
    host = re.sub(r"^https?://", "", url).split("/")[0].split(":")[0]
    return host[4:] if host.startswith("www.") else host


def load_rules(rules_dir: Path, domain: str) -> dict | None:
    """读某个域的规则文件；先找 pilot，再找顶层。"""
    for base in (rules_dir / "pilot", rules_dir):
        f = base / f"{domain}.json"
        if f.exists():
            try:
                return json.loads(f.read_text(encoding="utf-8"))
            except Exception:
                return None
    return None


def rewrite_urls(urls: list[str], steps: list, loop: bool) -> list[dict]:
    """交给 Node 用真实 replace 语义算改写地址。"""
    if not urls or not steps:
        return [{"url": u, "rewritten": u, "applied": False} for u in urls]
    payload = json.dumps({"steps": steps, "loop": loop, "urls": urls}, ensure_ascii=False)
    try:
        proc = subprocess.run(
            ["node", str(JS_REWRITE)],
            input=payload, capture_output=True, text=True, timeout=60,
        )
    except Exception as e:  # noqa: BLE001
        log(f"    ! 改写计算失败：{e}")
        return [{"url": u, "rewritten": u, "applied": False} for u in urls]
    try:
        data = json.loads(proc.stdout or "{}")
    except Exception:
        data = {}
    results = data.get("results") or []
    if len(results) != len(urls):
        return [{"url": u, "rewritten": u, "applied": False} for u in urls]
    return results


def image_size(raw: bytes) -> tuple[int, int]:
    try:
        with Image.open(io.BytesIO(raw)) as im:
            return im.width, im.height
    except Exception:
        return (0, 0)


def is_bigger(before: dict, after: dict) -> bool:
    """改写后是否真的更大。

    优先比像素面积；但有些格式（AVIF 等）读不出尺寸，此时退回比字节数并留 15% 余量，
    避免「读不到尺寸就默认变大」把假阳性放过去。
    """
    if after.get("status") != 200 or not str(after.get("ctype", "")).startswith("image/"):
        return False
    area_b = before["w"] * before["h"]
    area_a = after["w"] * after["h"]
    if area_b > 0 and area_a > 0:
        return area_a > area_b
    bytes_b, bytes_a = before.get("bytes", 0), after.get("bytes", 0)
    if bytes_b > 0 and bytes_a > 0:
        return bytes_a > bytes_b * 1.15
    return False


def fetch(session: requests.Session, url: str, referer: str, timeout: float, max_bytes: int) -> dict:
    """取一张图，返回状态、类型、字节数和像素尺寸。"""
    try:
        with session.get(url, headers={"Referer": referer, "User-Agent": UA},
                         timeout=timeout, stream=True, allow_redirects=True) as r:
            ctype = (r.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if r.status_code != 200:
                return {"status": r.status_code, "ctype": ctype, "bytes": 0, "w": 0, "h": 0}
            if ctype and not ctype.startswith("image/"):
                return {"status": r.status_code, "ctype": ctype, "bytes": 0, "w": 0, "h": 0}
            chunks, total = [], 0
            for chunk in r.iter_content(32768):
                chunks.append(chunk)
                total += len(chunk)
                if total >= max_bytes:
                    break
            raw = b"".join(chunks)
            w, h = image_size(raw)
            return {"status": r.status_code, "ctype": ctype, "bytes": total, "w": w, "h": h}
    except Exception as e:  # noqa: BLE001
        return {"status": 0, "ctype": "", "bytes": 0, "w": 0, "h": 0, "error": type(e).__name__}


def collect_page(page, url: str, timeout: float, retries: int):
    """打开一个页面并收集图片，返回 (found, err)。"""
    last_err = None
    for attempt in range(retries + 1):
        if attempt:
            page.wait_for_timeout(1500)
        try:
            page.goto(url, wait_until="domcontentloaded", timeout=int(timeout * 2000))
            page.wait_for_timeout(1200)
            # 懒加载：滚一屏再回来，能多捞到图
            try:
                page.mouse.wheel(0, 2000)
                page.wait_for_timeout(800)
            except Exception:
                pass
            return page.evaluate(COLLECT_JS), None
        except Exception as e:  # noqa: BLE001
            last_err = e
    return None, last_err


def pick_candidates(found, min_side: int, min_area: int, max_images: int) -> list:
    """过滤：太小、重复，按面积从大到小取前 N。"""
    seen, cands = set(), []
    for it in found or []:
        u, w, h = it.get("url", ""), int(it.get("w") or 0), int(it.get("h") or 0)
        if not u or u in seen:
            continue
        # 用「长边 + 面积」双门槛：只看最短边会把 200×120 这类常见缩略图全滤掉
        if max(w, h) < min_side or w * h < min_area:
            continue
        seen.add(u)
        cands.append({"url": u, "w": w, "h": h, "kind": it.get("kind")})
    cands.sort(key=lambda x: x["w"] * x["h"], reverse=True)
    return cands[:max_images]


def rule_matches(rule: dict, url: str) -> bool:
    """规则的 match 条件是否成立（没有写 match 就当全站生效）。

    实际脚本是先看 match 再跑 steps，探针必须照做，否则「改得动但根本不触发」
    会被误判成有用。
    """
    pat = rule.get("match")
    if not pat:
        return True
    try:
        return re.search(pat, url, re.I) is not None
    except re.error:
        return False


def has_hit(cands, rules: dict) -> bool:
    """这批图上是否有任何一条规则能改写成功。"""
    for it in cands:
        for phase in ("hd", "clean"):
            for rule in rules.get(phase) or []:
                res = rewrite_urls([it["url"]], rule.get("steps") or [], rule.get("loop") is True)[0]
                if (res.get("applied") and res.get("rewritten") != it["url"]
                        and rule_matches(rule, it["url"])):
                    return True
    return False


def probe_domain(page, session, domain: str, entry: str, rules: dict,
                 min_side: int, min_area: int, max_images: int, timeout: float,
                 max_bytes: int, pause: float, retries: int = 1,
                 max_pages: int = 3, follow: bool = True) -> dict:
    rec = {
        "domain": domain, "entry": entry, "at": datetime.now(CST).isoformat(timespec="seconds"),
        "verdict": "", "triggered": [], "samples": [], "note": "",
        # 诊断：结论不理想时靠这些字段区分是「页面选错」还是「规则本身没用」
        "diag": {"images": [], "appliedAny": False, "rulesTried": 0,
                 "pages": [], "linksFound": 0, "tested": 0, "matchBlocked": 0},
    }

    # 首页常常只有小图标，所以「这一页拿不到够多的变大样本」就自动翻站内内容页继续找。
    # 判据看的是真实效果（截图变大），不是「规则改出了不同地址」——改了但没变大也要换页。
    found_all, visited, tested_from = [], [], set()
    max_total = max_images * 2          # 总共最多实测这么多张，避免翻页把请求数顶爆
    queue = [entry]

    while queue and len(visited) < max_pages:
        url = queue.pop(0)
        found, err = collect_page(page, url, timeout, retries)
        if err is not None:
            if not visited:
                rec["verdict"] = "blocked"
                rec["note"] = (f"页面打不开：{type(err).__name__}: {str(err).strip().splitlines()[0][:110]}"
                           f"（已重试 {retries} 次）")
                rec["diag"]["pages"] = [url]
                return rec
            visited.append(url)
            continue
        visited.append(url)
        found_all.extend(found or [])

        cands = pick_candidates(found_all, min_side, min_area, max_images)
        stems = set()
        for it in cands:
            if it["url"] in tested_from or len(tested_from) >= max_total:
                continue
            tested_from.add(it["url"])
            stems.add(it["url"])
            for phase in ("hd", "clean"):
                for rule in rules.get(phase) or []:
                    steps = rule.get("steps") or []
                    loop = rule.get("loop") is True
                    rec["diag"]["rulesTried"] += 1
                    res = rewrite_urls([it["url"]], steps, loop)[0]
                    changed = bool(res.get("applied")) and res.get("rewritten") != it["url"]
                    if changed and not rule_matches(rule, it["url"]):
                        # 改得动但匹配条件不放行：不是规则没用，是条件过窄，值得修
                        rec["diag"]["matchBlocked"] += 1
                        continue
                    if not changed:
                        continue
                    rec["diag"]["appliedAny"] = True
                    if res["rewritten"] in stems:
                        continue
                    stems.add(res["rewritten"])
                    before = fetch(session, it["url"], entry, timeout, max_bytes)
                    if pause:
                        time.sleep(pause)
                    after = fetch(session, res["rewritten"], entry, timeout, max_bytes)
                    if pause:
                        time.sleep(pause)
                    rec["samples"].append({
                        "from": it["url"], "to": res["rewritten"],
                        "rule": rule.get("id") or rule.get("name") or "",
                        "before": before, "after": after,
                        "areaBefore": before["w"] * before["h"],
                        "areaAfter": after["w"] * after["h"],
                        "bigger": bool(is_bigger(before, after)),
                    })

        wins = [s for s in rec["samples"] if s["bigger"]]
        if len(wins) >= 2 and len(rec["samples"]) >= 3:
            break
        if not follow or len(visited) >= max_pages:
            break
        try:
            links = page.evaluate(COLLECT_LINKS_JS) or []
        except Exception:  # noqa: BLE001
            links = []
        rec["diag"]["linksFound"] += len(links)
        queue.extend([l["url"] for l in links][: max_pages - len(visited)])

    cands = pick_candidates(found_all, min_side, min_area, max_total)
    rec["diag"]["pages"] = visited
    rec["diag"]["tested"] = len(tested_from)
    rec["diag"]["images"] = [
        {"url": c["url"][:300], "w": c["w"], "h": c["h"], "kind": c.get("kind")}
        for c in cands
    ]

    if not cands:
        rec["verdict"] = "no-image"
        rec["note"] = f"看了 {len(visited)} 个页面都没找到够大的图（可用 --entry 指定）"
        return rec

    wins = [s for s in rec["samples"] if s["bigger"]]
    if len(wins) >= 2 and len(rec["samples"]) >= 3:
        rec["verdict"] = "pass"
    elif rec["samples"] and len(wins) >= 1:
        rec["verdict"] = "partial"
        rec["note"] = f"{len(wins)}/{len(rec['samples'])} 张变大，未达 2/3 门槛"
    elif rec["samples"]:
        rec["verdict"] = "no-benefit"
        statuses = {s["after"]["status"] for s in rec["samples"]}
        if statuses and statuses <= {0, 403, 404}:
            rec["note"] = f"改写后全部失败（状态 {sorted(statuses)}），可能防盗链"
    else:
        rec["verdict"] = "no-rule-hit"
        sample_url = rec["diag"]["images"][0]["url"] if cands else ""
        rec["note"] = (f"{len(cands)} 张图上都没触发"
                       f"（例：{sample_url[:90]}）")
    return rec


def build_task_list(args) -> list[str]:
    if args.only:
        return args.only
    if args.file:
        return [ln.strip() for ln in Path(args.file).read_text(encoding="utf-8").splitlines()
                if ln.strip() and not ln.startswith("#")]
    # 默认：从分流结果里挑出「还没进 pilot、结构自测有通过」的域
    triage = ROOT / "legacy" / "TRIAGE.json"
    if not triage.exists():
        return []
    data = json.loads(triage.read_text(encoding="utf-8"))
    pilot = {p.stem for p in (ROOT / "rules" / "pilot").glob("*.json")}
    out = [d["domain"] for d in data.get("domains", [])
           if d["domain"] not in pilot and d.get("structural", 0) > 0]
    return out[: args.limit] if args.limit else out


def main() -> int:
    ap = argparse.ArgumentParser(description="真实站点规则探针")
    ap.add_argument("--only", nargs="*", help="指定域名，如 bilibili.com 1688.com")
    ap.add_argument("--file", help="域名清单文件，一行一个")
    ap.add_argument("--limit", type=int, default=0, help="默认清单模式下最多跑几个")
    ap.add_argument("--entry", help="自定义入口 URL（单个域时有效）")
    ap.add_argument("--images", type=int, default=5, help="每域最多取几张图（默认 5）")
    ap.add_argument("--min-side", type=int, default=200, help="图片长边下限（默认 200）")
    ap.add_argument("--min-area", type=int, default=20000,
                    help="图片面积下限（默认 20000，约等于 200×100；放行常见缩略图）")
    ap.add_argument("--timeout", type=float, default=20.0, help="单次请求超时秒数")
    ap.add_argument("--retries", type=int, default=1, help="页面打不开时重试次数（默认 1）")
    ap.add_argument("--max-pages", type=int, default=3, help="每域最多看几个页面（默认 3，含入口页）")
    ap.add_argument("--no-follow", action="store_true", help="只看入口页，不自动跳站内内容页")
    ap.add_argument("--max-bytes", type=int, default=6_000_000, help="单张图最多读多少字节")
    ap.add_argument("--pause", type=float, default=0.3, help="同站请求间隔秒数")
    ap.add_argument("--proxy", help="代理地址，如 http://127.0.0.1:7897")
    ap.add_argument("--json", dest="json_out", help="结果写入 JSON")
    ap.add_argument("--rules-dir", help="规则目录（默认仓库 rules/，自测时指向临时目录）")
    ap.add_argument("--resume", action="store_true", help="跳过 JSON 里已经测过的域")
    ap.add_argument("--headless", action="store_true", default=True)
    args = ap.parse_args()

    domains = [d.strip() for d in build_task_list(args) if d.strip()]
    if not domains:
        log("没有要测的域名")
        return 1

    done: dict[str, dict] = {}
    out_path = Path(args.json_out) if args.json_out else None
    if args.resume and out_path and out_path.exists():
        try:
            prev = json.loads(out_path.read_text(encoding="utf-8"))
            for r in prev.get("results", []):
                done[r["domain"]] = r
        except Exception:
            pass
    todo = [d for d in domains if d not in done]
    if done:
        log(f"续跑：已测 {len(done)} 个，本次剩 {len(todo)} 个")
    if not todo:
        log("全部已测过")
        return 0

    session = requests.Session()
    if args.proxy:
        session.proxies.update({"http": args.proxy, "https": args.proxy})

    results = list(done.values())
    chrome = find_chromium()
    with sync_playwright() as p:
        launch_kwargs = {"headless": args.headless, "args": ["--disable-blink-features=AutomationControlled"]}
        if chrome:
            launch_kwargs["executable_path"] = chrome
        if args.proxy:
            launch_kwargs["proxy"] = {"server": args.proxy}
        browser = p.chromium.launch(**launch_kwargs)
        ctx = browser.new_context(
            user_agent=UA, viewport={"width": 1440, "height": 900},
            locale="zh-CN", ignore_https_errors=True,
        )
        page = ctx.new_page()
        for i, domain in enumerate(todo, 1):
            rules_dir = Path(args.rules_dir) if args.rules_dir else (ROOT / "rules")
            rules = load_rules(rules_dir, domain)
            entry = args.entry or f"https://{domain}/"
            log(f"[{i}/{len(todo)}] {domain} …")
            if not rules:
                rec = {"domain": domain, "entry": entry, "verdict": "no-rule",
                       "samples": [], "note": "找不到该域的规则文件"}
            else:
                rec = probe_domain(page, session, domain, entry, rules,
                                   args.min_side, args.min_area, args.images, args.timeout,
                                   args.max_bytes, args.pause, args.retries,
                                   args.max_pages, not args.no_follow)
            results.append(rec)
            log(f"    → {rec['verdict']}"
                + (f"（{rec['note']}）" if rec.get("note") else "")
                + (f" 样本 {len(rec.get('samples') or [])}" if rec.get("samples") else ""))
            if out_path:
                out_path.parent.mkdir(parents=True, exist_ok=True)
                out_path.write_text(json.dumps(
                    {"generatedAt": datetime.now(CST).isoformat(timespec="seconds"),
                     "entryArgs": {"images": args.images, "minSide": args.min_side},
                     "results": results}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        ctx.close()
        browser.close()

    summary: dict[str, int] = {}
    for r in results:
        summary[r["verdict"]] = summary.get(r["verdict"], 0) + 1
    log("")
    log("结论汇总：" + "，".join(f"{k} {v}" for k, v in sorted(summary.items())))
    passed = [r["domain"] for r in results if r["verdict"] == "pass"]
    if passed:
        log("可重写进规则包：" + "、".join(passed))
    return 0


if __name__ == "__main__":
    sys.exit(main())