#!/usr/bin/env python3
"""
「锁定放大图」回归（离线）

覆盖一次性锁定这条链路的真实使用方式与边界：

L1 基线        ：悬停出图 → 鼠标移开 → 自动收起（确认原行为没被改坏）
L2 锁定保持    ：预览显示时按 L → 角落出现「已锁定」标签 → 移开鼠标不收起
L3 页面滚动    ：锁定后滚动页面（原图已移出光标）仍然保持
L4 切换应用    ：锁定后窗口失焦仍然保持
L5 不换图      ：锁定后移到另一张缩略图上，仍显示原来那张
L6 解锁不收图  ：再按一次 L 只解除锁定，预览仍在；移开鼠标才收起
L7 点击即收    ：锁定后按下鼠标任意键 → 收起，且这次点击照常传到页面（不吞事件）
L8 一次性      ：被鼠标键收起后，下一次放大要重新按 L 才锁；不按就照常移开即收
L9 自定义键    ：把锁定键改成 K 后，K 生效、L 不再生效
L10 Esc 兼容   ：锁定状态下 Esc 仍然直接关闭，并且锁定随之作废
L11 总开关     ：关闭本站放大时预览与锁定一起清掉，重开后悬停照常
L12 图集翻页   ：锁定时按 → 不翻页、锁定不掉；解锁后再按 → 正常翻到下一张
L13 键位面板   ：多出「锁定放大图」一项，计数从 15 项变 16 项

另做静态断言：默认键 l 已登记、动作表与键位面板条目在、锁定标签样式与鼠标解除监听在。

用法：
  python3 tools/regression/lock_check.py
  python3 tools/regression/lock_check.py --headed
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

IMG_A = ("data:image/svg+xml;utf8,"
         "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>"
         "<rect width='600' height='400' fill='%236ea8fe'/>"
         "<text x='300' y='210' font-size='34' text-anchor='middle' fill='%23ffffff'>IMG-ONE</text></svg>")
IMG_B = ("data:image/svg+xml;utf8,"
         "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>"
         "<rect width='600' height='400' fill='%23f0a8c8'/>"
         "<text x='300' y='210' font-size='34' text-anchor='middle' fill='%23ffffff'>IMG-TWO</text></svg>")

PAGE_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>lock regression</title>
<style>
  body{margin:0;font:14px/1.6 system-ui,sans-serif;background:#f6f7f9;color:#222}
  .wrap{width:1320px;margin:24px auto 1400px}
  .row{display:flex;gap:40px;align-items:flex-start}
  img{display:block;border-radius:8px}
  p{color:#555}
</style></head>
<body><div class="wrap"><div class="row">
  <img id="imgA" class="pic" width="600" height="400" src="__IMG_A__" alt="one">
  <img id="imgB" class="pic" width="600" height="400" src="__IMG_B__" alt="two">
</div>
<p id="hint">锁定回归用页面：两张图 + 大段空白，方便把鼠标移开。</p>
<script>
  window.__clicks = 0;
  document.addEventListener('click', function () { window.__clicks++; });
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
</script>
</div></body></html>""".replace('__IMG_A__', IMG_A).replace('__IMG_B__', IMG_B)

ORIGIN = 'https://lock-case.test'


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def static_checks(source):
    problems = []
    if not re.search(r"lock:\s*\['l'\]", source):
        problems.append('KEYMAP_DEFAULTS 里没有 lock 的默认键 l')
    if "'锁定放大图'" not in source:
        problems.append('键位面板缺少「锁定放大图」条目')
    if 'hv-lock-chip' not in source:
        problems.append('缺少锁定标签样式 .hv-lock-chip')
    if 'setupLockPointerDismiss' not in source:
        problems.append('缺少鼠标键解除锁定的监听')
    if 'toggleLock()' not in source:
        problems.append('状态机缺少 toggleLock()')
    return problems


def state(page):
    return page.evaluate("""() => {
      const cs = Array.from(document.querySelectorAll('.image-zoom-container[data-iz-owner="fsm"]'));
      const c = cs[cs.length - 1];
      const chip = c ? c.querySelector('.hv-lock-chip') : null;
      const im = c ? c.querySelector('img') : null;
      return {
        count: cs.length,
        src: im ? String(im.currentSrc || im.src || '') : '',
        chip: !!chip,
        chipOn: !!(chip && chip.classList.contains('on')),
        chipText: chip ? (chip.textContent || '') : '',
        clicks: window.__clicks || 0,
        scrollY: window.scrollY
      };
    }""")


def wait_until(page, fn, timeout=6.0, step=0.12):
    end = time.time() + timeout
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(int(step * 1000))
    return state(page)


def hover_a(page):
    box = page.locator('#imgA').bounding_box()
    page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2, steps=6)
    return wait_until(page, lambda s: s['count'] > 0 and 'IMG-ONE' in s['src'], timeout=8)


def move_away(page):
    page.mouse.move(40, 640, steps=6)


def setup_page(ctx, source, shim, keymap_global=None):
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.startswith(ORIGIN):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
        if 'hover-image-zoom' in url and '/rules/' in url:
            route.abort()   # 本用例不需要云端规则
            return
        route.abort()

    page.route('**/*', handle)
    page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen', 'true');"
                         "localStorage.setItem('gm:image_zoom_enabled_lock', 'true');")
    if keymap_global is not None:
        page.add_init_script("localStorage.setItem('gm:image_zoom_keymap_global', %s);"
                             % json.dumps(json.dumps(keymap_global)))
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto(ORIGIN + '/page.html', wait_until='domcontentloaded', timeout=20000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    return page, errs


def main():
    ap = argparse.ArgumentParser(description='锁定放大图回归')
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

        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
        page, errs = setup_page(ctx, source, shim)

        # ---------- L1 基线 ----------
        st = hover_a(page)
        if not st['count']:
            problems.append('L1 悬停没出预览')
        move_away(page)
        st = wait_until(page, lambda s: s['count'] == 0, timeout=3)
        if st['count']:
            problems.append('L1 移开鼠标后预览没收起（基线被改坏）')
        print('[L1] 基线：出图=%s 移开后=%s' % ('是' if not problems else '否', st['count']))

        # ---------- L2 锁定保持 ----------
        st = hover_a(page)
        page.keyboard.press('l')
        st = wait_until(page, lambda s: s['chipOn'], timeout=2)
        if not st['chipOn']:
            problems.append('L2 按 L 后没有出现「已锁定」标签')
        move_away(page)
        page.wait_for_timeout(2200)
        st = state(page)
        if not st['count']:
            problems.append('L2 锁定后移开鼠标仍被收起')
        print('[L2] 锁定保持：标签=%s 移开后容器=%d 文案=%r'
              % (st['chipOn'], st['count'], st['chipText'][:40]))

        # ---------- L3 页面滚动（原图已被滚走） ----------
        page.evaluate('window.scrollTo(0, 420)')
        page.wait_for_timeout(1200)
        st = state(page)
        if not st['count']:
            problems.append('L3 锁定后滚动页面预览被收起')
        print('[L3] 滚动保持：scrollY=%s 容器=%d' % (st['scrollY'], st['count']))

        # ---------- L4 切换应用（失焦） ----------
        page.evaluate("window.dispatchEvent(new Event('blur'))")
        page.wait_for_timeout(1200)
        st = state(page)
        if not st['count']:
            problems.append('L4 锁定后窗口失焦预览被收起')
        print('[L4] 失焦保持：容器=%d' % st['count'])
        page.evaluate("window.dispatchEvent(new Event('focus'))")

        # ---------- L5 不换图 ----------
        page.evaluate('window.scrollTo(0, 0)')
        page.wait_for_timeout(400)
        box_b = page.locator('#imgB').bounding_box()
        page.mouse.move(box_b['x'] + box_b['width'] / 2, box_b['y'] + box_b['height'] / 2, steps=8)
        page.wait_for_timeout(1500)
        st = state(page)
        if 'IMG-ONE' not in st['src']:
            problems.append('L5 锁定后移到另一张图，预览被换掉了：%r' % st['src'][:40])
        if not st['count']:
            problems.append('L5 锁定后移到另一张图，预览消失了')
        print('[L5] 不换图：仍为 IMG-ONE=%s' % ('IMG-ONE' in st['src']))

        # ---------- L6 解锁不收图：只解除锁定，预览留着 ----------
        page.keyboard.press('l')
        page.wait_for_timeout(500)
        st = state(page)
        if not st['count']:
            problems.append('L6 再按一次 L 把预览收掉了（应只解锁）')
        if st['chipOn']:
            problems.append('L6 再按一次 L 后锁定标签还在')
        print('[L6] 解锁后：容器=%d 标签=%s（期望容器>0、标签关）' % (st['count'], st['chipOn']))
        move_away(page)                                # 解锁后按普通规则：移开才收
        st = wait_until(page, lambda s: s['count'] == 0, timeout=3)
        if st['count']:
            problems.append('L6 解锁后移开鼠标没有收起')
        print('[L6] 解锁后移开：容器=%d' % st['count'])

        # ---------- L7 鼠标键即收（并验证点击不吞） ----------
        st = hover_a(page)
        page.keyboard.press('l')
        wait_until(page, lambda s: s['chipOn'], timeout=2)
        before_clicks = state(page)['clicks']
        page.mouse.move(700, 700, steps=4)
        page.mouse.down(button='left')
        page.mouse.up(button='left')
        st = wait_until(page, lambda s: s['count'] == 0, timeout=3)
        if st['count']:
            problems.append('L7 锁定后按下鼠标键没有收起')
        if st['clicks'] <= before_clicks:
            problems.append('L7 解除锁定的这次点击被吞了（页面没收到 click）')
        print('[L7] 点击即收：容器=%d 页面收到点击=%s' % (st['count'], st['clicks'] - before_clicks))

        # ---------- L8 一次性：不按 L 时移开即收 ----------
        st = hover_a(page)
        if st['chipOn']:
            problems.append('L8 上一次的锁定残留到了下一次放大')
        move_away(page)
        st = wait_until(page, lambda s: s['count'] == 0, timeout=3)
        if st['count']:
            problems.append('L8 一次性失效：没按锁定键却一直挂着')
        print('[L8] 一次性：新一次放大标签=%s 移开后容器=%d' % (st['chipOn'], st['count']))

        # ---------- L10 Esc 兼容 ----------
        st = hover_a(page)
        page.keyboard.press('l')
        wait_until(page, lambda s: s['chipOn'], timeout=2)
        page.keyboard.press('Escape')
        st = wait_until(page, lambda s: s['count'] == 0, timeout=3)
        if st['count']:
            problems.append('L10 锁定状态下 Esc 没有关闭预览')
        print('[L10] Esc 兼容：容器=%d' % st['count'])

        # ---------- L11 总开关关闭 → 锁定与预览一起清掉 ----------
        st = hover_a(page)
        page.keyboard.press('l')
        wait_until(page, lambda s: s['chipOn'], timeout=2)
        page.keyboard.press('g')          # 总开关：停用本站放大（等价 RESET）
        st = wait_until(page, lambda s: s['count'] == 0, timeout=3)
        if st['count']:
            problems.append('L11 关闭总开关后预览没被清掉')
        page.keyboard.press('g')          # 再开回来
        page.wait_for_timeout(300)
        st = hover_a(page)
        if not st['count']:
            problems.append('L11 重新开启总开关后悬停不工作了')
        print('[L11] 总开关：关闭后容器=0，重开后出图=%s' % bool(st['count']))
        move_away(page)
        wait_until(page, lambda s: s['count'] == 0, timeout=3)

        # ---------- L12 锁定时图集翻页：锁定期间不翻，解锁后才翻 ----------
        st = hover_a(page)
        page.keyboard.press('l')
        wait_until(page, lambda s: s['chipOn'], timeout=2)
        page.keyboard.press('ArrowRight')
        page.wait_for_timeout(600)
        st = state(page)
        if 'IMG-TWO' in st['src']:
            problems.append('L12 锁定期间方向键仍然翻页（锁住的那张被换走了）')
        if not st['chipOn']:
            problems.append('L12 锁定期间按方向键后锁定被取消（应保持）')
        print('[L12] 锁定时按 →：仍是原图=%s 标签=%s' % ('IMG-ONE' in st['src'], st['chipOn']))
        page.keyboard.press('l')                       # 解锁（预览保留）
        wait_until(page, lambda s: not s['chipOn'], timeout=2)
        page.keyboard.press('ArrowRight')
        st = wait_until(page, lambda s: 'IMG-TWO' in s['src'], timeout=5)
        if 'IMG-TWO' not in st['src']:
            problems.append('L12 解锁后翻页失效：%r' % st['src'][:40])
        print('[L12] 解锁后按 →：新图=%s' % ('IMG-TWO' in st['src']))
        page.keyboard.press('Escape')
        wait_until(page, lambda s: s['count'] == 0, timeout=3)

        # ---------- L13 键位面板：多出「锁定放大图」，计数 16 ----------
        page.evaluate('() => document.querySelector("#zoomSettings").click()')
        page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)
        page.evaluate('() => { const el = document.querySelector("[data-view=keys]"); if (el) el.click(); }')
        page.wait_for_timeout(400)
        info = page.evaluate(r"""() => {
          const rows = Array.from(document.querySelectorAll('#izKeymapGrid .iz-key-row'));
          const lock = rows.find(r => (r.textContent || '').includes('锁定放大图'));
          const count = (document.querySelector('.iz-count') || {}).textContent || '';
          const navTag = (document.querySelector('[data-view=keys] .izn-tag') || {}).textContent || '';
          return { rows: rows.length, hasLock: !!lock,
                   cap: lock ? ((lock.querySelector('.iz-key-cap') || {}).textContent || '') : '',
                   count: count.trim(), navTag: navTag.trim() };
        }""")
        if not info['hasLock']:
            problems.append('L13 键位面板没有「锁定放大图」')
        if info['count'] != '16 项' or info['navTag'] != '16':
            problems.append('L13 键位计数没同步：%r / %r' % (info['count'], info['navTag']))
        print('[L13] 键位面板：%d 行，锁定=%s 键帽=%r 计数=%r/%r'
              % (info['rows'], info['hasLock'], info['cap'], info['count'], info['navTag']))
        page.keyboard.press('Escape')
        page.wait_for_timeout(300)

        if errs:
            problems.append('页面有 pageerror：' + errs[0])
        ctx.close()

        # ---------- L9 自定义锁定键 ----------
        ctx2 = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
        page2, errs2 = setup_page(ctx2, source, shim, keymap_global={'lock': ['k']})
        st = hover_a(page2)
        page2.keyboard.press('l')
        page2.wait_for_timeout(600)
        st = state(page2)
        l_still_locks = st['chipOn']
        if l_still_locks:
            problems.append('L9 改成 K 之后 L 仍然生效')
        page2.keyboard.press('k')
        st = wait_until(page2, lambda s: s['chipOn'], timeout=2)
        if not st['chipOn']:
            problems.append('L9 自定义锁定键 K 没生效')
        if 'k' not in st['chipText']:
            problems.append('L9 锁定标签没跟着显示新键位：%r' % st['chipText'][:40])
        print('[L9] 自定义键：K 生效=%s 文案=%r' % (st['chipOn'], st['chipText'][:40]))
        if errs2:
            problems.append('L9 页面有 pageerror：' + errs2[0])
        ctx2.close()
        browser.close()

    print('\n脚本版本: %s' % ((re.search(r'^//\s*@version\s+(\S+)', source, re.M) or [None, '?'])[1]))
    print('\nPASS：基线移开即收 / 锁定后移开保持 / 滚动保持 / 失焦保持 / 不换图 / 再按只解锁 /'
          ' 点击即收且不吞点击 / 一次性 / 自定义键 / Esc 兼容 / 锁定时不翻页 / 解锁不收图')
    if problems:
        print('\nFAIL：')
        for x in problems:
            print('  - ' + x)
        sys.exit(1)


if __name__ == '__main__':
    main()
