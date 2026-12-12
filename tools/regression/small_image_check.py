#!/usr/bin/env python3
"""
「小图判定」回归（离线）

5.11.0 把「太小的图不放大」从“页面显示尺寸”改成“原图文件像素”。每个用例单独一页，
避免图集分组把别的图带进来：

P1 小显示大原图：显示 45px、原图 800px → 放行（改动前按 51px 显示门槛会被拦）
P2 头像       ：显示 60px、原图 60px → 拦截（改动前会弹成一片糊图）
P3 中等原图   ：显示 300px、原图 240px → 放行，信息栏写「超出原图 2.5 倍」
P4 门槛关闭   ：同一张头像，门槛拉到 0 → 放行
P5 门槛调高   ：原图 400px、门槛 500 → 拦截
P6 未加载兜底 ：拿不到原图尺寸 + 显示 45px → 退回显示尺寸判定，拦截
P7 大原图     ：显示 320px、原图 1200px → 预览 640px，信息栏写「放大 2 倍」（不是超出原图）
P8 滚轮跟随   ：原图 320px，弹出 2 倍后滚轮放大 → 标注跟着变（>2 倍），不停在 2 倍
（拿不到原图尺寸的图本身没有像素可显示，预览也 reveal 不出来，所以只验「小显示被拦」。）

用法：
  python3 tools/regression/small_image_check.py
  python3 tools/regression/small_image_check.py --user-js /tmp/old.js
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
ORIGIN = 'https://size-case.test'
DOMAIN = 'size-case.test'

PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>size case</title>
<style>
  html,body{margin:0;background:#f7f8fa;font:14px/1.6 system-ui,sans-serif}
  .wrap{padding:60px;width:900px}
  img{display:block;border-radius:6px;outline:1px dashed rgba(0,0,0,.15)}
</style></head>
<body><div class="wrap"><img id="pic" alt="TARGET"></div>
<script>
  (function () {
    const img = document.getElementById('pic');
    const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='__W__' height='__H__'>"
      + "<rect width='__W__' height='__H__' fill='%233f7d4f'/></svg>";
    img.src = 'data:image/svg+xml;utf8,' + svg.replace(/__W__/g, '__FW__').replace(/__H__/g, '__FH__');
    img.style.width = '__DW__px';
    img.style.height = '__DH__px';
    if ('__HIDE_NATURAL__' === '1') {
      Object.defineProperty(img, 'naturalWidth', { get: () => 0, configurable: true });
      Object.defineProperty(img, 'naturalHeight', { get: () => 0, configurable: true });
    }
  })();
</script>
</body></html>"""


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def page_html(file_w, file_h, disp_w, disp_h, hide_natural=False):
    return (PAGE.replace('__FW__', str(file_w)).replace('__FH__', str(file_h))
                .replace('__DW__', str(disp_w)).replace('__DH__', str(disp_h))
                .replace('__HIDE_NATURAL__', '1' if hide_natural else '0'))


def state(page):
    return page.evaluate("""() => {
      const cs = Array.from(document.querySelectorAll('.image-zoom-container[data-iz-owner="fsm"]'));
      const c = cs[cs.length - 1];
      const info = c ? c.querySelector('#izImageInfo') : null;
      return { count: cs.length, info: info ? info.textContent.trim() : '' };
    }""")


def wait_until(page, fn, timeout=2.6, step=0.1):
    end = time.time() + timeout
    st = state(page)
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(int(step * 1000))
    return st


def run_case(ctx, source, shim, cfg, html, wheel=0):
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:200]))

    def handle(route):
        if route.request.url.startswith(ORIGIN):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
        else:
            route.abort()

    page.route('**/*', handle)
    page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen','true');")
    page.add_init_script("localStorage.setItem('gm:image_zoom_config_%s', %s);" % (DOMAIN, repr(json.dumps(cfg))))
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto(ORIGIN + '/page.html', wait_until='domcontentloaded', timeout=20000)
    page.wait_for_selector('#zoomSettings', timeout=8000)
    page.wait_for_timeout(600)

    pt = page.evaluate("""() => { const r = document.getElementById('pic').getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height }; }""")
    page.mouse.move(pt['x'] - 70, pt['y'] - 50, steps=3)
    page.mouse.move(pt['x'], pt['y'], steps=8)
    st = wait_until(page, lambda s: s['count'] > 0)
    first = st
    for _ in range(wheel):
        page.mouse.wheel(0, -120)
        page.wait_for_timeout(260)
    if wheel:
        page.wait_for_timeout(300)
        st = state(page)
    page.close()
    return st, pt, errs, first


BASE = {'minOriginalSize': 100, 'zoomMode': 'fixed', 'scale': 2, 'minScale': 1.4, 'delay': 0}


def main():
    ap = argparse.ArgumentParser(description='小图判定回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    args = ap.parse_args()

    user_js = Path(args.user_js)
    if not user_js.is_file():
        sys.exit('找不到 %s' % user_js)
    source = user_js.read_text(encoding='utf-8')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')

    cfg0 = dict(BASE); cfg0['minOriginalSize'] = 0
    cfgHigh = dict(BASE); cfgHigh['minOriginalSize'] = 500

    cases = [
        ('P1', '小显示大原图', BASE, page_html(800, 600, 45, 34), True, ''),
        ('P2', '头像小原图', BASE, page_html(60, 60, 60, 60), False, ''),
        ('P3', '中等原图', BASE, page_html(240, 180, 300, 225), True, '超出原图'),
        ('P4', '门槛关闭', cfg0, page_html(60, 60, 60, 60), True, ''),
        ('P5', '门槛调高', cfgHigh, page_html(400, 300, 380, 285), False, ''),
        ('P6', '未加载·小显示', BASE, page_html(800, 600, 45, 34, True), False, ''),
        ('P7', '大原图·放大', BASE, page_html(1200, 900, 320, 240), True, '放大 2 倍'),
    ]

    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')

        for tag, name, cfg, html, expect, info_word in cases:
            st, pt, errs, _ = run_case(ctx, source, shim, cfg, html)
            hit = st['count'] > 0
            print('[%s] %-12s 显示=%.0fx%.0f 容器=%d 信息栏=%r'
                  % (tag, name, pt['w'], pt['h'], st['count'], st['info']))
            if hit != expect:
                problems.append('%s/%s 期望%s，实际容器=%d' % (tag, name, '放行' if expect else '拦截', st['count']))
            if info_word and info_word not in st['info']:
                problems.append('%s/%s 信息栏缺少「%s」：%r' % (tag, name, info_word, st['info']))
            if errs:
                problems.append('%s/%s 页面报错 %s' % (tag, name, errs[0]))

        st, pt, errs, first = run_case(ctx, source, shim, BASE, page_html(320, 240, 320, 240), wheel=3)
        print('[P8] %-12s 显示=%.0fx%.0f 容器=%d 滚轮3档后信息栏=%r'
              % ('滚轮跟随', pt['w'], pt['h'], st['count'], st['info']))
        num = r'(?:放大|超出原图) ([0-9.]+) 倍'
        m0 = re.search(num, first.get('info') or '')
        m = re.search(num, st.get('info') or '')
        if not m or not m0:
            problems.append('P8/滚轮跟随 信息栏没有倍数：%r → %r' % (first.get('info'), st.get('info')))
        elif float(m.group(1)) <= float(m0.group(1)) + 0.1:
            problems.append('P8/滚轮跟随 倍数没跟着变（%s → %s）' % (m0.group(1), m.group(1)))
        if errs:
            problems.append('P8/滚轮跟随 页面报错 %s' % errs[0])
        browser.close()

    if problems:
        print('\nFAIL：')
        for x in problems:
            print(' -', x)
        return 1
    print('\nPASS：小显示大原图放行 / 头像拦截 / 中等原图超出原图 2.5 倍 / 门槛可关 / 门槛可调高 / 未加载兜底 / 大原图标放大 2 倍 / 滚轮后倍数跟随')
    return 0


if __name__ == '__main__':
    sys.exit(main())
