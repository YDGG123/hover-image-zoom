#!/usr/bin/env python3
"""
悬浮球气泡收起回归（离线）

背景：气泡（.zoom-bubble-tip）只靠 dockZone 的 mouseleave 收起。实际用下来有几种情况
浏览器根本不派发 mouseleave —— 快速甩出窗口、指针被别的窗口/输入法抢走、页面重排或
iframe 盖上来 —— 气泡就会一直挂在屏幕上。5.9.8 补了三层兜底：

  ① 指针兜底：气泡亮着时，任何一个 pointermove 落在 dock 区域外就立刻收起（不依赖 mouseleave）
  ② 看门狗：鼠标一直停在球上不动，气泡 6 秒后自己退场，不会无限挂着
  ③ 重建清理：createDockButton 会顺手删掉旧的 .zoom-bubble-tip，避免残留的「亮着的气泡」

用例覆盖：
T1 悬停亮起 → 移开收起（原有主路径）
T2 悬停亮起 → 原地不动 7 秒 → 看门狗收起
T3 悬停亮起 → 真实指针不动、只补一个区域外的 pointermove（模拟 mouseleave 丢失）→ 收起
T4 悬停亮起 → 窗口 resize → 收起
T5 气泡始终只有 2 个（球 + 齿轮），没有重复残留
全程无 pageerror。

用法：
  python3 tools/regression/dock_tip_check.py
  python3 tools/regression/dock_tip_check.py --user-js /tmp/old-5.9.7.user.js   # 旧版会红
  python3 tools/regression/dock_tip_check.py --headed
"""
import argparse
import sys
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit('缺少 playwright：pip install playwright && playwright install chromium')

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]

PAGE_HTML = """<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>dock tip regression</title>
<style>html,body{margin:0;font:15px/1.7 system-ui;background:#fafbfc}
.block{height:260px;margin:24px;background:linear-gradient(135deg,#dbeafe,#eff6ff);border-radius:14px}</style>
</head><body><div class="block">1</div><div class="block">2</div><div class="block">3</div></body></html>"""


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def tips_state(page):
    return page.evaluate("""() => {
      const all = [...document.querySelectorAll('.zoom-bubble-tip')];
      return {
        count: all.length,
        visible: all.filter(e => e.classList.contains('visible')).length,
        open: !!(document.getElementById('zoomDockZone') || {}).classList.contains('open')
      };
    }""")


def boot(browser, args, source, shim):
    ctx = browser.new_context(viewport={'width': 1280, 'height': 800}, locale='zh-CN')
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.startswith('https://www.52pojie.cn/'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
        route.abort()

    page.route('**/*', handle)
    page.add_init_script("(()=>{localStorage.setItem('gm:image_zoom_intro_seen','true');"
                         "localStorage.setItem('gm:image_zoom_rule_pack_auto','true');})()")
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto('https://www.52pojie.cn/dock-tip-regression.html',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomDock', timeout=6000)
    # 首装介绍/更新说明会盖在右侧，先关掉，避免它们抢指针事件干扰用例
    page.evaluate("() => ['izUpdateNotice', 'izIntroOverlay', 'izHelpModal'].forEach("
                  "id => { const e = document.getElementById(id); if (e) e.style.display = 'none'; })")
    page.wait_for_timeout(400)
    box = page.evaluate("() => { const r = document.getElementById('zoomDock').getBoundingClientRect();"
                        " return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }")
    return ctx, page, errors, box


def hover(page, box):
    page.mouse.move(300, 300)
    page.wait_for_timeout(300)
    page.mouse.move(box['x'], box['y'], steps=6)
    page.wait_for_timeout(450)


def main():
    ap = argparse.ArgumentParser(description='悬浮球气泡收起回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    ap.add_argument('--timeout', type=int, default=20)
    args = ap.parse_args()

    user_js = Path(args.user_js)
    if not user_js.is_file():
        sys.exit(f'找不到 {user_js}')
    source = user_js.read_text(encoding='utf-8')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')
    problems = []

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        ctx, page, errors, box = boot(browser, args, source, shim)

        # T1 主路径
        hover(page, box)
        t1_on = tips_state(page)
        page.mouse.move(420, 320, steps=12)
        page.wait_for_timeout(500)
        t1_off = tips_state(page)
        if t1_on['visible'] != 2:
            problems.append('T1 悬停时气泡没亮：%r' % (t1_on,))
        if t1_off['visible']:
            problems.append('T1 移开后气泡没收起：%r' % (t1_off,))
        print('[T1] 悬停→移开：亮 %s → 收 %s' % (t1_on['visible'], t1_off['visible']))

        # T2 看门狗：原地不动 7 秒
        hover(page, box)
        t2_on = tips_state(page)
        page.wait_for_timeout(7000)
        t2_off = tips_state(page)
        if t2_on['visible'] != 2:
            problems.append('T2 悬停时气泡没亮：%r' % (t2_on,))
        if t2_off['visible']:
            problems.append('T2 鼠标一直停在球上，7 秒后气泡还挂着：%r' % (t2_off,))
        print('[T2] 看门狗 6 秒：亮 %s → 收 %s' % (t2_on['visible'], t2_off['visible']))

        # T3 hold 住不放，只补一个区域外的 pointermove（浏览器漏发 mouseleave 的等价场景）
        hover(page, box)
        t3_on = tips_state(page)
        page.evaluate("""() => {
          document.dispatchEvent(new PointerEvent('pointermove', {
            bubbles: true, cancelable: true, clientX: 120, clientY: 120, pointerType: 'mouse'
          }));
        }""")
        page.wait_for_timeout(260)
        t3_off = tips_state(page)
        if t3_on['visible'] != 2:
            problems.append('T3 悬停时气泡没亮：%r' % (t3_on,))
        if t3_off['visible']:
            problems.append('T3 区域外的 pointermove 没让气泡收起：%r' % (t3_off,))
        print('[T3] 指针兜底：亮 %s → 收 %s' % (t3_on['visible'], t3_off['visible']))

        # T4 resize
        hover(page, box)
        t4_on = tips_state(page)
        page.set_viewport_size({'width': 1100, 'height': 720})
        page.wait_for_timeout(400)
        t4_off = tips_state(page)
        if t4_on['visible'] != 2:
            problems.append('T4 悬停时气泡没亮：%r' % (t4_on,))
        if t4_off['visible']:
            problems.append('T4 窗口尺寸变化后气泡还挂着：%r' % (t4_off,))
        print('[T4] resize：亮 %s → 收 %s' % (t4_on['visible'], t4_off['visible']))

        # T6 球 → 齿轮：慢慢挪过去也要能到（区间里有 8px 缝隙），齿轮能点开面板
        # （T4 改过视口，这里按当前尺寸重新取球心）
        box = page.evaluate("() => { const r = document.getElementById('zoomDock').getBoundingClientRect();"
                            " return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }")
        hover(page, box)
        gear = page.evaluate("() => { const r = document.getElementById('zoomSettings').getBoundingClientRect();"
                             " return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }")
        page.mouse.move(box['x'], box['y'])
        for i in range(1, 13):
            page.mouse.move(box['x'] + (gear['x'] - box['x']) * i / 12,
                            box['y'] + (gear['y'] - box['y']) * i / 12)
            page.wait_for_timeout(60)
        t6_mid = tips_state(page)
        page.mouse.click(gear['x'], gear['y'])
        page.wait_for_timeout(600)
        t6_panel = page.evaluate("() => { const o = document.getElementById('izModalOverlay');"
                                 " return !!(o && o.style.display === 'flex'); }")
        if not t6_mid['open']:
            problems.append('T6 球→齿轮慢慢挪过去时 dock 被收掉了：%r' % (t6_mid,))
        if not t6_panel:
            problems.append('T6 点齿轮没打开配置面板')
        print('[T6] 球→齿轮慢移：open=%s 面板=%s' % (t6_mid['open'], t6_panel))
        if t6_panel:
            page.keyboard.press('Escape')
            page.wait_for_timeout(500)

        # T7 展开时的透明区不吃点击：zone 内、球与齿轮之外的点，应该落到页面元素上
        hover(page, box)
        zone = page.evaluate("() => { const r = document.getElementById('zoomDockZone').getBoundingClientRect();"
                             " return { l: r.left, t: r.top, w: r.width, h: r.height }; }")
        probe = {'x': zone['l'] + 18, 'y': zone['t'] + 4}
        top = page.evaluate("(p) => { const el = document.elementFromPoint(p.x, p.y);"
                            " return el ? (el.id || el.className || el.tagName) : 'none'; }", probe)
        if 'zoomDockZone' in str(top):
            problems.append('T7 悬浮区空白处仍在吞指针事件（elementFromPoint=%s）' % top)
        print('[T7] 空白处命中元素：%s' % top)

        # T5 气泡数量
        final = tips_state(page)
        if final['count'] != 2:
            problems.append('T5 气泡节点数不是 2，出现重复残留：%r' % (final,))
        print('[T5] 气泡节点数：%s' % final['count'])

        if errors:
            problems.append('页面有 pageerror：' + errors[0])
        ctx.close()
        browser.close()

    if problems:
        print('\nFAIL')
        for item in problems:
            print(' -', item)
        sys.exit(1)
    print('\nPASS：移开即收 / 看门狗 6 秒 / 指针兜底 / resize 收起 / 球→齿轮可达 / 空白处不吃点击 / 无重复气泡')


if __name__ == '__main__':
    main()
