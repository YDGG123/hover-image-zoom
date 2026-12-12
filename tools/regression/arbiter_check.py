#!/usr/bin/env python3
"""
「跨 frame 仲裁」回归（离线）

覆盖多 frame 抢同一份预览的几种真实形态，防「两个预览叠一起」回退：

A1 单帧基线   ：只在 A 帧悬停 → A 出图、B 无容器
A2 不叠加     ：A 的预览处于锁定态（光标离开也不收）→ 光标移到 B 悬停 → B 拿不到预览
A3 让位接管   ：A 收起后 → B 再悬停 → B 正常出图（锁有释放、静默期会过）
A4 同时抢     ：两帧几乎同时声明 → 最终只有一个预览（先声明者胜）
A5 陈旧条目   ：存储里留着超时未续约的 frame → 不挡新预览，且被清理掉
A6 准入检查   ：已 ACTIVE 的是「更晚声明者」→ 选举会让行，只有准入检查能挡住

A4 守的是「选举 + 复核窗口回滚」，A6 守的是「别人已 ACTIVE 就不准入」，
两条分别可独立证伪（改掉其中一个，对应用例必红），别把它们合并。

另做静态断言：仲裁常量与关键函数在、非顶层 frame 不建 dock。

用法：
  python3 tools/regression/arbiter_check.py
  python3 tools/regression/arbiter_check.py --headed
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

ORIGIN = 'https://arb-case.test'

IMG_A = ("data:image/svg+xml;utf8,"
         "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>"
         "<rect width='600' height='400' fill='%236ea8fe'/>"
         "<text x='300' y='210' font-size='34' text-anchor='middle' fill='%23ffffff'>FRAME-A</text></svg>")
IMG_B = ("data:image/svg+xml;utf8,"
         "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>"
         "<rect width='600' height='400' fill='%23f0a8c8'/>"
         "<text x='300' y='210' font-size='34' text-anchor='middle' fill='%23ffffff'>FRAME-B</text></svg>")

FRAME_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>__NAME__</title>
<style>html,body{margin:0;background:#fff}img{display:block;margin:20px;border-radius:8px}</style>
</head><body><img id="pic" width="600" height="400" src="__SRC__" alt="__NAME__"></body></html>"""

TOP_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>arbiter regression</title>
<style>
  html,body{margin:0;height:100%;background:#eef1f5}
  iframe{position:absolute;border:0;background:#fff}
  #fa{left:20px;top:20px;width:640px;height:440px}
  #fb{left:700px;top:20px;width:640px;height:440px}
</style></head>
<body>
  <iframe id="fa" src="/frame-a.html" title="a"></iframe>
  <iframe id="fb" src="/frame-b.html" title="b"></iframe>
</body></html>"""


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def static_checks(source):
    problems = []
    for name in ('ARBITER_KEY', 'ARBITER_TTL', 'ARBITER_SETTLE', 'ARBITER_COOLDOWN', 'ARBITER_IDLE'):
        if name not in source:
            problems.append('仲裁常量缺失：' + name)
    for fn in ('arbiterTouch', 'arbiterOthersActive', 'arbiterElectionLost', 'arbiterCanAcquire'):
        if fn + '(' not in source:
            problems.append('仲裁函数缺失：' + fn)
    if 'IS_TOP' not in source:
        problems.append('缺少顶层 frame 判断 IS_TOP')
    return problems


def frame_of(page, name):
    for f in page.frames:
        if name in (f.url or ''):
            return f
    return None


def containers(frame):
    if frame is None:
        return -1
    try:
        return frame.evaluate(
            """() => document.querySelectorAll('.image-zoom-container[data-iz-owner="fsm"]').length""")
    except Exception:
        return -1


def counts(page):
    return containers(frame_of(page, 'frame-a.html')), containers(frame_of(page, 'frame-b.html'))


def wait_counts(page, fn, timeout=8.0, step=0.12):
    end = time.time() + timeout
    last = counts(page)
    while time.time() < end:
        last = counts(page)
        if fn(last):
            return last
        page.wait_for_timeout(int(step * 1000))
    return last


def pic_center(frame):
    """图片中心在**页面**坐标系里的位置（frame 内 rect + iframe 偏移）。"""
    box = frame.evaluate("""() => {
      const r = document.querySelector('#pic').getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    }""")
    off = frame.evaluate("""() => {
      const el = (window.frameElement || null);
      if (!el) return { x: 0, y: 0 };
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y };
    }""")
    return off['x'] + box['x'] + box['w'] / 2, off['y'] + box['y'] + box['h'] / 2


def synthetic_hover(frame):
    """帧内合成一次 mouseover，模拟「这一帧认为光标在自己身上」。

    真实鼠标只能待在一个帧里，A2 要复现的正是「A 并不知道光标已经走了」这种状态，
    所以只能用合成事件把 A 的预览立起来。
    """
    frame.evaluate("""() => {
      const img = document.querySelector('#pic');
      const r = img.getBoundingClientRect();
      const x = r.x + r.width / 2, y = r.y + r.height / 2;
      img.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: x, clientY: y }));
      img.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
    }""")


def synthetic_leave(frame):
    """帧内合成一次落在空白处的 mouseover，让该帧自己收起预览。"""
    frame.evaluate("""() => {
      document.body.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, clientX: 2, clientY: 438 }));
    }""")


def key_in_frame(frame, key):
    """帧内合成按键：真实键盘只会送到焦点帧，跨帧用例需要直接在该帧派发。"""
    frame.evaluate("""(key) => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }""", key)


def wait_lock(frame, timeout=4.0):
    end = time.time() + timeout
    while time.time() < end:
        if frame.evaluate("""() => !!document.querySelector('.hv-lock-chip.on')"""):
            return True
        time.sleep(0.1)
    return False


def setup_context(ctx, source, shim, pre_scripts=None):
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.endswith('/frame-a.html'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8',
                          body=FRAME_HTML.replace('__SRC__', IMG_A).replace('__NAME__', 'frame-a'))
            return
        if url.endswith('/frame-b.html'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8',
                          body=FRAME_HTML.replace('__SRC__', IMG_B).replace('__NAME__', 'frame-b'))
            return
        if url.startswith(ORIGIN):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=TOP_HTML)
            return
        route.abort()   # 本用例不需要云端规则

    page.route('**/*', handle)
    page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen', 'true');")
    for script in (pre_scripts or []):
        page.add_init_script(script)
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto(ORIGIN + '/top.html', wait_until='domcontentloaded', timeout=20000)
    page.wait_for_selector('#fa', timeout=8000)
    fa = frame_of(page, 'frame-a.html')
    fb = frame_of(page, 'frame-b.html')
    end = time.time() + 8
    while time.time() < end:
        if fa and fb and frame_of(page, 'frame-a.html').query_selector('#zoomSettings') \
                and frame_of(page, 'frame-b.html').query_selector('#zoomSettings'):
            break
        page.wait_for_timeout(150)
    return page, errs


def main():
    ap = argparse.ArgumentParser(description='跨 frame 仲裁回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    args = ap.parse_args()

    user_js = Path(args.user_js)
    if not user_js.is_file():
        sys.exit(f'找不到 {user_js}')
    source = user_js.read_text(encoding='utf-8')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')

    problems = static_checks(source)

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        viewport = {'width': 1440, 'height': 900}

        # ---------- A1 单帧基线 ----------
        ctx = browser.new_context(viewport=viewport, locale='zh-CN')
        page, errs = setup_context(ctx, source, shim)
        fa, fb = frame_of(page, 'frame-a.html'), frame_of(page, 'frame-b.html')
        ax, ay = pic_center(fa)
        page.mouse.move(ax, ay, steps=8)
        st = wait_counts(page, lambda c: c[0] > 0)
        if not st[0]:
            problems.append('A1 A 帧悬停没出预览：%r' % (st,))
        if st[1]:
            problems.append('A1 B 帧也被带出预览：%r' % (st,))
        print('[A1] 单帧基线：A=%d B=%d' % st)

        # ---------- A2 A 占位时 B 不能叠加 ----------
        # 真实场景：A 里的预览被「锁定」，光标离开 A 也不会收起；此时光标在 B 上悬停。
        key_in_frame(fa, 'l')
        locked = wait_lock(fa, timeout=4)
        if not locked:
            problems.append('A2 前置失败：A 侧锁定没生效')
        bx, by = pic_center(fb)
        page.mouse.move(bx, by, steps=12)
        page.wait_for_timeout(1800)
        st = counts(page)
        if st[1]:
            problems.append('A2 A 还占着预览时 B 又出了预览（两个预览叠加）：%r' % (st,))
        if st[0] != 1:
            problems.append('A2 A 的锁定预览不该被 B 顶掉：%r' % (st,))
        print('[A2] 不叠加：A=%d B=%d 锁定=%s' % (st[0], st[1], locked))

        # ---------- A3 A 让位后 B 能接管 ----------
        key_in_frame(fa, 'Escape')
        st = wait_counts(page, lambda c: c[0] == 0, timeout=5)
        if st[0]:
            problems.append('A3 前置失败：A 按 Esc 后预览没收起：%r' % (st,))
        page.mouse.move(bx, by + 120, steps=8)        # 先离开图片，避免命中去重
        page.wait_for_timeout(700)
        page.mouse.move(bx, by, steps=8)              # 再回到图片上
        st = wait_counts(page, lambda c: c[1] > 0, timeout=8)
        if not st[1]:
            problems.append('A3 A 收起后 B 仍然拿不到预览（仲裁锁没释放）：%r' % (st,))
        if st[0]:
            problems.append('A3 A 不该跟着复活：%r' % (st,))
        print('[A3] 让位接管：A=%d B=%d' % st)
        if errs:
            problems.append('A 场景有 pageerror：' + errs[0])
        ctx.close()

        # ---------- A4 两帧几乎同时声明 ----------
        ctx2 = browser.new_context(viewport=viewport, locale='zh-CN')
        page2, errs2 = setup_context(ctx2, source, shim)
        fa2, fb2 = frame_of(page2, 'frame-a.html'), frame_of(page2, 'frame-b.html')
        synthetic_hover(fa2)
        synthetic_hover(fb2)
        page2.wait_for_timeout(2200)
        st = counts(page2)
        if sum(x for x in st if x > 0) > 1:
            problems.append('A4 两帧同时声明后出现两个预览：%r' % (st,))
        if sum(x for x in st if x > 0) == 0:
            problems.append('A4 两帧同时声明后一个预览都没有（仲裁把双方都判死）：%r' % (st,))
        print('[A4] 同时抢：A=%d B=%d' % st)
        if errs2:
            problems.append('A4 场景有 pageerror：' + errs2[0])
        ctx2.close()

        # ---------- A5 陈旧条目不该挡新预览，且会被清理 ----------
        seed = ("localStorage.setItem('gm:image_zoom_active_frames', JSON.stringify({"
                "'f-dead-00000000': { t: Date.now() - 9000, c: Date.now() - 9000 } }));")
        ctx3 = browser.new_context(viewport=viewport, locale='zh-CN')
        page3, errs3 = setup_context(ctx3, source, shim, pre_scripts=[seed])
        fa3 = frame_of(page3, 'frame-a.html')
        ax3, ay3 = pic_center(fa3)
        page3.mouse.move(ax3, ay3, steps=8)
        st = wait_counts(page3, lambda c: c[0] > 0)
        if not st[0]:
            problems.append('A5 陈旧仲裁条目把新预览挡住了：%r' % (st,))
        left = page3.evaluate("""() => {
          try { return Object.keys(JSON.parse(localStorage.getItem('gm:image_zoom_active_frames') || '{}')); }
          catch (e) { return ['<parse-error>']; }
        }""")
        if 'f-dead-00000000' in left:
            problems.append('A5 超时条目没被清理：%r' % (left,))
        print('[A5] 陈旧条目：出图=%s 剩余条目=%r' % (bool(st[0]), left))
        if errs3:
            problems.append('A5 场景有 pageerror：' + errs3[0])
        ctx3.close()

        # ---------- A6 已 ACTIVE 的「更晚声明者」也会挡住新预览 ----------
        # 选举只处理「谁先声明」；这里故意塞一条**声明时刻比本帧更晚**的活跃条目：
        # 选举规则会放行（别人的 c 更大），只有「别人已 ACTIVE」这道准入检查能挡住。
        ctx4 = browser.new_context(viewport=viewport, locale='zh-CN')
        page4, errs4 = setup_context(ctx4, source, shim)
        fb4 = frame_of(page4, 'frame-b.html')
        page4.evaluate("""() => {
          const now = Date.now();
          localStorage.setItem('gm:image_zoom_active_frames',
            JSON.stringify({ 'f-other-99999999': { t: now + 60000, c: now + 60000 } }));
        }""")
        synthetic_hover(fb4)
        page4.wait_for_timeout(900)
        blocked = containers(fb4)
        if blocked:
            problems.append('A6 别人已 ACTIVE 时仍然抢出了预览：B=%d' % blocked)
        page4.evaluate("""() => localStorage.setItem('gm:image_zoom_active_frames', '{}')""")
        synthetic_hover(fb4)
        end = time.time() + 6
        got = 0
        while time.time() < end:
            got = containers(fb4)
            if got:
                break
            page4.wait_for_timeout(120)
        if not got:
            problems.append('A6 占据者消失后 B 仍然出不来预览（准入检查卡死）：B=%d' % got)
        print('[A6] 准入检查：占用中 B=%d，清空后 B=%d' % (blocked, got))
        if errs4:
            problems.append('A6 场景有 pageerror：' + errs4[0])
        ctx4.close()

        browser.close()

    print('\n脚本版本: %s' % ((re.search(r'^//\s*@version\s+(\S+)', source, re.M) or [None, '?'])[1]))
    print('\nPASS：单帧基线 / 占位不叠加 / 让位可接管 / 同时抢只留一个 / 陈旧条目自动回收 / 准入检查生效')
    if problems:
        print('\nFAIL：')
        for x in problems:
            print('  - ' + x)
        sys.exit(1)


if __name__ == '__main__':
    main()
