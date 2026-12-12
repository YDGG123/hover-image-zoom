#!/usr/bin/env python3
"""
「按一下才触发」下的图集翻页回归（离线）

翻页不该再受许可限制：预览已经显示着，←/→ 只是换下一张。以前翻一次就消耗一次许可，
连翻两张之后就得重新按键，5.11.0 起直接放行。这条链上还有两件容易被顺手改坏的事：
许可该拦的仍然要拦（没按键不弹）、看完一张后许可要照常作废。

H1 没按键就悬停       → 不弹（闸门仍然有效）
H2 按一下触发键再悬停 → 弹出，信息栏「1/2」
H3 预览中按 →         → 翻到「2/2」，不再要求按键
H4 再按 →             → 翻回「1/2」（连翻不消耗许可）
H5 再按 →             → 又到「2/2」（第三次仍然放行）
H6 移开鼠标 → 预览收起；再悬停 → 不弹（一次性语义没被翻页破坏）

用法：
  python3 tools/regression/hold_gallery_check.py
"""
import argparse
import json
import re
import sys
import time
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit('缺少 playwright：pip install playwright && playwright install chromium')

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ORIGIN = 'https://hold-gallery.test'
DOMAIN = 'hold-gallery.test'

PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>hold gallery</title>
<style>
  html,body{margin:0;background:#f7f8fa;font:14px/1.6 system-ui,sans-serif}
  .wrap{padding:60px;width:900px;display:flex;gap:40px}
  img{display:block;border-radius:6px;outline:1px dashed rgba(0,0,0,.18)}
</style></head>
<body><div class="wrap">
  <img id="a" alt="A"><img id="b" alt="B">
</div>
<script>
  function make(el, w, h, color, dw) {
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='" + w + "' height='" + h + "'>"
      + "<rect width='" + w + "' height='" + h + "' fill='" + color + "'/></svg>";
    el.src = 'data:image/svg+xml;utf8,' + svg;
    el.style.width = dw + 'px';
    el.style.height = Math.round(dw * h / w) + 'px';
  }
  make(document.getElementById('a'), 1200, 900, '%234a7f63', 320);
  make(document.getElementById('b'), 1000, 750, '%237a5c9e', 320);
</script>
</body></html>"""


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def state(page):
    return page.evaluate("""() => {
      const cs = Array.from(document.querySelectorAll('.image-zoom-container[data-iz-owner="fsm"]'));
      const c = cs[cs.length - 1];
      const info = c ? c.querySelector('#izImageInfo') : null;
      return { count: cs.length, info: info ? info.textContent.trim() : '' };
    }""")


def wait_for(page, fn, timeout=2.6):
    end = time.time() + timeout
    st = state(page)
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(100)
    return st


def point(page, sel):
    return page.evaluate("""(s) => { const r = document.querySelector(s).getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }""", sel)


def main():
    ap = argparse.ArgumentParser(description='按一下才触发 · 图集翻页')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    args = ap.parse_args()

    source = Path(args.user_js).read_text(encoding='utf-8')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')
    cfg = {'minOriginalSize': 0, 'zoomMode': 'fixed', 'scale': 2, 'minScale': 1.4, 'delay': 0,
           'showImageInfo': True}
    hold = {'enabled': True, 'key': 'h'}

    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:200]))
        page.route('**/*', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE)
                   if r.request.url.startswith(ORIGIN) else r.abort())
        page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen','true');")
        page.add_init_script("localStorage.setItem('gm:image_zoom_config_%s', %s);" % (DOMAIN, repr(json.dumps(cfg))))
        page.add_init_script("localStorage.setItem('gm:image_zoom_hold_trigger', %s);" % repr(json.dumps(hold)))
        page.add_init_script(shim)
        page.add_init_script(';(function boot(){\n'
                             '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                             + source + '\n})();')
        page.goto(ORIGIN + '/gallery.html', wait_until='domcontentloaded')
        page.wait_for_selector('#zoomSettings')
        page.wait_for_timeout(600)

        pa = point(page, '#a')
        # H1 没按键
        page.mouse.move(pa['x'] - 80, pa['y'] - 60, steps=3)
        page.mouse.move(pa['x'], pa['y'], steps=8)
        st = wait_for(page, lambda s: s['count'] > 0, timeout=1.6)
        print('[H1] 未按键悬停 容器=%d 信息栏=%r' % (st['count'], st['info']))
        if st['count']:
            problems.append('H1 未按键却弹出了预览')

        # H2 按键 + 悬停
        page.mouse.move(pa['x'] - 90, pa['y'] - 70, steps=3)
        page.wait_for_timeout(120)
        page.keyboard.press('h')
        page.wait_for_timeout(150)
        page.mouse.move(pa['x'], pa['y'], steps=8)
        st = wait_for(page, lambda s: s['count'] > 0)
        print('[H2] 按键后悬停 容器=%d 信息栏=%r' % (st['count'], st['info']))
        if not st['count'] or '1/2' not in st['info']:
            problems.append('H2 按键后没有弹出第一张：%r' % st['info'])

        # H3~H5 连翻三次
        for i, expect in enumerate(('2/2', '1/2', '2/2'), start=3):
            page.keyboard.press('ArrowRight')
            page.wait_for_timeout(800)
            st = state(page)
            print('[H%d] 按 → 第%d次 容器=%d 信息栏=%r' % (i, i - 2, st['count'], st['info']))
            if not st['count'] or expect not in st['info']:
                problems.append('H%d 翻页失败，期望 %s：%r' % (i, expect, st['info']))

        # H6 移开 → 收起 → 再悬停不弹
        page.mouse.move(pa['x'], pa['y'] + 420, steps=8)
        st = wait_for(page, lambda s: s['count'] == 0, timeout=2.4)
        page.wait_for_timeout(300)
        page.mouse.move(pa['x'] - 20, pa['y'], steps=8)
        st = wait_for(page, lambda s: s['count'] > 0, timeout=1.6)
        print('[H6] 移开后重新悬停 容器=%d（期望 0）' % st['count'])
        if st['count']:
            problems.append('H6 许可没有在收起后作废，重新悬停又弹了')

        if errs:
            problems.append('页面报错 %s' % errs[0])
        browser.close()

    if problems:
        print('\nFAIL：')
        for x in problems:
            print(' -', x)
        return 1
    print('\nPASS：未按键不弹 / 按键后弹出 / 连翻三次都放行 / 收起后许可作废')
    return 0


if __name__ == '__main__':
    sys.exit(main())
