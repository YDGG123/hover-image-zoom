#!/usr/bin/env python3
"""
「缩略图外套链接」回归（离线）

老式画廊把缩略图包在链接里，链接指向原图（GreasyFork 的用户截图、论坛附件、
博客图集、维基文件页都是这套）。5.11.0 起把链接地址也当原图候选，能换就换：
缩略图只有 200px 时不再硬放成糊图。

每个用例单独一页，避免图集把别的图带进来：

A1 链接指原图   ：缩略图 200px，外层链接指 1600px → 预览换成 1600px（≠ 糊图）
A2 链接指网页   ：外层链接指一个网页 → 探测失败即放弃，保持缩略图、不报错
A3 链里多张图   ：一个链接里两张图（整卡图集）→ 不拿链接地址当原图
A4 链接是脚本   ：href="javascript:..." → 忽略，不报错
A5 无链接       ：单张缩略图 → 与改动前一致
A6 原图很慢     ：原图 1.2 秒才回来 → 等待期间信息栏出现「正在取原图…」，换完自动消失

用法：
  python3 tools/regression/anchor_source_check.py
  python3 tools/regression/anchor_source_check.py --headed
"""
import argparse
import json
import sys
import time
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit('缺少 playwright：pip install playwright && playwright install chromium')

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ORIGIN = 'https://anchor-case.test'
DOMAIN = 'anchor-case.test'


def png(w, h, rgb):
    """造一张纯色 PNG：这里用位图而不是 SVG —— 脚本对「候选是不是动画」只认位图文件头，
    SVG 会被判成读不出而放弃升级，测出来的结论不可信。

    自己拼 PNG 字节（zlib + crc32），不依赖 Pillow：CI 上没装 PIL，之前这条用例
    在推送后直接把 workflow 打红了。"""
    import struct
    import zlib

    def chunk(tag, data):
        return (struct.pack('>I', len(data)) + tag + data +
                struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff))

    row = b'\x00' + bytes(rgb) * w
    raw = row * h
    ihdr = struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)   # 8bit RGB，无隔行
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) +
            chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


THUMB = png(200, 150, (74, 127, 99))
BIG = png(1600, 1200, (122, 92, 158))

PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>anchor</title>
<style>
  html,body{margin:0;background:#fff;font:14px/1.6 system-ui,sans-serif}
  .wrap{padding:60px;width:900px}
  img{display:block;outline:1px dashed rgba(0,0,0,.15)}
  a{display:inline-block}
</style></head>
<body><div class="wrap">__BODY__</div></body></html>"""

CASES = {
    'A1': '<a id="link" href="/i/full.png"><img id="pic" src="/i/thumb.png" width="200" height="150" alt="T"></a>',
    'A2': '<a id="link" href="/post/1"><img id="pic" src="/i/thumb.png" width="200" height="150" alt="T"></a>',
    'A3': '<a id="link" href="/i/full.png"><img id="pic" src="/i/thumb.png" width="120" height="90" alt="T">'
          '<img src="/i/thumb.png" width="120" height="90" alt="U"></a>',
    'A4': '<a id="link" href="javascript:void(0)"><img id="pic" src="/i/thumb.png" width="200" height="150" alt="T"></a>',
    'A5': '<img id="pic" src="/i/thumb.png" width="200" height="150" alt="T">',
    'A6': '<a id="link" href="/i/slow.png"><img id="pic" src="/i/thumb.png" width="200" height="150" alt="T"></a>',
}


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
      const z = c ? c.querySelector('img') : null;
      const r = c ? c.getBoundingClientRect() : null;
      return {
        count: cs.length,
        info: info ? info.textContent.trim() : '',
        wait: !!(c && c.querySelector('.hv-hdwait')),
        sawWait: !!window.__sawWait,
        sawWaitText: window.__sawWaitText || '',
        shown: z ? [z.naturalWidth, z.naturalHeight] : null,
        box: r ? [Math.round(r.width), Math.round(r.height)] : null
      };
    }""")


def wait_for(page, fn, timeout=5.0):
    end = time.time() + timeout
    st = state(page)
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(100)
    return st


def run_case(browser, source, shim, cfg, name, problems):
    body = CASES[name]
    html = PAGE.replace('__BODY__', body)
    ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:160]))

    def route(r):
        u = r.request.url
        if u.startswith(ORIGIN + '/i/thumb.png'):
            return r.fulfill(status=200, content_type='image/png', body=THUMB)
        if u.startswith(ORIGIN + '/i/full.png'):
            return r.fulfill(status=200, content_type='image/png', body=BIG)
        if u.startswith(ORIGIN + '/i/slow.png'):
            time.sleep(1.2)          # 模拟真机上的慢原图：等待窗口里必须有可见信号
            return r.fulfill(status=200, content_type='image/png', body=BIG)
        if u.startswith(ORIGIN + '/post/'):
            return r.fulfill(status=200, content_type='text/html; charset=utf-8', body='<h1>文章</h1>')
        if u.startswith(ORIGIN):
            return r.fulfill(status=200, content_type='text/html; charset=utf-8', body=html)
        return r.abort()

    page.route('**/*', route)
    page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen','true');")
    page.add_init_script("localStorage.setItem('gm:image_zoom_config_%s', %s);" % (DOMAIN, repr(json.dumps(cfg))))
    # 页面内自己盯「等待徽标有没有出现过」：慢请求会把 Python 侧阻塞，查不到中间态
    page.add_init_script("window.__sawWait=false;"
                         "setInterval(function(){var w=document.querySelector('.hv-hdwait');if(w){window.__sawWait=true;window.__sawWaitText=w.textContent;}},25);")
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto(ORIGIN + '/case.html', wait_until='domcontentloaded')
    page.wait_for_selector('#zoomSettings')
    page.wait_for_timeout(500)

    pt = page.evaluate("""() => { const r = document.getElementById('pic').getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }""")
    page.mouse.move(pt['x'] - 70, pt['y'] - 50, steps=3)
    page.mouse.move(pt['x'], pt['y'], steps=8)
    st = wait_for(page, lambda s: s['count'] > 0)
    page.wait_for_timeout(1600 if name != 'A6' else 2600)   # 给高清候选探测留时间（A6 原图故意慢 1.2s）
    st = state(page)
    print('[%s] 容器=%d 显示源=%s 信息栏=%r' % (name, st['count'], st['shown'], st['info']))
    if errs:
        problems.append('%s 页面报错：%s' % (name, errs[0]))

    if name == 'A1':
        if not st['shown'] or st['shown'][0] < 1600:
            problems.append('A1 没换成链接指向的原图：%s（应 1600×1200）' % (st['shown'],))
    elif name == 'A6':
        if not st['sawWait']:
            problems.append('A6 等待换图期间没有出现「正在取原图…」提示')
        elif '正在取原图' not in (st.get('sawWaitText') or ''):
            problems.append('A6 等待提示文字不对：%r' % (st.get('sawWaitText'),))
        if not st['shown'] or st['shown'][0] < 1600:
            problems.append('A6 慢原图最终没换成功：%s（应 1600×1200）' % (st['shown'],))
        if st['wait']:
            problems.append('A6 换完了「正在取原图…」还挂着')
    elif name in ('A2', 'A3', 'A4', 'A5'):
        if not st['count']:
            problems.append('%s 预览没弹出来' % name)
        if st['shown'] and st['shown'][0] > 260:
            problems.append('%s 不该换图，却换成了 %s' % (name, st['shown']))
    ctx.close()


def main():
    ap = argparse.ArgumentParser(description='缩略图外套链接回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    args = ap.parse_args()

    source = Path(args.user_js).read_text(encoding='utf-8')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')
    cfg = {'minOriginalSize': 0, 'zoomMode': 'fixed', 'scale': 2, 'minScale': 1.4,
           'delay': 0, 'showImageInfo': True}

    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        for name in CASES:
            run_case(browser, source, shim, cfg, name, problems)
        browser.close()

    if problems:
        print('\nFAIL：')
        for x in problems:
            print(' -', x)
        return 1
    print('\nPASS：链接指原图会换 / 链接指网页不换 / 链里多图不换 / javascript 链接忽略 / 无链接照旧 / 慢原图有等待提示')
    return 0


if __name__ == '__main__':
    sys.exit(main())
