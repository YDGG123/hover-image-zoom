#!/usr/bin/env python3
"""
真实站点悬停验收（无头 Chromium + GM 垫片）

用途：把 hover-image-zoom.user.js 注入真实页面，用真实鼠标移动触发悬停，
记录「是否触发 / 信息栏 / 预览比例 / 原图提升 / 页面报错」。只用于手动验收，
不进 CI（云端 IP 容易触发反爬，CI 会假红）。

用法：
  python3 tools/live-check/live_check.py                    # 跑默认 20 站
  python3 tools/live-check/live_check.py --limit 3
  python3 tools/live-check/live_check.py https://example.com/a https://example.com/b
  python3 tools/live-check/live_check.py --only bilibili --json /tmp/live.json --shots /tmp/shots

依赖：pip install playwright && playwright install chromium
"""
import argparse
import json
import os
import statistics
import re
import sys
import time
from pathlib import Path
from urllib.parse import urlparse

try:
    from playwright.sync_api import sync_playwright, TimeoutError as PWTimeout
except ImportError:
    sys.exit('缺少 playwright：pip install playwright && playwright install chromium')

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
USER_JS = ROOT / 'hover-image-zoom.user.js'
SHIM = HERE / 'gm-shim.js'


def _userscript_version():
    m = re.search(r'@version\s+([\d.]+)', USER_JS.read_text(encoding='utf-8')[:4000])
    return m.group(1) if m else ''


CUR_VERSION = _userscript_version()

UA = ('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')

# 候选图：面积优先，至少 200×120，且没有 display:none / visibility:hidden
CANDIDATE_JS = """() => {
  const M = 200, N = 120;
  const list = [...document.images].filter((im) => {
    if (!im.complete || im.naturalWidth < M || im.naturalHeight < N) return false;
    const cs = getComputedStyle(im);
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    return im.getClientRects().length > 0;
  });
  list.sort((a, b) => (b.naturalWidth * b.naturalHeight) - (a.naturalWidth * a.naturalHeight));
  window.__hvCheckImgs = list.slice(0, 12);
  return window.__hvCheckImgs.map((im) => {
    const r = im.getBoundingClientRect();
    return {
      src: (im.currentSrc || im.src).slice(0, 160),
      nw: im.naturalWidth, nh: im.naturalHeight,
      top: Math.round(r.top + scrollY), w: Math.round(r.width), h: Math.round(r.height),
    };
  });
}"""

BG_CANDIDATE_JS = r"""() => {
  const M = 200, N = 120;
  const urlOf = (bg) => {
    const m = /url\(["']?(.*?)["']?\)/.exec(bg || '');
    return m ? m[1].slice(0, 160) : '';
  };
  const list = [...document.querySelectorAll('body *')].filter((el) => {
    if (el.tagName === 'IMG') return false;
    const cs = getComputedStyle(el);
    if (!cs.backgroundImage || cs.backgroundImage === 'none' || !cs.backgroundImage.includes('url(')) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width >= M && r.height >= N && el.getClientRects().length > 0;
  });
  list.sort((a, b) => {
    const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    return (rb.width * rb.height) - (ra.width * ra.height);
  });
  window.__hvCheckBgs = list.slice(0, 12);
  return window.__hvCheckBgs.map((el) => {
    const r = el.getBoundingClientRect();
    return { kind: 'bg', src: urlOf(getComputedStyle(el).backgroundImage),
             nw: 0, nh: 0, top: Math.round(r.top + scrollY),
             w: Math.round(r.width), h: Math.round(r.height) };
  });
}"""

HOVER_BOX_JS = """([kind, i]) => {
  const arr = kind === 'bg' ? window.__hvCheckBgs : window.__hvCheckImgs;
  const el = arr && arr[i];
  if (!el) return null;
  el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top };
}"""

MEASURE_BOX_JS = """([kind, i]) => {
  const arr = kind === 'bg' ? window.__hvCheckBgs : window.__hvCheckImgs;
  const el = arr && arr[i];
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height, top: r.top };
}"""

# 触发后读状态：#izImageInfo 所在的 fixed 容器就是预览层
STATE_JS = """() => {
  const info = document.querySelector('#izImageInfo');
  const visible = !!(info && info.getClientRects().length);
  let root = info;
  while (root && getComputedStyle(root).position !== 'fixed') root = root.parentElement;
  const im = root ? root.querySelector('img') : null;
  const r = im ? im.getBoundingClientRect() : null;
  return {
    shown: visible,
    text: info ? info.textContent.trim().slice(0, 160) : '',
    prev: im ? {
      src: (im.currentSrc || im.src).slice(0, 160),
      nw: im.naturalWidth, nh: im.naturalHeight,
      w: Math.round(r.width), h: Math.round(r.height),
    } : null,
    inited: document.documentElement.getAttribute('data-hv-inited'),
    izCount: document.querySelectorAll('[class*="iz-"]').length,
  };
}"""


def find_chromium():
    env = os.environ.get('CHROME_PATH')
    if env and Path(env).exists():
        return env
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def load_sites(args):
    if args.urls:
        return [{'name': urlparse(u).netloc or u, 'url': u} for u in args.urls]
    path = Path(args.sites) if args.sites else HERE / 'sites.json'
    data = json.loads(path.read_text(encoding='utf-8'))
    sites = data['sites'] if isinstance(data, dict) else data
    if args.only:
        sites = [s for s in sites if any(k.lower() in (s['name'] + s['url']).lower() for k in args.only)]
    if args.limit:
        sites = sites[:args.limit]
    return sites


def classify(record):
    if record.get('http') and record['http'] >= 400:
        return 'blocked'
    title = record.get('title') or ''
    for token in ('安全验证', '验证码', 'Access Denied', 'Just a moment', '人机验证', 'Forbidden'):
        if token.lower() in title.lower():
            return 'blocked'
    if record.get('triggered'):
        return 'pass'
    if not record.get('candidates'):
        return 'no-image'
    return 'no-trigger'


def run_site(browser, site, args, index):
    started = time.time()
    record = {'name': site.get('name') or site['url'], 'url': site['url']}
    errors, console_errors = [], []
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN',
                              user_agent=UA, ignore_https_errors=True)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e).split('\n')[0][:240]))
    page.on('console', lambda m: console_errors.append(m.text[:200]) if m.type == 'error' else None)

    # 首装介绍层 / 更新弹窗会挡住悬停，预热时标记为已读
    page.add_init_script("""
      try {
        localStorage.setItem('gm:image_zoom_intro_seen', 'true');
        for (const k of Object.keys(localStorage)) {
          if (k.startsWith('gm:image_zoom_update_seen_')) localStorage.setItem(k, 'true');
        }
        localStorage.setItem('gm:image_zoom_update_seen_' + __CUR_VERSION__, 'true');
      } catch (e) {}
    """.replace('__CUR_VERSION__', CUR_VERSION))
    page.add_init_script(SHIM.read_text(encoding='utf-8'))
    # document_start 时 documentElement 可能还没建好，脚本会读它的属性 → 等一拍再启动
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + USER_JS.read_text(encoding='utf-8') + '\n})();')

    try:
        resp = page.goto(site['url'], wait_until='domcontentloaded', timeout=args.timeout * 1000)
        record['http'] = resp.status if resp else None
    except PWTimeout:
        record['http'] = None
        record['error'] = 'goto-timeout'
    page.wait_for_timeout(2200)

    # 滚动触发懒加载，再回到顶部
    for _ in range(4):
        page.mouse.wheel(0, 700)
        page.wait_for_timeout(450)
    page.wait_for_timeout(600)
    page.evaluate('scrollTo(0, 0)')
    page.wait_for_timeout(500)

    record['title'] = page.title()[:120]
    try:
        candidates = []
        if args.mode in ('img', 'both'):
            for i, item in enumerate(page.evaluate(CANDIDATE_JS)):
                item.update(kind='img', idx=i)
                candidates.append(item)
        if args.mode in ('bg', 'both'):
            for i, item in enumerate(page.evaluate(BG_CANDIDATE_JS)):
                item.update(kind='bg', idx=i)
                candidates.append(item)
        record['candidates'] = candidates
    except Exception as e:
        record['candidates'] = []
        record['error'] = f'collect: {e}'

    hit = None
    # both 模式下 <img> 与背景图各自保留试错预算，避免图片多的页面永远轮不到背景图
    img_cands = [c for c in record['candidates'] if c['kind'] == 'img'][:args.images]
    bg_cands = [c for c in record['candidates'] if c['kind'] == 'bg'][:args.images]
    for cand in img_cands + bg_cands:
        kind, idx = cand['kind'], cand['idx']
        try:
            box = page.evaluate(HOVER_BOX_JS, [kind, idx])
            if not box or box['w'] < 40 or box['h'] < 30:
                continue
            page.wait_for_timeout(350)
            box = page.evaluate(MEASURE_BOX_JS, [kind, idx])
            if not box or box['y'] < 0 or box['y'] > 880 or box['w'] < 40:
                continue
            page.mouse.move(box['x'] + box['w'] / 2, box['y'] + box['h'] / 2)
            page.wait_for_timeout(1300)
            state = page.evaluate(STATE_JS)
            if state.get('shown'):
                hit = {'candidate': cand, 'state': state}
                break
            page.mouse.move(4, 4)
            page.wait_for_timeout(250)
        except Exception as e:
            record.setdefault('attemptErrors', []).append(str(e)[:160])

    record['inited'] = page.evaluate("document.documentElement.getAttribute('data-hv-inited')")
    record['izCount'] = page.evaluate("document.querySelectorAll('[class*=\"iz-\"]').length")
    record['pageErrors'] = errors[:8]
    record['scriptErrors'] = [e for e in errors if any(k in e for k in
                              ('image_zoom', 'HoverVista', 'hovervista', 'izImage', 'izPanel', 'izModal', 'refreshPack'))]

    if hit:
        cand, state = hit['candidate'], hit['state']
        prev = state.get('prev') or {}
        record['triggered'] = True
        record['info'] = state.get('text', '')
        record['kind'] = cand.get('kind', 'img')
        record['source'] = {'src': cand['src'], 'nw': cand.get('nw', 0), 'nh': cand.get('nh', 0),
                            'shownW': cand['w'], 'shownH': cand['h']}
        record['preview'] = prev or None
        if prev.get('nw') and cand.get('nh'):
            src_ratio = cand['nw'] / cand['nh']
            prev_ratio = prev['w'] / prev['h'] if prev.get('h') else 0
            record['aspectDeltaPct'] = round(abs(prev_ratio - src_ratio) / src_ratio * 100, 2)
        record['upgraded'] = bool(prev.get('nw') and cand.get('nw') and prev['nw'] > cand['nw'] * 1.05)
    else:
        record['triggered'] = False

    if args.shots and record.get('triggered'):
        Path(args.shots).mkdir(parents=True, exist_ok=True)
        shot = Path(args.shots) / f'{index:02d}-{record["name"].replace("/", "_")}.png'
        try:
            page.screenshot(path=str(shot))
            record['shot'] = str(shot)
        except Exception:
            pass

    record['result'] = classify(record)
    record['elapsed'] = round(time.time() - started, 1)
    ctx.close()
    return record


def main():
    ap = argparse.ArgumentParser(description='真实站点悬停验收')
    ap.add_argument('urls', nargs='*', help='要测的 URL（省略则跑 sites.json）')
    ap.add_argument('--sites', help='站点清单 JSON')
    ap.add_argument('--only', nargs='+', help='按名称/域名过滤')
    ap.add_argument('--limit', type=int, help='只跑前 N 个')
    ap.add_argument('--images', type=int, default=6, help='每类候选最多试几个（默认 6；both 时 img/bg 各 6）')
    ap.add_argument('--mode', choices=('img', 'bg', 'both'), default='both',
                    help='测 <img> / CSS 背景图 / 两者都测（默认 both）')
    ap.add_argument('--timeout', type=int, default=40, help='单页加载超时秒数（默认 40）')
    ap.add_argument('--json', help='把逐站结果写成 JSON')
    ap.add_argument('--shots', help='命中时截图保存目录')
    ap.add_argument('--retries', type=int, default=1,
                    help='no-image / no-trigger 时换新上下文重试次数（默认 1，抵消反爬抖动）')
    ap.add_argument('--headful', action='store_true', help='显示浏览器窗口')
    args = ap.parse_args()

    if not USER_JS.exists():
        sys.exit(f'找不到 {USER_JS}')
    sites = load_sites(args)
    if not sites:
        sys.exit('没有要测的站点')

    with sync_playwright() as p:
        chrome = find_chromium()
        launch_args = ['--no-sandbox', '--disable-dev-shm-usage',
                       '--disable-blink-features=AutomationControlled',
                       '--disable-web-security', '--lang=zh-CN']
        browser = p.chromium.launch(
            executable_path=chrome, headless=not args.headful, args=launch_args,
        ) if chrome else p.chromium.launch(headless=not args.headful, args=launch_args)

        results = []
        for i, site in enumerate(sites, 1):
            print(f'[{i}/{len(sites)}] {site.get("name") or site["url"]} …', flush=True)
            for attempt in range(args.retries + 1):
                try:
                    rec = run_site(browser, site, args, i)
                except Exception as e:
                    rec = {'name': site.get('name'), 'url': site['url'], 'result': 'crash',
                           'error': str(e)[:240]}
                if rec['result'] not in ('no-image', 'no-trigger') or attempt >= args.retries:
                    break
                print('  重试一次（首次未见图/未触发）…', flush=True)
            results.append(rec)
            flag = {'pass': '✅', 'no-trigger': '⚠️ ', 'no-image': '➖', 'blocked': '⛔', 'crash': '💥'}.get(rec['result'], '?')
            extra = rec.get('info') or rec.get('error') or ''
            print(f'  {flag} {rec["result"]}  {extra[:90]}', flush=True)
        browser.close()

    passed = sum(1 for r in results if r['result'] == 'pass')
    print(f'\n汇总：{passed}/{len(results)} 触发成功')
    print(f'{"站点":<20} {"结果":<11} {"信息栏":<36} {"比例偏差":<8} 备注')
    for r in results:
        info = (r.get('info') or '')[:34]
        delta = f'{r["aspectDeltaPct"]:.2f}%' if r.get('aspectDeltaPct') is not None else '-'
        note = ''
        if r.get('scriptErrors'):
            note = '脚本报错: ' + r['scriptErrors'][0][:40]
        elif r.get('error'):
            note = r['error'][:40]
        elif r.get('pageErrors'):
            note = f'页面报错 {len(r["pageErrors"])} 条'
        print(f'{r["name"][:18]:<20} {r["result"]:<11} {info:<36} {delta:<8} {note}')

    if args.json:
        Path(args.json).parent.mkdir(parents=True, exist_ok=True)
        Path(args.json).write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding='utf-8')
        print(f'\nJSON 已写入 {args.json}')


if __name__ == '__main__':
    main()
