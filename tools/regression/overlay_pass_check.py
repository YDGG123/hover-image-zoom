#!/usr/bin/env python3
"""
「覆盖层放宽」回归（离线）

覆盖 5.11.0 对「贴在缩略图上的装饰层」的放行与边界：

O1 空蒙层   ：非链接卡片 + 实色蒙层（无字无控件）→ 能放大
O2 播放图标 ：蒙层里只有一个表示播放的 svg（正是改动前误拦的典型）→ 能放大
O3 短标签   ：蒙层带短标签（角标 / 页码）→ 仍能放大
O4 带按钮   ：蒙层里有按钮 → 不放行（避免把卡片操作区当成图片）
O5 大蒙层   ：蒙层面积远大于图片（整块内容区压暗，带短标签）→ 不放行
O6 全屏遮罩 ：fixed 全屏遮罩 → 不放行
O7 老行为   ：<a> 包住的卡片 + 蒙层（改动前就支持）→ 依旧能放大

用法：
  python3 tools/regression/overlay_pass_check.py
  python3 tools/regression/overlay_pass_check.py --headed
"""
import argparse
import sys
import time
from pathlib import Path

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit('缺少 playwright：pip install playwright && playwright install chromium')

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ORIGIN = 'https://overlay-case.test'

PIC = ("data:image/svg+xml;utf8,"
       "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>"
       "<rect width='600' height='400' fill='%233f7d4f'/>"
       "<text x='300' y='215' font-size='40' text-anchor='middle' fill='%23ffffff'>__TAG__</text></svg>")

PAGE_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>overlay regression</title>
<style>
  html,body{margin:0;background:#f7f8fa;font:14px/1.6 system-ui,sans-serif}
  .wrap{padding:24px;width:760px}
  .cell{margin-bottom:36px}
  .card{position:relative;width:600px}
  .card img{display:block;border-radius:8px}
  .mask{position:absolute;left:0;top:0;width:600px;height:400px;border-radius:8px}
  .solid{background:rgba(15,23,42,.42)}
  .deep{background:rgba(15,23,42,.82);z-index:2}
  .label{position:absolute;left:14px;bottom:12px;z-index:2;color:#fff;font-size:13px}
  .play{position:absolute;left:50%;top:50%;width:64px;height:64px;margin:-32px 0 0 -32px;z-index:2}
  .big{position:absolute;left:-40px;top:-30px;width:680px;height:520px;background:rgba(15,23,42,.7);z-index:2}
  .fixed{position:fixed;left:0;top:0;width:100vw;height:100vh;background:rgba(15,23,42,.86);z-index:9;color:#fff;padding:40px}
  .btn{position:absolute;right:12px;top:12px;z-index:3}
</style></head>
<body><div class="wrap" id="wrap"></div>
<script>
  const PIC = (tag) => "__PIC__".replace('__TAG__', tag);

  function card(tag, inner) {
    const d = document.createElement('div');
    d.className = 'cell';
    d.innerHTML = '<div class="card"><img width="600" height="400" alt="' + tag + '">' + inner + '</div>';
    d.querySelector('img').src = PIC(tag);
    return d;
  }
  const wrap = document.getElementById('wrap');
  wrap.appendChild(card('O1', '<div class="mask solid"></div>'));

  const o2 = card('O2', '<div class="mask deep"></div>');
  o2.querySelector('.mask').innerHTML =
    '<svg class="play" viewBox="0 0 64 64"><circle cx="32" cy="32" r="31" fill="rgba(0,0,0,.45)"/>'
    + '<path d="M26 20 L46 32 L26 44 Z" fill="#fff"/></svg>';
  wrap.appendChild(o2);

  wrap.appendChild(card('O3', '<div class="mask deep"><span class="label">1 / 5</span></div>'));

  const o4 = card('O4', '<div class="mask deep"></div>');
  o4.querySelector('.mask').innerHTML = '<button class="btn">收藏</button>';
  wrap.appendChild(o4);

  // O5：整块内容区压暗 + 短标签（面积远大于图片，不能当卡片封面）
  wrap.appendChild(card('O5', '<div class="big"><span style="position:absolute;left:20px;top:16px;color:#fff">精选图片</span></div>'));

  const o7 = document.createElement('div');
  o7.className = 'cell';
  o7.innerHTML = '<a href="#o7" style="display:block;width:600px"><div class="card">'
    + '<img width="600" height="400" alt="O7"><div class="mask deep"></div></div></a>';
  o7.querySelector('img').src = PIC('O7');
  wrap.appendChild(o7);

  // O6：整页 fixed 遮罩（有字，属于真遮罩），压在最上面
  const fx = document.createElement('div');
  fx.className = 'fixed'; fx.id = 'fxMask';
  fx.innerHTML = '<p>请先登录后继续浏览</p>';
  document.body.appendChild(fx);
  window.__hideFixed = () => { fx.style.display = 'none'; };
</script>
</body></html>""".replace('__PIC__', PIC)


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
      const im = c ? c.querySelector('img') : null;
      return { count: cs.length, src: im ? String(im.currentSrc || im.src || '') : '' };
    }""")


def wait_until(page, fn, timeout=6.0, step=0.12):
    end = time.time() + timeout
    st = state(page)
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(int(step * 1000))
    return st


def point_over(page, tag, offset=(0.5, 0.5)):
    """把目标卡片滚进视口，返回其图片中心（避免覆盖层影响取点）。"""
    return page.evaluate("""([tag, ox, oy]) => {
      const img = Array.from(document.querySelectorAll('img')).find(i => i.alt === tag);
      if (!img) return null;
      img.scrollIntoView({ block: 'center' });
      const r = img.getBoundingClientRect();
      return { x: r.x + r.width * ox, y: r.y + r.height * oy };
    }""", [tag, offset[0], offset[1]])


def hover(page, pt):
    page.mouse.move(pt['x'] - 40, pt['y'] - 30, steps=3)
    page.mouse.move(pt['x'], pt['y'], steps=8)
    return wait_until(page, lambda s: s['count'] > 0, timeout=2.6)


def dismiss(page):
    page.keyboard.press('Escape')
    page.mouse.move(6, 860, steps=4)
    wait_until(page, lambda s: s['count'] == 0, timeout=4)


def setup(ctx, source, shim):
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

    def handle(route):
        if route.request.url.startswith(ORIGIN):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
        else:
            route.abort()

    page.route('**/*', handle)
    page.add_init_script("localStorage.setItem('gm:image_zoom_intro_seen', 'true');")
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto(ORIGIN + '/page.html', wait_until='domcontentloaded', timeout=20000)
    page.wait_for_selector('#zoomSettings', timeout=8000)
    return page, errs


EXPECT_HIT = [('O1', '空蒙层'), ('O2', '播放图标'), ('O3', '短标签'), ('O7', '老行为：<a> 卡片')]
EXPECT_MISS = [('O4', '带按钮'), ('O5', '大蒙层'), ('O6', '全屏遮罩')]


def main():
    ap = argparse.ArgumentParser(description='覆盖层放宽回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    args = ap.parse_args()

    user_js = Path(args.user_js)
    if not user_js.is_file():
        sys.exit('找不到 %s' % user_js)
    source = user_js.read_text(encoding='utf-8')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')

    problems = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN')
        page, errs = setup(ctx, source, shim)

        page.evaluate('() => window.__hideFixed()')   # 先藏掉整页遮罩，逐项测卡片层
        page.wait_for_timeout(120)

        for tag, name in EXPECT_HIT:
            pt = point_over(page, tag)
            if not pt:
                problems.append('%s/%s 页面上找不到样张' % (tag, name))
                continue
            page.wait_for_timeout(150)
            st = hover(page, pt)
            ok = st['count'] > 0 and tag in st['src']
            print('[%s] %s：容器=%d 命中=%s' % (tag, name, st['count'], tag in st['src']))
            if not ok:
                problems.append('%s/%s 应当能放大，实际容器=%d' % (tag, name, st['count']))
            dismiss(page)

        for tag, name in EXPECT_MISS:
            if tag == 'O6':
                page.evaluate('() => { document.getElementById("fxMask").style.display = "block"; }')
                page.wait_for_timeout(150)
                pt = page.evaluate("""() => {
                  const img = Array.from(document.querySelectorAll('img')).find(i => i.alt === 'O1');
                  img.scrollIntoView({ block: 'center' });
                  const r = img.getBoundingClientRect();
                  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
                }""")
            else:
                pt = point_over(page, tag)
            if not pt:
                problems.append('%s/%s 页面上找不到样张' % (tag, name))
                continue
            page.wait_for_timeout(150)
            st = hover(page, pt)
            blocked = st['count'] == 0
            print('[%s] %s：容器=%d %s' % (tag, name, st['count'], '已拦截' if blocked else '被放行'))
            if not blocked:
                problems.append('%s/%s 应当拦截，实际放大成了 %s' % (tag, name, st['src'][:40]))
            if tag == 'O6':
                page.evaluate('() => window.__hideFixed()')
            dismiss(page)

        if errs:
            problems.append('页面报错：' + errs[0])
        browser.close()

    if problems:
        print('\nFAIL：')
        for x in problems:
            print(' -', x)
        return 1
    print('\nPASS：空蒙层 / 播放图标 / 短标签 / 带按钮拦截 / 大蒙层拦截 / 全屏遮罩拦截 / 老行为不变')
    return 0


if __name__ == '__main__':
    sys.exit(main())
