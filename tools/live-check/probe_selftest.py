#!/usr/bin/env python3
"""
规则探针自测：用本地假站把各种结论全部走一遍，确认判定不会漏判也不会误判。

覆盖的场景：
  1. 缩略图改写成大图        → pass
  2. 改写后图更小            → no-benefit
  3. 改写后地址 404          → no-benefit（并提示防盗链可能）
  4. 规则匹配不上页面图片    → no-rule-hit
  5. 图片本身太小            → no-image
  6. 页面打不开              → blocked
  7. 首页没图、自动跳内容页  → pass
  8. 关掉跳转时同一入口      → no-image
  9. 首页有图但没收益、仍翻页找到有效页 → pass
  10. 规则的匹配条件不成立      → no-rule-hit
  11. 规则的匹配条件成立        → pass

不联网，只依赖本地回环端口，可进 CI。
运行：python3 tools/live-check/probe_selftest.py
"""

from __future__ import annotations

import functools
import http.server
import json
import socket
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
PROBE = HERE / "rule_probe.py"

# 假站里放的东西
THUMB = (200, 120)      # 页面上的缩略图
BIG = (1600, 1000)      # 改写后的大图
TINY = (60, 40)         # 比缩略图还小的图，用来验证「改写后更小」被判无收益
SMALL_PAGE = (80, 60)   # 比 --min-side 小的图，用来验证 no-image


def make_image(path: Path, size: tuple[int, int]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.new("RGB", size, (90, 140, 200)).save(path, "JPEG", quality=80)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def serve(root: Path, port: int) -> http.server.ThreadingHTTPServer:
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    httpd.daemon_threads = True
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def run_probe(domain: str, entry: str, rules_dir: Path, images: int = 5,
              extra: list[str] | None = None) -> dict:
    out = Path(tempfile.mkdtemp(prefix="probe-selftest-")) / "out.json"
    cmd = [
        sys.executable, str(PROBE),
        "--only", domain,
        "--entry", entry,
        "--rules-dir", str(rules_dir),
        "--images", str(images),
        "--timeout", "6",
        "--pause", "0",
        "--json", str(out),
    ]
    cmd.extend(extra or [])
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if not out.exists():
        raise RuntimeError(f"探针没产出结果：\n{proc.stdout}\n{proc.stderr}")
    data = json.loads(out.read_text(encoding="utf-8"))
    return data["results"][0]


def write_rules(rules_dir: Path, domain: str, steps: list, loop: bool = False,
                match: str | None = None) -> None:
    rules_dir.mkdir(parents=True, exist_ok=True)
    payload = {
        "domain": domain,
        "label": domain,
        "hd": [{"id": f"selftest-{domain}-1", "name": "自测规则", "loop": loop,
                "steps": steps, **({"match": match} if match else {})}],
        "source": [], "clean": [],
    }
    (rules_dir / f"{domain}.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def main() -> int:
    root = Path(tempfile.mkdtemp(prefix="probe-site-"))
    shots = root / "site"
    shots.mkdir(parents=True)
    for i in range(1, 5):
        make_image(shots / f"thumb{i}.jpg", THUMB)
        make_image(shots / f"big{i}.jpg", BIG)
        make_image(shots / f"tiny{i}.jpg", TINY)
        make_image(shots / f"small{i}.jpg", SMALL_PAGE)
        make_image(shots / f"mid{i}.jpg", (400, 300))
    (shots / "index.html").write_text(
        "<html><body>"
        + "".join(f'<img src="thumb{i}.jpg">' for i in range(1, 5))
        + "</body></html>", encoding="utf-8")
    (shots / "landing.html").write_text(
        "<html><body>"
        + '<img src="small1.jpg"><img src="small2.jpg">'
        + '<a href="article/1.html">文章详情</a>'
        + '<a href="about.html">关于我们</a>'
        + "</body></html>", encoding="utf-8")
    (shots / "hasfig.html").write_text(
        "<html><body>"
        + "".join(f'<img src="thumb{i}.jpg">' for i in range(1, 5))
        + '<a href="article/2.html">看图</a>'
        + "</body></html>", encoding="utf-8")
    art = shots / "article"
    art.mkdir(parents=True, exist_ok=True)
    (art / "1.html").write_text(
        "<html><body>"
        + "".join(f'<img src="/site/thumb{i}.jpg">' for i in range(1, 5))
        + "</body></html>", encoding="utf-8")
    (art / "2.html").write_text(
        "<html><body>"
        + "".join(f'<img src="/site/mid{i}.jpg">' for i in range(1, 5))
        + "</body></html>", encoding="utf-8")
    (shots / "small.html").write_text(
        "<html><body>"
        + "".join(f'<img src="small{i}.jpg">' for i in range(1, 5))
        + "</body></html>", encoding="utf-8")

    port = free_port()
    httpd = serve(root, port)
    base = f"http://127.0.0.1:{port}/site"
    rules_dir = Path(tempfile.mkdtemp(prefix="probe-rules-"))

    cases = [
        {
            "name": "缩略图改写到大图应判 pass",
            "domain": "pass.test",
            "entry": f"{base}/index.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"big$1.jpg"]],
            "want": "pass",
        },
        {
            "name": "改写后更小应判 no-benefit",
            "domain": "smaller.test",
            "entry": f"{base}/index.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"tiny$1.jpg"]],
            "want": "no-benefit",
        },
        {
            "name": "改写后 404 应判 no-benefit",
            "domain": "missing.test",
            "entry": f"{base}/index.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"nope$1.jpg"]],
            "want": "no-benefit",
        },
        {
            "name": "规则匹配不上应判 no-rule-hit",
            "domain": "nomatch.test",
            "entry": f"{base}/index.html",
            "steps": [[r"never_match_this\.jpg", "i", "x.jpg"]],
            "want": "no-rule-hit",
        },
        {
            "name": "图片太小应判 no-image",
            "domain": "tiny.test",
            "entry": f"{base}/small.html",
            "steps": [[r"small(\d)\.jpg", "i", r"big$1.jpg"]],
            "want": "no-image",
        },
        {
            "name": "页面打不开应判 blocked",
            "domain": "blocked.test",
            "entry": f"http://127.0.0.1:{free_port()}/nope.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"big$1.jpg"]],
            "want": "blocked",
        },
        {
            "name": "首页没图时应自动跳到内容页命中",
            "domain": "follow.test",
            "entry": f"{base}/landing.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"big$1.jpg"]],
            "want": "pass",
        },
        {
            "name": "关掉跳转时同一入口应判 no-image",
            "domain": "nofollow.test",
            "entry": f"{base}/landing.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"big$1.jpg"]],
            "want": "no-image",
            "extra": ["--no-follow"],
        },
        {
            "name": "首页有图但没收益时仍应翻页",
            "domain": "follow2.test",
            "entry": f"{base}/hasfig.html",
            "steps": [[r"mid(\d)\.jpg", "i", r"big$1.jpg"]],
            "want": "pass",
        },
        {
            "name": "匹配条件不成立应判 no-rule-hit",
            "domain": "matchfail.test",
            "entry": f"{base}/index.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"big$1.jpg"]],
            "match": "only-some-other-host\\.com",
            "want": "no-rule-hit",
        },
        {
            "name": "匹配条件成立仍应判 pass",
            "domain": "matchok.test",
            "entry": f"{base}/index.html",
            "steps": [[r"thumb(\d)\.jpg", "i", r"big$1.jpg"]],
            "match": r"thumb\d",
            "want": "pass",
        },
        {
            "name": "没有规则文件应判 no-rule",
            "domain": "norule.test",
            "entry": f"{base}/index.html",
            "steps": None,
            "want": "no-rule",
        },
    ]

    failed = 0
    try:
        for c in cases:
            if c["steps"] is not None:
                write_rules(rules_dir, c["domain"], c["steps"], match=c.get("match"))
            try:
                rec = run_probe(c["domain"], c["entry"], rules_dir, extra=c.get("extra"))
            except Exception as e:  # noqa: BLE001
                print(f"  ✗ {c['name']}：探针异常 {e}")
                failed += 1
                continue
            got = rec.get("verdict")
            mark = "✓" if got == c["want"] else "✗"
            if got != c["want"]:
                failed += 1
            detail = rec.get("note") or ""
            print(f"  {mark} {c['name']}（期望 {c['want']}，实际 {got}）{detail}")
    finally:
        httpd.shutdown()

    if failed:
        print(f"✗ 探针自测失败 {failed} 项（共 {len(cases)} 项）")
        return 1
    print(f"✓ 探针自测通过：{len(cases)} 个场景的判定都符合预期")
    return 0


if __name__ == "__main__":
    sys.exit(main())