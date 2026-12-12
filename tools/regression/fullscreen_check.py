#!/usr/bin/env python3
"""
「图片全屏」（F 键）回归（离线）

F 不是把整个网页丢进浏览器全屏，而是把预览铺成沉浸式灯箱：黑底盖住页面内容、
图片按屏幕适配居中、信息栏贴在下面。这条链路最容易坏在三处：进出尺寸没还原、
全屏时滚动/翻页跑位、以及关闭预览后浏览器还留在全屏。

F1 进入全屏   ：有全屏元素、底板可见、图片大致居中且不超出视口
F2 滚动页面   ：容器位置不动（fixed 钉住）
F3 全屏翻页   ：仍是全屏，信息栏切到「2/2」
F7 全屏里动鼠标/视口重排：等 2 秒仍不被收走（真全屏会改变视口，缩略图会挪位）
F8 全屏里窗口事件：mouseout / blur / focus 轮番来一遍，仍不被收走
F4 再按 F     ：退出全屏，底板隐藏，容器尺寸回到进入前
F5 全屏 Esc   ：只退全屏，预览还在（不该一次把图也关掉）
F6 关闭收尾   ：全屏中关掉预览，浏览器全屏与底板一起退掉

用法：
  python3 tools/regression/fullscreen_check.py
  python3 tools/regression/fullscreen_check.py --headed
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
ORIGIN = 'https://fullscreen-case.test'
DOMAIN = 'fullscreen-case.test'

PAGE = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>fullscreen</title>
<style>
  html,body{margin:0;background:#fff;font:16px/1.7 system-ui,sans-serif}
  header{height:120px;background:#e8f0ff;padding:24px 40px;box-sizing:border-box}
  .wrap{padding:40px;width:1000px;display:flex;gap:32px}
  img{display:block;outline:1px dashed rgba(0,0,0,.15)}
  p{color:#334}
</style></head>
<body>
<header><b>站点页头</b> —— 全屏后这一整块不该再出现</header>
<div class="wrap"><img id="a" alt="A"><img id="b" alt="B"></div>
<p>正文文字，全屏时应该被黑底盖住。</p>
<script>
  function mk(el, w, h, c, dw) {
    const s = "<svg xmlns='http://www.w3.org/2000/svg' width='" + w + "' height='" + h + "'>"
      + "<rect width='" + w + "' height='" + h + "' fill='" + c + "'/></svg>";
    el.src = 'data:image/svg+xml;utf8,' + s;
    el.style.width = dw + 'px';
    el.style.height = Math.round(dw * h / w) + 'px';
  }
  mk(document.getElementById('a'), 1200, 900, '%234a7f63', 320);
  mk(document.getElementById('b'), 1000, 750, '%237a5c9e', 320);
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
      const bd = document.getElementById('hvFsBackdrop');
      const info = c ? c.querySelector('#izImageInfo') : null;
      const r = c ? c.getBoundingClientRect() : null;
      return {
        fs: !!document.fullscreenElement,
        count: cs.length,
        box: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null,
        info: info ? info.textContent.trim() : '',
        backdrop: bd ? getComputedStyle(bd).opacity : '0',
        vw: window.innerWidth, vh: window.innerHeight
      };
    }""")


def wait_for(page, fn, timeout=4.0):
    end = time.time() + timeout
    st = state(page)
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(100)
    return st


def main():
    ap = argparse.ArgumentParser(description='图片全屏回归')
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
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
        page = ctx.new_page()
        errs = []
        page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:200]))
        page.route('**/*', lambda r: r.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE)
                   if r.request.url.startswith(ORIGIN) else r.abort())
        page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen','true');")
        page.add_init_script("localStorage.setItem('gm:image_zoom_config_%s', %s);" % (DOMAIN, repr(json.dumps(cfg))))
        page.add_init_script(shim)
        page.add_init_script(';(function boot(){\n'
                             '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                             + source + '\n})();')
        page.goto(ORIGIN + '/fs.html', wait_until='domcontentloaded')
        page.wait_for_selector('#zoomSettings')
        page.wait_for_timeout(600)

        pt = page.evaluate("""() => { const r = document.getElementById('a').getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }""")
        page.mouse.move(pt['x'] - 80, pt['y'] - 60, steps=3)
        page.mouse.move(pt['x'], pt['y'], steps=8)
        base = wait_for(page, lambda s: s['count'] > 0)
        page.wait_for_timeout(350)
        base = state(page)
        print('[F0] 进入前：容器=%s 信息栏=%r' % (base['box'], base['info']))

        # F1 进入全屏
        page.keyboard.press('f')
        st = wait_for(page, lambda s: s['fs'], timeout=3)
        page.wait_for_timeout(500)
        st = state(page)
        print('[F1] 全屏：fs=%s 容器=%s 底板=%s 视口=%dx%d' % (st['fs'], st['box'], st['backdrop'], st['vw'], st['vh']))
        if not st['fs']:
            problems.append('F1 按 F 没有进入全屏')
        if float(st['backdrop'] or 0) < 0.5:
            problems.append('F1 全屏底板没显示（页面内容仍然露在外面）')
        if st['box']:
            x, y, w, h = st['box']
            if abs((x + w / 2) - st['vw'] / 2) > 6 or abs((y + h / 2) - st['vh'] / 2) > 6:
                problems.append('F1 全屏图片没有居中：%s（视口 %dx%d）' % (st['box'], st['vw'], st['vh']))
            if w > st['vw'] or h > st['vh']:
                problems.append('F1 全屏图片超出视口：%s' % (st['box'],))

        # F2 全屏滚动页面
        before = st['box']
        page.mouse.wheel(0, 400)
        page.wait_for_timeout(400)
        st = state(page)
        print('[F2] 滚页面后：容器=%s' % (st['box'],))
        if st['box'] != before:
            problems.append('F2 全屏时滚动页面把图带跑了：%s → %s' % (before, st['box']))

        # F3 全屏翻页
        page.keyboard.press('ArrowRight')
        st = wait_for(page, lambda s: '2/2' in s['info'], timeout=4)
        page.wait_for_timeout(300)
        st = state(page)
        print('[F3] 翻页后：fs=%s 容器=%s 信息栏=%r' % (st['fs'], st['box'], st['info']))
        if not st['fs']:
            problems.append('F3 全屏翻页后掉出了全屏')
        if '2/2' not in st['info']:
            problems.append('F3 全屏翻页没换到第二张：%r' % st['info'])
        if st['box'] and abs((st['box'][0] + st['box'][2] / 2) - st['vw'] / 2) > 6:
            problems.append('F3 翻页后新图没有居中：%s' % (st['box'],))

        # F7 全屏中移动鼠标 + 视口重排：不能因为「光标不在原图上了」被心跳收走
        page.set_viewport_size({'width': 1500, 'height': 980})
        page.mouse.move(760, 500, steps=6)
        page.wait_for_timeout(400)
        page.mouse.move(30, 950, steps=6)
        page.wait_for_timeout(2200)
        st = state(page)
        print('[F7] 动鼠标+重排后：fs=%s 容器=%d' % (st['fs'], st['count']))
        if not st['fs'] or not st['count']:
            problems.append('F7 全屏中移动鼠标/视口重排后预览被收走了（应一直留到主动退出）')

        # F8 全屏中窗口事件（真浏览器进全屏常先派 mouseout，光标交给浏览器 UI）
        page.evaluate("document.dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:null}))")
        page.wait_for_timeout(500)
        page.evaluate("window.dispatchEvent(new Event('blur'))")
        page.wait_for_timeout(500)
        page.evaluate("window.dispatchEvent(new Event('focus'))")
        page.wait_for_timeout(600)
        st = state(page)
        print('[F8] 窗口事件后：fs=%s 容器=%d' % (st['fs'], st['count']))
        if not st['fs'] or not st['count']:
            problems.append('F8 全屏中 mouseout/blur/focus 把预览收走了')

        # F4 再按 F 退出
        page.keyboard.press('f')
        st = wait_for(page, lambda s: not s['fs'], timeout=3)
        page.wait_for_timeout(500)
        st = state(page)
        print('[F4] 退出后：fs=%s 容器=%s 底板=%s' % (st['fs'], st['box'], st['backdrop']))
        if st['fs']:
            problems.append('F4 再按 F 没有退出全屏')
        if float(st['backdrop'] or 0) > 0.1:
            problems.append('F4 退出全屏后底板还亮着')
        if st['box'] and base['box'] and abs(st['box'][2] - base['box'][2]) > 8:
            problems.append('F4 退出后尺寸没还原：%s → %s' % (base['box'], st['box']))

        # F5 全屏内按 Esc：只退全屏，预览留着
        page.keyboard.press('f')
        wait_for(page, lambda s: s['fs'], timeout=3)
        page.wait_for_timeout(500)
        page.keyboard.press('Escape')
        page.wait_for_timeout(700)
        st = state(page)
        print('[F5] 全屏 Esc：fs=%s 容器=%d' % (st['fs'], st['count']))
        if st['fs']:
            problems.append('F5 Esc 没有退出全屏')
        if not st['count']:
            problems.append('F5 Esc 把预览一起关掉了（应只退全屏）')

        # F6 全屏中关掉预览：全屏与底板都要退
        page.keyboard.press('Escape')          # 先关掉刚才那张
        wait_for(page, lambda s: s['count'] == 0, timeout=3)
        page.mouse.move(pt['x'], pt['y'], steps=6)
        wait_for(page, lambda s: s['count'] > 0, timeout=4)
        page.wait_for_timeout(400)
        page.keyboard.press('f')
        wait_for(page, lambda s: s['fs'], timeout=3)
        page.wait_for_timeout(500)
        page.mouse.click(20, 880)              # 点一下空白处：收起预览
        page.wait_for_timeout(900)
        st = state(page)
        print('[F6] 全屏中关掉预览：fs=%s 容器=%d 底板=%s' % (st['fs'], st['count'], st['backdrop']))
        if st['fs']:
            problems.append('F6 预览关了，浏览器还留在全屏')
        if float(st['backdrop'] or 0) > 0.1:
            problems.append('F6 预览关了，底板还亮着')

        if errs:
            problems.append('页面报错 %s' % errs[0])
        browser.close()

    if problems:
        print('\nFAIL：')
        for x in problems:
            print(' -', x)
        return 1
    print('\nPASS：进全屏居中 / 滚页面不跑位 / 全屏翻页仍居中 / 动鼠标与重排不丢 / 窗口事件不丢 / 退出还原尺寸 / Esc 只退全屏 / 关预览时收干净')
    return 0


if __name__ == '__main__':
    sys.exit(main())
