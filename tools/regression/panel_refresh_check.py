#!/usr/bin/env python3
"""
规则包自动刷新回归（离线）

复现「配置面板打开着 → 规则包自动更新完成 → 刷新面板状态」这条路径：
- 页面固定为 https://www.52pojie.cn/thread-regression.html（命中 52pojie.cn 规则）
- 规则包请求全部拦截，直接读仓库里已签名的 rules/ 文件，不走外网
- 脚本启动 1.5s 后会触发一次自动更新

通过条件：
1. 页面没有 pageerror（尤其不能出现 refreshPackStatusIfOpen is not defined）
2. 面板里的规则包状态变成「已加载规则包 v<version>」
3. 状态行出现「本站命中：吾爱破解」与「签名校验通过」

用法：
  python3 tools/regression/panel_refresh_check.py
  python3 tools/regression/panel_refresh_check.py --user-js /tmp/old-5.9.6.user.js   # 验证用例能抓到旧 bug
"""
import argparse
import json
import re
import sys
import time
from pathlib import Path
from urllib.parse import unquote

try:
    from playwright.sync_api import sync_playwright
except ImportError:
    sys.exit('缺少 playwright：pip install playwright && playwright install chromium')

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RULES = ROOT / 'rules'

PAGE_HTML = """<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>panel refresh regression</title>
<style>
  body{margin:0;font:14px/1.6 system-ui,sans-serif;background:#f6f7f9;color:#222}
  .wrap{width:900px;margin:40px auto}
  .hero{width:800px;height:400px;border-radius:12px;background:linear-gradient(135deg,#6ea8fe,#c3dafe);display:flex;align-items:center;justify-content:center;color:#fff;font-size:22px}
</style></head>
<body><div class="wrap"><div class="hero">regression fixture</div>
<p>本页面只用于规则包自动刷新回归，不联网。</p></div></body></html>"""


def find_chromium():
    for cand in ('/usr/local/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser',
                 '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'):
        if Path(cand).exists():
            return cand
    return None


def serve_rule_file(route, url):
    """把规则包 URL 映射到仓库 rules/ 下的同名文件。"""
    marker = '/hover-image-zoom/main/rules/'
    marker_at = '/hover-image-zoom@main/rules/'
    if marker in url:
        rel = url.split(marker, 1)[1]
    elif marker_at in url:
        rel = url.split(marker_at, 1)[1]
    else:
        route.fulfill(status=404, body='not a rule request')
        return
    rel = unquote(rel.split('?', 1)[0])
    path = (RULES / rel).resolve()
    if RULES.resolve() not in path.parents or not path.is_file():
        route.fulfill(status=404, body='missing rule file')
        return
    route.fulfill(status=200, content_type='application/json; charset=utf-8',
                  body=path.read_bytes())


def main():
    ap = argparse.ArgumentParser(description='规则包自动刷新回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    ap.add_argument('--timeout', type=int, default=15)
    args = ap.parse_args()

    user_js = Path(args.user_js)
    if not user_js.is_file():
        sys.exit(f'找不到 {user_js}')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')
    source = user_js.read_text(encoding='utf-8')
    version = (re.search(r'^//\s*@version\s+(\S+)', source, re.M) or [None, '0'])[1]
    index = json.loads((RULES / 'index.json').read_text(encoding='utf-8'))
    pack_version = index['version']

    errors, console_errors = [], []
    with sync_playwright() as p:
        chrome = find_chromium()
        browser = p.chromium.launch(executable_path=chrome, headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
        page = ctx.new_page()
        page.on('pageerror', lambda e: errors.append(str(e).split('\n')[0][:240]))
        page.on('console', lambda m: console_errors.append(m.text[:200]) if m.type == 'error' else None)

        def handle(route):
            url = route.request.url
            if url.startswith('https://www.52pojie.cn/'):
                if url.endswith('.html') or url.endswith('/'):
                    route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
                else:
                    route.fulfill(status=204, body='')
                return
            if 'hover-image-zoom' in url and '/rules/' in url:
                serve_rule_file(route, url)
                return
            # 其余请求一律切断，保证测试不依赖外网
            route.abort()

        page.route('**/*', handle)

        page.add_init_script(f"""
          try {{
            localStorage.setItem('gm:image_zoom_intro_seen', 'true');
            localStorage.setItem('gm:image_zoom_update_seen_{version}', 'true');
          }} catch (e) {{}}
        """)
        page.add_init_script(shim)
        page.add_init_script(';(function boot(){\n'
                             '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                             + source + '\n})();')

        page.goto('https://www.52pojie.cn/thread-regression.html',
                  wait_until='domcontentloaded', timeout=args.timeout * 1000)
        # 在 1.5s 自动更新触发前把面板打开，确保走「面板开着」的分支
        page.wait_for_selector('#zoomSettings', timeout=5000)
        page.evaluate("() => document.querySelector('#zoomSettings').click()")
        page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)

        deadline = time.time() + args.timeout
        status_text = note_text = ''
        while time.time() < deadline:
            status_text = page.evaluate("() => (document.querySelector('#izPackStatus')||{}).textContent || ''").strip()
            note_text = page.evaluate("() => (document.querySelector('#izPackNote')||{}).textContent || ''").strip()
            if f'已加载规则包 v{pack_version}' in status_text and '本站命中' in note_text:
                break
            page.wait_for_timeout(300)

        # 留一点时间给可能的异步报错冒出来
        page.wait_for_timeout(500)
        current_version = page.evaluate("() => (document.querySelector('#izPackStatus')||{}).textContent || ''").strip()
        ctx.close()
        browser.close()

    problems = []
    bad_errors = [e for e in errors if 'refreshPackStatusIfOpen' in e or 'ReferenceError' in e]
    if bad_errors:
        problems.append('出现 ReferenceError：' + bad_errors[0])
    if errors:
        problems.append('页面有 pageerror：' + errors[0])
    if f'已加载规则包 v{pack_version}' not in status_text:
        problems.append(f'规则包状态未刷新，读到「{status_text or "空"}」')
    if '本站命中' not in note_text or not ('吾爱破解' in note_text or '52pojie' in note_text):
        problems.append(f'本站命中信息不对，读到「{note_text or "空"}」')
    if '签名校验通过' not in note_text:
        problems.append('状态行缺少「签名校验通过」')

    print(f'脚本版本: {version} | 规则包版本: {pack_version}')
    print(f'状态行: {status_text or "（空）"}')
    print(f'说明行: {note_text[:160] or "（空）"}')
    if errors:
        print('pageerror:', errors[:3])
    if console_errors:
        print('console.error:', console_errors[:3])

    if problems:
        print('\nFAIL')
        for item in problems:
            print(' -', item)
        sys.exit(1)
    print('\nPASS：面板状态已刷新，无 ReferenceError')


if __name__ == '__main__':
    main()
