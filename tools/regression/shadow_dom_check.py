#!/usr/bin/env python3
"""
「Shadow DOM」回归（离线）

覆盖 open shadow root 里的图片能不能被扫到、能不能悬停、边界情况不误伤：

S1 嵌套两层   ：custom element 套 custom element，最内层的图悬停能放大
S2 遮挡命中   ：图被同 root 内的覆盖层挡住（target 不是 img），仍靠命中栈选中
S3 动态宿主   ：页面加载完才 attachShadow 的组件，里面的图照样登记
S4 根内新增   ：往已有 root 里追加图片 / 追加子组件，都能被观察器接管
S5 closed root：closed 拿不到就静默跳过——不报错、不出错误预览
S6 大体量     ：一页 60 个 root，首个仍能正常放大，且没有 pageerror

另做静态断言：穿透工具、root 注册与上限、每个 root 一个观察器都在。

用法：
  python3 tools/regression/shadow_dom_check.py
  python3 tools/regression/shadow_dom_check.py --headed
"""
import argparse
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

ORIGIN = 'https://shadow-case.test'

PIC = ("data:image/svg+xml;utf8,"
       "<svg xmlns='http://www.w3.org/2000/svg' width='600' height='400'>"
       "<rect width='600' height='400' fill='%236ea8fe'/>"
       "<text x='300' y='210' font-size='36' text-anchor='middle' fill='%23ffffff'>__TAG__</text></svg>")

PAGE_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>shadow regression</title>
<style>
  html,body{margin:0;background:#f6f7f9;font:14px/1.6 system-ui,sans-serif}
  .grid{display:flex;flex-wrap:wrap;gap:28px;padding:24px;width:1320px}
  .cell{width:600px}
  img{display:block;border-radius:8px}
  .card{position:relative;width:600px}
  inner-pic,outer-box,covered-pic,closed-pic,empty-box{display:block}
  .cover{position:absolute;left:0;top:0;width:600px;height:400px}
</style></head>
<body><div class="grid" id="grid"></div>
<script>
  const PIC = (tag) => "__PIC__".replace('__TAG__', tag);

  class InnerPic extends HTMLElement {
    connectedCallback() {
      if (this.__built) return;
      this.__built = true;
      const r = this.attachShadow({ mode: 'open' });
      r.innerHTML = '<div class="card"><img id="pic" width="600" height="400"></div>';
      r.querySelector('img').src = PIC(this.dataset.tag || 'INNER');
    }
  }
  class OuterBox extends HTMLElement {
    connectedCallback() {
      if (this.__built) return;
      this.__built = true;
      const r = this.attachShadow({ mode: 'open' });
      r.innerHTML = '<div class="card"><inner-pic data-tag="__TAG__"></inner-pic></div>'
        .replace('__TAG__', this.dataset.tag || 'NESTED');
    }
  }
  class CoveredPic extends HTMLElement {
    connectedCallback() {
      if (this.__built) return;
      this.__built = true;
      const r = this.attachShadow({ mode: 'open' });
      // 页面样式进不了 shadow，覆盖层与卡片的定位必须写成内联
      r.innerHTML = '<div class="card" style="position:relative;width:600px">'
        + '<img id="pic" width="600" height="400">'
        + '<div class="cover" style="position:absolute;left:0;top:0;width:600px;height:400px"></div></div>';
      r.querySelector('img').src = PIC('COVERED');
    }
  }
  class ClosedPic extends HTMLElement {
    connectedCallback() {
      if (this.__built) return;
      this.__built = true;
      const r = this.attachShadow({ mode: 'closed' });
      const img = document.createElement('img');
      img.width = 600; img.height = 400;
      img.src = PIC('CLOSED');
      r.appendChild(img);
    }
  }
  class EmptyBox extends HTMLElement {
    connectedCallback() {
      if (this.__built) return;
      this.__built = true;
      const r = this.attachShadow({ mode: 'open' });
      r.innerHTML = '<div class="card"><img id="pic" width="600" height="400"></div>';
      r.querySelector('img').src = PIC(this.dataset.tag || 'BOX');
    }
  }
  customElements.define('inner-pic', InnerPic);
  customElements.define('outer-box', OuterBox);
  customElements.define('covered-pic', CoveredPic);
  customElements.define('closed-pic', ClosedPic);
  customElements.define('empty-box', EmptyBox);

  const grid = document.getElementById('grid');
  function cell(html) {
    const d = document.createElement('div');
    d.className = 'cell';
    d.innerHTML = html;
    grid.appendChild(d);
    return d;
  }
  cell('<outer-box data-tag="NESTED"></outer-box>');
  cell('<covered-pic></covered-pic>');
  cell('<closed-pic></closed-pic>');
  cell('<div id="dynSlot"></div>');
  cell('<empty-box id="mutHost" data-tag="MUTATE"></empty-box>');

  // S3：加载完成后再挂 shadow 的组件
  window.__makeDynamic = function () {
    const host = document.createElement('div');
    const r = host.attachShadow({ mode: 'open' });
    r.innerHTML = '<div class="card"><img id="pic" width="600" height="400"></div>';
    r.querySelector('img').src = PIC('DYNAMIC');
    document.getElementById('dynSlot').appendChild(host);
    return true;
  };

  // S4：往已有 root 里追加图片与子组件
  window.__mutateRoot = function () {
    const r = document.getElementById('mutHost').shadowRoot;
    const img = document.createElement('img');
    img.width = 600; img.height = 400;
    img.className = 'late';
    img.src = PIC('LATE');
    r.appendChild(img);
    const sub = document.createElement('empty-box');
    sub.dataset.tag = 'SUBNEW';
    r.appendChild(sub);
    return true;
  };

  // S6：一页 60 个 root
  window.__bulk = function () {
    for (let i = 0; i < 60; i++) {
      const el = document.createElement('empty-box');
      el.dataset.tag = 'BULK-' + i;
      cell('').appendChild(el);
    }
    return document.querySelectorAll('.cell').length;
  };
</script>
</body></html>""".replace('__PIC__', PIC)


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def static_checks(source):
    problems = []
    for fn in ('deepTarget', 'deepElementFromPoint', 'deepElementsFromPoint',
               'hvScanImages', 'hvRegisterShadowRoot', 'hvPruneShadowRoots'):
        if fn + '(' not in source:
            problems.append('缺少 Shadow DOM 支撑函数：' + fn)
    if 'HV_SHADOW_MAX_ROOTS' not in source:
        problems.append('缺少 root 数量上限 HV_SHADOW_MAX_ROOTS')
    if not re.search(r"function hvObserveImages\(scope, rec\)", source):
        problems.append('观察器没有按 scope 参数化（仍是只观察 document.body）')
    if re.search(r"document\.querySelectorAll\('img:not\(\.image-zoom-processed\)'\)\.forEach\(observeImage\)", source):
        problems.append('initImages 仍在只扫 document 的图片')
    return problems


def state(page):
    return page.evaluate("""() => {
      const cs = Array.from(document.querySelectorAll('.image-zoom-container[data-iz-owner="fsm"]'));
      const c = cs[cs.length - 1];
      const im = c ? c.querySelector('img') : null;
      return { count: cs.length, src: im ? String(im.currentSrc || im.src || '') : '' };
    }""")


def wait_until(page, fn, timeout=8.0, step=0.12):
    end = time.time() + timeout
    st = state(page)
    while time.time() < end:
        st = state(page)
        if fn(st):
            return st
        page.wait_for_timeout(int(step * 1000))
    return st


def center_in_deep(page, path):
    """取 shadow 内元素在页面坐标系里的中心：逐层叠加各层 rect 的偏移。"""
    return page.evaluate("""(path) => {
      let node = document;
      let el = null;
      let ox = 0, oy = 0;
      for (const step of path) {
        if (step.host !== undefined) {
          const host = node.querySelector(step.host);
          if (!host || !host.shadowRoot) return null;
          el = host;
          node = host.shadowRoot;
        } else {
          el = node.querySelector(step.sel);
        }
        if (!el) return null;
        if (step.inner && el.shadowRoot) { node = el.shadowRoot; }
      }
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
    }""", path)


def hover(page, pt, steps=10):
    page.mouse.move(pt['x'], pt['y'], steps=steps)
    return wait_until(page, lambda s: s['count'] > 0)


def dismiss(page):
    page.keyboard.press('Escape')
    page.mouse.move(5, 880, steps=4)
    wait_until(page, lambda s: s['count'] == 0, timeout=4)


def setup(ctx, source, shim):
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.startswith(ORIGIN):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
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


def main():
    ap = argparse.ArgumentParser(description='Shadow DOM 回归')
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
        page, errs = setup(ctx, source, shim)

        # ---------- S1 嵌套两层 ----------
        pt = page.evaluate("""() => {
          const host = document.querySelector('outer-box');
          const inner = host.shadowRoot.querySelector('inner-pic');
          const img = inner.shadowRoot.querySelector('img');
          const r = img.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        }""")
        st = hover(page, pt)
        if not st['count'] or 'NESTED' not in st['src']:
            problems.append('S1 嵌套两层的图没能放大：%r' % (st,))
        print('[S1] 嵌套两层：容器=%d 图=%s' % (st['count'], 'NESTED' in st['src']))
        dismiss(page)

        # ---------- S2 覆盖层挡住图，靠命中栈选中 ----------
        pt = page.evaluate("""() => {
          const r = document.querySelector('covered-pic').shadowRoot;
          const c = r.querySelector('.cover').getBoundingClientRect();
          return { x: c.x + c.width / 2, y: c.y + c.height / 2 };
        }""")
        st = hover(page, pt)
        if not st['count'] or 'COVERED' not in st['src']:
            problems.append('S2 被覆盖层挡住时选不到底下的图：%r' % (st,))
        print('[S2] 遮挡命中：容器=%d 图=%s' % (st['count'], 'COVERED' in st['src']))
        dismiss(page)

        # ---------- S3 动态挂 shadow 的组件 ----------
        page.evaluate('() => window.__makeDynamic()')
        page.wait_for_timeout(600)
        pt = page.evaluate("""() => {
          const host = document.querySelector('#dynSlot > div');
          const r = host.shadowRoot.querySelector('img').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        }""")
        st = hover(page, pt)
        if not st['count'] or 'DYNAMIC' not in st['src']:
            problems.append('S3 加载后新建的 shadow 里的图没登记：%r' % (st,))
        print('[S3] 动态宿主：容器=%d 图=%s' % (st['count'], 'DYNAMIC' in st['src']))
        dismiss(page)

        # ---------- S4 已有 root 内新增图片 / 子组件 ----------
        page.evaluate('() => window.__mutateRoot()')
        page.wait_for_timeout(700)
        pt = page.evaluate("""() => {
          const r = document.getElementById('mutHost').shadowRoot;
          r.querySelector('img.late').scrollIntoView({ block: 'center' });
          const img = r.querySelector('img.late');
          const b = img.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }""")
        st = hover(page, pt)
        if not st['count'] or 'LATE' not in st['src']:
            problems.append('S4 root 内新增的图没被观察器接管：%r' % (st,))
        print('[S4] 根内新增：容器=%d 图=%s' % (st['count'], 'LATE' in st['src']))
        dismiss(page)

        pt = page.evaluate("""() => {
          const r = document.getElementById('mutHost').shadowRoot;
          const sub = r.querySelector('empty-box');
          const img = sub.shadowRoot.querySelector('img');
          const b = img.getBoundingClientRect();
          return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
        }""")
        st = hover(page, pt)
        if not st['count'] or 'SUBNEW' not in st['src']:
            problems.append('S4 root 内新增的子组件没被接管：%r' % (st,))
        print('[S4b] 根内子组件：容器=%d 图=%s' % (st['count'], 'SUBNEW' in st['src']))
        dismiss(page)

        # ---------- S5 closed root 静默跳过 ----------
        pt = page.evaluate("""() => {
          const r = document.querySelector('closed-pic').getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        }""")
        page.mouse.move(pt['x'], pt['y'], steps=10)
        page.wait_for_timeout(1200)
        st = state(page)
        if st['count']:
            problems.append('S5 closed root 里出了预览（不该能拿到）：%r' % (st,))
        print('[S5] closed root：容器=%d（期望 0）' % st['count'])
        dismiss(page)

        # ---------- S6 一页 60 个 root ----------
        n = page.evaluate('() => window.__bulk()')
        page.evaluate('() => window.scrollTo(0, 0)')
        page.wait_for_timeout(900)
        pt = page.evaluate("""() => {
          const host = document.querySelector('outer-box');
          const inner = host.shadowRoot.querySelector('inner-pic');
          const img = inner.shadowRoot.querySelector('img');
          const r = img.getBoundingClientRect();
          return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
        }""")
        st = hover(page, pt)
        if not st['count']:
            problems.append('S6 一页多个 root 后首个组件失效：%r' % (st,))
        print('[S6] 大体量：cell=%s 首组件容器=%d' % (n, st['count']))
        dismiss(page)

        if errs:
            problems.append('页面有 pageerror：' + errs[0])
        ctx.close()
        browser.close()

    print('\n脚本版本: %s' % ((re.search(r'^//\s*@version\s+(\S+)', source, re.M) or [None, '?'])[1]))
    print('\nPASS：嵌套两层 / 遮挡命中 / 动态宿主 / 根内新增 / closed 静默跳过 / 大体量不失效')
    if problems:
        print('\nFAIL：')
        for x in problems:
            print('  - ' + x)
        sys.exit(1)


if __name__ == '__main__':
    main()
