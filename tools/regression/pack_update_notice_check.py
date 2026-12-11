#!/usr/bin/env python3
"""
规则包更新提示回归（离线）

覆盖「云端规则包在用户端更新时会不会提示」这条新链路，以及它的几种真实使用方式：

S1 首装静默       ：本地没有任何缓存 → 自动拉一次整包，但不弹提示、不点小点
S2 版本变了有提示 ：本地有旧版（v2026120101，224 站）且已过陈旧阈值 → 弹「规则包已更新到
                    v… · 新增 8 站」，齿轮上亮未读小点
S3 提示里能回滚   ：点提示里的「回滚」→ 规则包回到旧版、小点熄灭、再弹一条「已回滚到 v…」
S4 版本没变不提示 ：本地缓存版本已是 v2026120801 且陈旧 → 会联网重校验，但版本相同 → 静默
S5 打开面板即读过 ：带着未读小点刷新页面，小点还在；点齿轮打开面板 → 小点熄灭
S6 固定版本不升级 ：钉住当前版本后，即使缓存已过陈旧阈值也完全不联网
S7 固定开关可用   ：面板里点「固定当前版本」→ 写入固定版本；再点「立即更新」→ 自动解除
S8 老用户首次更新 ：旧缓存没有站点总数时，提示退化为「共 232 站」
S10 同一版只提示一次：第一次拉包弹提示，之后重开同一页即使 meta 落后也不再弹（去重落在独立键上）
S11 回滚后不重复弹：点过「回滚」之后下一页自动升回同一版，也不再弹提示、不再劝回滚
S12 源站回旧版静默：本地版本比云端新时，自动校验既不降级也不提示（手动「立即更新」才强制跟随）
S13 回滚要粘住     ：点过回滚后下一页不会再自动升回这一版，本地停在回滚后的版本
S14 跳过只挡一版   ：被回滚掉的是 v2026120802 时，换成更新的 v2026120902 仍会照常自动升级
S15 立即更新解跳过 ：面板点「立即更新」→ 跳过记录清空、包跟到云端最新

另做几条静态断言：陈旧阈值已从 7 天缩到 24 小时；小点、toast 按钮、固定开关的样式/DOM 都在。

规则包请求全部拦截并直接读仓库里已签名的 rules/ 文件，不走外网。

用法：
  python3 tools/regression/pack_update_notice_check.py
  python3 tools/regression/pack_update_notice_check.py --user-js /tmp/old-5.9.7.user.js   # 验旧版会失败
  python3 tools/regression/pack_update_notice_check.py --headed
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
<html lang="zh-CN"><head><meta charset="utf-8"><title>pack update notice regression</title>
<style>
  body{margin:0;font:14px/1.6 system-ui,sans-serif;background:#f6f7f9;color:#222}
  .wrap{width:900px;margin:40px auto}
  .hero{width:800px;height:400px;border-radius:12px;background:linear-gradient(135deg,#6ea8fe,#c3dafe);display:flex;align-items:center;justify-content:center;color:#fff;font-size:22px}
</style></head>
<body><div class="wrap"><div class="hero">regression fixture</div>
<p>本页面只用于规则包更新提示回归，不联网。</p></div></body></html>"""

OLD_VERSION = 2026120101
OLD_DOMAIN_TOTAL = 224
THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000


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


def static_checks(source):
    problems = []
    if not re.search(r'RULE_PACK_STALE_MS\s*=\s*24 \* 60 \* 60 \* 1000', source):
        problems.append('陈旧阈值不是 24 小时（RULE_PACK_STALE_MS）')
    if 'id="izPackNewDot"' not in source:
        problems.append('齿轮上缺少未读小点节点 #izPackNewDot')
    if '.hv-toast .hv-t-act{' not in source:
        problems.append('toast 缺少行动按钮样式 .hv-t-act')
    if 'function announceRulePackUpdate' not in source:
        problems.append('缺少 announceRulePackUpdate 提示入口')
    if 'RULE_PACK_PIN_KEY' not in source:
        problems.append('缺少规则包固定版本（RULE_PACK_PIN_KEY）')
    if 'id="izPackPinWrap"' not in source:
        problems.append('面板缺少「固定当前版本」开关 #izPackPinWrap')
    if 'function packIsPinned' not in source:
        problems.append('缺少 packIsPinned 判定')
    if 'id="izPackHigh"' not in source:
        problems.append('面板缺少「本版新增」行 #izPackHigh')
    if 'highlights' not in source:
        problems.append('index.highlights 没有被读取')
    return problems


def seed(page, pack, meta, dot=None, pin=None, notice=None, skip=None):
    """按 gm-shim 的存储格式预置缓存（键前缀 gm:，值 JSON）。"""
    def js(obj):
        return json.dumps(obj, ensure_ascii=False)
    script = [
        "(function(){",
        "  const S = window.localStorage;",
        "  S.setItem('gm:image_zoom_intro_seen', 'true');",
        "  S.setItem('gm:image_zoom_update_seen_' + (window.__hvVer || 'x'), 'true');",
    ]
    if pack is not None:
        script.append(f"  S.setItem('gm:image_zoom_rule_pack_current', {json.dumps(js(pack))});")
    if meta is not None:
        script.append(f"  S.setItem('gm:image_zoom_rule_pack_meta', {json.dumps(js(meta))});")
    if dot is not None:
        script.append(f"  S.setItem('gm:image_zoom_rule_pack_dot', {json.dumps(js(dot))});")
    if pin is not None:
        script.append(f"  S.setItem('gm:image_zoom_rule_pack_pin', {json.dumps(js(pin))});")
    if notice is not None:
        script.append(f"  S.setItem('gm:image_zoom_rule_pack_notice', {json.dumps(js(notice))});")
    if skip is not None:
        script.append(f"  S.setItem('gm:image_zoom_rule_pack_skip', {json.dumps(js(skip))});")
    script.append("})();")
    page.add_init_script('\n'.join(script))


def read_state(page):
    return page.evaluate("""() => {
      const g = (k) => { try { const v = window.GM_getValue(k, null); return v; } catch (e) { return null; } };
      const toastEl = document.getElementById('hvToastEl');
      const dot = document.getElementById('izPackNewDot');
      return {
        toast: toastEl ? (toastEl.textContent || '') : '',
        toastOn: !!(toastEl && toastEl.classList.contains('on')),
        actLabel: (document.querySelector('#hvToastEl .hv-t-act') || {}).textContent || '',
        dotOn: !!(dot && dot.classList.contains('on')),
        dotExists: !!dot,
        pack: g('image_zoom_rule_pack_current'),
        meta: g('image_zoom_rule_pack_meta'),
        pendingDot: g('image_zoom_rule_pack_dot'),
        notice: g('image_zoom_rule_pack_notice'),
        skip: g('image_zoom_rule_pack_skip'),
        pin: g('image_zoom_rule_pack_pin'),
        pinOn: (() => { const w = document.getElementById('izPackPinWrap'); return !!(w && w.getAttribute('aria-checked') === 'true'); })(),
        status: ((document.getElementById('izPackStatus') || {}).textContent || '').trim()
      };
    }""")


def boot(browser, args, user_js_source, shim, seed_pack=None, seed_meta=None, seed_dot=None,
         seed_pin=None, seed_notice=None, seed_skip=None, open_panel=False, wait_ms=9000, counter=None):
    """开一个新上下文跑一次页面，返回 (errors, state_history, page_handle_done)。"""
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if counter is not None and '/rules/index.json' in url:
            counter['index'] = counter.get('index', 0) + 1
        if url.startswith('https://www.52pojie.cn/'):
            if url.endswith('.html') or url.endswith('/'):
                route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            else:
                route.fulfill(status=204, body='')
            return
        if 'hover-image-zoom' in url and '/rules/' in url:
            serve_rule_file(route, url)
            return
        route.abort()

    page.route('**/*', handle)
    seed(page, seed_pack, seed_meta, seed_dot, seed_pin, seed_notice, seed_skip)
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + user_js_source + '\n})();')
    page.goto('https://www.52pojie.cn/thread-regression.html',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)

    if open_panel:
        page.evaluate("() => document.querySelector('#zoomSettings').click()")
        page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)

    history = []
    deadline = time.time() + wait_ms / 1000.0
    while time.time() < deadline:
        history.append(read_state(page))
        page.wait_for_timeout(250)
    history.append(read_state(page))
    ctx.close()
    return errors, history


def old_pack():
    return {'version': OLD_VERSION, 'updatedAt': '2026-12-01T10:00:00+08:00', 'domains': []}


def old_meta(version=OLD_VERSION):
    stale = int(time.time() * 1000) - THREE_DAYS_MS
    return {'fetchedAt': stale, 'revalidatedAt': stale, 'source': 'remote', 'version': version,
            'at': '2026-12-01T10:00:00+08:00', 'domains': [], 'verified': True,
            'domainTotal': OLD_DOMAIN_TOTAL}


def highlights_case(browser, args, source, shim, expected_label):
    """S9：拿到新包后面板要列出「本版新增」的站点（老用户没有基线也能看到）。"""
    problems = []
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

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
        route.abort()

    page.route('**/*', handle)
    seed(page, old_pack(), old_meta())
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto('https://www.52pojie.cn/thread-regression.html',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    page.evaluate("() => document.querySelector('#zoomSettings').click()")
    page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)
    page.evaluate("() => { const el = document.querySelector('[data-view=rules]'); if (el) el.click(); }")

    text = ''
    deadline = time.time() + 15
    while time.time() < deadline:
        text = page.evaluate("""() => {
          const e = document.getElementById('izPackHigh');
          if (!e || e.style.display === 'none') return '';
          return (e.textContent || '').trim();
        }""")
        if text:
            break
        page.wait_for_timeout(250)

    if errs:
        problems.append('S9 有 pageerror：' + errs[0])
    if '本版新增' not in text:
        problems.append('S9 面板没显示「本版新增」，读到「%s」' % text[:60])
    if expected_label not in text:
        problems.append('S9 「本版新增」里没有「%s」，读到「%s」' % (expected_label, text[:80]))
    print('[S9] 本版新增：%r' % text[:80])
    ctx.close()
    return problems


SEED_ONCE_TPL = """
(function(){
  if (localStorage.getItem('__hv_seeded_once')) return;
  const S = localStorage;
  S.setItem('gm:image_zoom_intro_seen', 'true');
  S.setItem('gm:image_zoom_rule_pack_current', %s);
  S.setItem('gm:image_zoom_rule_pack_meta', %s);
  S.setItem('__hv_seeded_once', '1');
})();
"""


def repeat_case(browser, args, source, shim, pack_version, expect_toast):
    """S10 / S11：同一版本只提示一次；点过回滚后自动升回同一版也不再弹。"""
    problems = []
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))
    counter = {'index': 0}

    def handle(route):
        url = route.request.url
        if '/rules/index.json' in url:
            counter['index'] += 1
        if url.startswith('https://www.52pojie.cn/'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
        if 'hover-image-zoom' in url and '/rules/' in url:
            serve_rule_file(route, url)
            return
        route.abort()

    page.route('**/*', handle)
    page.add_init_script(SEED_ONCE_TPL % (
        json.dumps(json.dumps(old_pack(), ensure_ascii=False)),
        json.dumps(json.dumps(old_meta(), ensure_ascii=False))))
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')

    def open_page():
        page.goto('https://www.52pojie.cn/thread-regression.html',
                  wait_until='domcontentloaded', timeout=args.timeout * 1000)
        page.wait_for_selector('#zoomSettings', timeout=6000)
        text = ''
        deadline = time.time() + 9
        while time.time() < deadline:
            st = read_state(page)
            if st['toastOn'] and expect_toast in st['toast']:
                text = st['toast']
                break
            page.wait_for_timeout(250)
        return text

    first = open_page()
    if errs:
        problems.append('S10 有 pageerror：' + errs[0])
    if expect_toast not in first:
        problems.append('S10 第一次拉包没提示，读到「%s」' % (first or '（空）')[:80])
    st = read_state(page)
    if not (st['notice'] or {}).get('version') == pack_version:
        problems.append('S10 没写下去重键，读到 %r' % (st['notice'],))

    # 第二次开同一页：把 meta 人为退回旧版，模拟 meta 落后（写入被打断 / 多标签页 / 回滚）
    page.evaluate("""(oldMeta) => {
      window.GM_setValue('image_zoom_rule_pack_meta', oldMeta);
    }""", old_meta())
    page.goto('https://www.52pojie.cn/thread-regression.html?again=1',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    page.wait_for_timeout(7000)
    st2 = read_state(page)
    if st2['toastOn'] and expect_toast in st2['toast']:
        problems.append('S10 meta 落后时又弹了同一版提示：「%s」' % st2['toast'][:60])
    if (st2['pack'] or {}).get('version') != pack_version:
        problems.append('S10 去重后规则包没照常更新，current=%r' % ((st2['pack'] or {}).get('version'),))
    print('[S10] 同版只提示一次：第一次=%r 第二次=%r 去重键=%r' % (
        first[:40], st2['toast'][:40], (st2['notice'] or {}).get('version')))

    # S11：回滚后下一页自动升回同一版 → 不再弹提示，且回滚要粘住
    page.evaluate("""(args) => {
      window.GM_setValue('image_zoom_rule_pack_current', args.pack);
      window.GM_setValue('image_zoom_rule_pack_meta', args.meta);
      window.GM_setValue('image_zoom_rule_pack_notice', null);
      window.GM_setValue('image_zoom_rule_pack_skip', null);
    }""", {'pack': old_pack(), 'meta': old_meta()})
    page.goto('https://www.52pojie.cn/thread-regression.html?roll=1',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    clicked = False
    deadline = time.time() + 9
    while time.time() < deadline and not clicked:
        clicked = page.evaluate("""() => {
          const a = document.querySelector('#hvToastEl .hv-t-act');
          if (!a) return false;
          a.click();
          return true;
        }""")
        page.wait_for_timeout(200)
    if not clicked:
        problems.append('S11 回滚场景没等到带「回滚」的提示')
    st_rolled = read_state(page)
    if not st_rolled['skip']:
        problems.append('S11 回滚后没记下跳过版本')
    page.goto('https://www.52pojie.cn/thread-regression.html?rolled=1',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    page.wait_for_timeout(7000)
    st3 = read_state(page)
    if st3['toastOn'] and ('规则包已更新到' in st3['toast'] or 'Rule pack updated' in st3['toast']):
        problems.append('S11 回滚后再升回同一版又提示了：「%s」' % st3['toast'][:60])
    if (st3['pack'] or {}).get('version') != OLD_VERSION:
        problems.append('S13 回滚没粘住：重开后包又变成 %r（应停在 v%s）'
                        % ((st3['pack'] or {}).get('version'), OLD_VERSION))
    print('[S11] 回滚后重开：提示=%r 包=%r' % (st3['toast'][:40], (st3['pack'] or {}).get('version')))
    if errs:
        problems.append('S10/S11 有 pageerror（后段）：' + errs[-1])
    ctx.close()
    return problems


def downgrade_case(browser, args, source, shim, pack_version):
    """S12：本地版本比云端新 → 不降级、不提示。"""
    problems = []
    newer = pack_version + 100
    errs, hist = boot(browser, args, source, shim,
                      seed_pack={'version': newer, 'updatedAt': '2027-01-01T00:00:00+08:00', 'domains': []},
                      seed_meta=old_meta(version=newer), wait_ms=9000)
    st = hist[-1]
    if errs:
        problems.append('S12 有 pageerror：' + errs[0])
    toasts = [h for h in hist if h['toastOn'] and h['toast']]
    if toasts:
        problems.append('S12 源站回旧版却提示了：「%s」' % toasts[0]['toast'][:60])
    if (st['pack'] or {}).get('version') != newer:
        problems.append('S12 自动校验把本地降级了：current=%r' % ((st['pack'] or {}).get('version'),))
    print('[S12] 源站旧版：包=%r 提示=%r' % ((st['pack'] or {}).get('version'), st['toast'][:40]))
    return problems


def skip_cases(browser, args, source, shim, pack_version):
    """S14 / S15：跳过只挡被回滚的那一版；手动「立即更新」解除跳过。"""
    problems = []

    # S14：跳过的是「更旧的那版」→ 云端有新版本时照常升级
    errs, hist = boot(browser, args, source, shim, seed_pack=old_pack(), seed_meta=old_meta(),
                      seed_skip={'version': OLD_VERSION, 'at': int(time.time() * 1000)}, wait_ms=9000)
    st14 = hist[-1]
    if errs:
        problems.append('S14 有 pageerror：' + errs[0])
    if (st14['pack'] or {}).get('version') != pack_version:
        problems.append('S14 跳过旧版后没有升级到新版：%r' % ((st14['pack'] or {}).get('version'),))
    print('[S14] 跳过旧版不挡新版：包=%r' % ((st14['pack'] or {}).get('version'),))

    # S15：skip 正好等于云端版本 → 不自动升；点「立即更新」→ 升上去且 skip 清空
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs15 = []
    page.on('pageerror', lambda e: errs15.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.startswith('https://www.52pojie.cn/'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
        if 'hover-image-zoom' in url and '/rules/' in url:
            serve_rule_file(route, url)
            return
        route.abort()

    page.route('**/*', handle)
    seed(page, old_pack(), old_meta(), skip={'version': pack_version, 'at': int(time.time() * 1000)})
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto('https://www.52pojie.cn/thread-regression.html',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    page.wait_for_timeout(7000)
    before = read_state(page)
    before_toast = [h for h in [before] if h['toastOn'] and h['toast']]
    if (before['pack'] or {}).get('version') != OLD_VERSION:
        problems.append('S15 被跳过的版本还是被自动升上去了：%r' % ((before['pack'] or {}).get('version'),))
    if before_toast:
        problems.append('S15 跳过的版本又弹提示了：「%s」' % before_toast[0]['toast'][:60])
    page.evaluate("() => document.querySelector('#zoomSettings').click()")
    page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)
    page.evaluate("() => { const el = document.querySelector('[data-view=rules]'); if (el) el.click(); }")
    page.wait_for_timeout(300)
    page.evaluate("() => document.getElementById('izPackUpdateBtn').click()")
    deadline = time.time() + 12
    after = read_state(page)
    while time.time() < deadline:
        after = read_state(page)
        if (after['pack'] or {}).get('version') == pack_version:
            break
        page.wait_for_timeout(250)
    if (after['pack'] or {}).get('version') != pack_version:
        problems.append('S15 手动「立即更新」没升上去：%r' % ((after['pack'] or {}).get('version'),))
    if after['skip']:
        problems.append('S15 手动「立即更新」没清掉跳过记录：%r' % (after['skip'],))
    if errs15:
        problems.append('S15 有 pageerror：' + errs15[0])
    print('[S15] 立即更新解跳过：升级前=%r 之后=%r skip=%r' % (
        (before['pack'] or {}).get('version'), (after['pack'] or {}).get('version'), after['skip']))
    ctx.close()
    return problems


def main():
    ap = argparse.ArgumentParser(description='规则包更新提示回归')
    ap.add_argument('--user-js', default=str(ROOT / 'hover-image-zoom.user.js'))
    ap.add_argument('--headed', action='store_true')
    ap.add_argument('--timeout', type=int, default=20)
    args = ap.parse_args()

    user_js = Path(args.user_js)
    if not user_js.is_file():
        sys.exit(f'找不到 {user_js}')
    shim = (ROOT / 'tools/live-check/gm-shim.js').read_text(encoding='utf-8')
    source = user_js.read_text(encoding='utf-8')
    version = (re.search(r'^//\s*@version\s+(\S+)', source, re.M) or [None, '0'])[1]
    index = json.loads((RULES / 'index.json').read_text(encoding='utf-8'))
    pack_version = index['version']
    pack_total = len(index['domains'])
    expect_toast = f'规则包已更新到 v{pack_version} · 新增 {pack_total - OLD_DOMAIN_TOTAL} 站'

    problems = static_checks(source)

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=find_chromium(), headless=not args.headed,
                                    args=['--no-sandbox', '--disable-dev-shm-usage',
                                          '--disable-web-security', '--lang=zh-CN'])

        # ---------- S1 首装：拉包但不提示 ----------
        errs, hist = boot(browser, args, source, shim, wait_ms=7000)
        s1_toast = [h for h in hist if h['toastOn'] and h['toast']]
        s1 = hist[-1]
        if errs:
            problems.append('S1 首装有 pageerror：' + errs[0])
        if s1_toast:
            problems.append('S1 首装不该弹提示，却读到「%s」' % s1_toast[0]['toast'][:60])
        if s1['dotOn']:
            problems.append('S1 首装不该亮小点')
        if not (s1['pack'] and s1['pack'].get('version') == pack_version):
            problems.append('S1 首装没拉到规则包，current=%r' % (s1['pack'],))
        print('[S1] 首装静默：包=%s 提示=%r 小点=%s' % (
            (s1['pack'] or {}).get('version'), s1['toast'][:40], s1['dotOn']))

        # ---------- S2 版本变了：提示 + 小点 ----------
        errs, hist = boot(browser, args, source, shim, seed_pack=old_pack(), seed_meta=old_meta(),
                          wait_ms=9000)
        hit = next((h for h in hist if h['toastOn'] and expect_toast in h['toast']), None)
        s2 = hist[-1]
        if errs:
            problems.append('S2 有 pageerror：' + errs[0])
        if not hit:
            problems.append('S2 没看到「%s」，实际读到「%s」'
                            % (expect_toast, (s2['toast'] or '（空）')[:80]))
        elif hit['actLabel'].strip() != '回滚':
            problems.append('S2 提示里缺少「回滚」按钮，读到「%s」' % hit['actLabel'])
        if not s2['dotOn']:
            problems.append('S2 齿轮上的未读小点没亮')
        if not (s2['pack'] and s2['pack'].get('version') == pack_version):
            problems.append('S2 规则包没更新到 v%s，current=%r' % (pack_version, (s2['pack'] or {}).get('version')))
        print('[S2] 更新提示：%r 小点=%s 包=%s' % (
            (hit or {}).get('toast', '')[:70], s2['dotOn'], (s2['pack'] or {}).get('version')))

        # ---------- S3 点「回滚」 ----------
        problems += rollback_case(browser, args, source, shim)

        # ---------- S4 版本没变：静默 ----------
        errs, hist = boot(browser, args, source, shim, seed_pack=old_pack(),
                          seed_meta=old_meta(version=pack_version), wait_ms=8000)
        s4 = hist[-1]
        s4_toast = [h for h in hist if h['toastOn'] and h['toast']]
        if errs:
            problems.append('S4 有 pageerror：' + errs[0])
        if s4_toast:
            problems.append('S4 版本没变却弹了提示：「%s」' % s4_toast[0]['toast'][:60])
        if s4['dotOn']:
            problems.append('S4 版本没变却亮了小点')
        # 版本没变时，两条分支都会把「刚校验过」的时间戳写回（304 分支写 revalidatedAt，
        # 重下本站文件的走完整落盘写 fetchedAt）——总之必须有一个是刚刚的
        meta4 = s4['meta'] or {}
        fresh = max(int(meta4.get('revalidatedAt') or 0), int(meta4.get('fetchedAt') or 0))
        if fresh < int(time.time() * 1000) - 60000:
            problems.append('S4 没写回校验时间戳，说明没真的联网重校验：%r' % (meta4,))
        print('[S4] 版本未变静默：提示=%r 小点=%s' % (s4['toast'][:40], s4['dotOn']))

        # ---------- S5 未读小点跨页保留，打开面板即熄 ----------
        errs, hist = boot(browser, args, source, shim, seed_pack=old_pack(), seed_meta=old_meta(),
                          seed_dot={'version': pack_version, 'at': int(time.time() * 1000)},
                          wait_ms=2500)
        s5a = hist[0]
        if errs:
            problems.append('S5 有 pageerror：' + errs[0])
        if not s5a['dotOn']:
            problems.append('S5 带未读小点刷新后小点没亮')

        ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
        page = ctx.new_page()
        errs5 = []
        page.on('pageerror', lambda e: errs5.append(str(e).split('\n')[0][:240]))

        def handle5(route):
            url = route.request.url
            if url.startswith('https://www.52pojie.cn/'):
                route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
                return
            if 'hover-image-zoom' in url and '/rules/' in url:
                serve_rule_file(route, url)
                return
            route.abort()

        page.route('**/*', handle5)
        seed(page, old_pack(), old_meta(), {'version': pack_version, 'at': int(time.time() * 1000)})
        page.add_init_script(shim)
        page.add_init_script(';(function boot(){\n'
                             '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                             + source + '\n})();')
        page.goto('https://www.52pojie.cn/thread-regression.html',
                  wait_until='domcontentloaded', timeout=args.timeout * 1000)
        page.wait_for_selector('#zoomSettings', timeout=6000)
        dot_before = page.evaluate("() => { const d = document.getElementById('izPackNewDot'); return !!(d && d.classList.contains('on')); }")
        page.evaluate("() => document.querySelector('#zoomSettings').click()")
        page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)
        page.wait_for_timeout(400)
        after = read_state(page)
        if errs5:
            problems.append('S5 打开面板有 pageerror：' + errs5[0])
        if not dot_before:
            problems.append('S5 打开面板前小点已熄灭')
        if after['dotOn']:
            problems.append('S5 打开面板后小点还亮着')
        if after['pendingDot']:
            problems.append('S5 打开面板后未读标记没清掉：%r' % (after['pendingDot'],))
        print('[S5] 打开面板即读过：开前=%s 开后=%s' % (dot_before, after['dotOn']))
        ctx.close()

        # ---------- S10 / S11 同一版本只提示一次 ----------
        problems += repeat_case(browser, args, source, shim, pack_version, expect_toast)

        # ---------- S12 源站回旧版：静默且不降级 ----------
        problems += downgrade_case(browser, args, source, shim, pack_version)

        # ---------- S13–S15 回滚粘住 / 只挡一版 / 立即更新解跳过 ----------
        problems += skip_cases(browser, args, source, shim, pack_version)

        # ---------- S6 钉住当前版本：完全不联网 ----------
        counter = {'index': 0}
        errs, hist = boot(browser, args, source, shim,
                          seed_pack={'version': pack_version, 'updatedAt': '2026-12-08T20:28:30+08:00', 'domains': []},
                          seed_meta=old_meta(version=pack_version), seed_pin=pack_version,
                          wait_ms=6000, counter=counter)
        s6 = hist[-1]
        if errs:
            problems.append('S6 有 pageerror：' + errs[0])
        if counter['index']:
            problems.append('S6 钉住版本后仍然联网拉了 %d 次 index' % counter['index'])
        if s6['toastOn'] and s6['toast']:
            problems.append('S6 钉住期间不该弹提示：「%s」' % s6['toast'][:60])
        print('[S6] 钉住 v%s：index 请求 %d 次' % (pack_version, counter['index']))

        # ---------- S7 面板固定开关 + 手动更新解除 ----------
        problems += pin_toggle_case(browser, args, source, shim, pack_version)

        # ---------- S8 老用户首次更新（旧缓存没有站点总数） ----------
        meta_no_total = old_meta()
        meta_no_total.pop('domainTotal', None)
        errs, hist = boot(browser, args, source, shim, seed_pack=old_pack(),
                          seed_meta=meta_no_total, wait_ms=9000)
        expect_fallback = '规则包已更新到 v%s · 共 %d 站' % (pack_version, pack_total)
        hit8 = next((h for h in hist if h['toastOn'] and expect_fallback in h['toast']), None)
        if errs:
            problems.append('S8 有 pageerror：' + errs[0])
        if not hit8:
            problems.append('S8 没看到「%s」，实际读到「%s」'
                            % (expect_fallback, (hist[-1]['toast'] or '（空）')[:80]))
        print('[S8] 老用户首次更新：%r' % ((hit8 or {}).get('toast', '')[:70]))

        # ---------- S9 面板「本版新增」 ----------
        labels = [h.get('label') for h in index.get('highlights', []) if h.get('label')]
        if not labels:
            problems.append('rules/index.json 没有 highlights，S9 无从验证')
        else:
            problems += highlights_case(browser, args, source, shim, labels[0])

        browser.close()

    print('\n脚本版本: %s | 规则包版本: %s（%d 站）' % (version, pack_version, pack_total))
    print('\nPASS：首装静默 / 版本变了提示可回滚 / 版本没变静默 / 打开面板即读过 / 固定版本不联网 /'
          ' 固定开关与解除 / 老用户首次更新 / 本版新增 / 同版只提示一次 / 回滚粘住 / 源站回旧版静默 /'
          ' 跳过只挡一版 / 立即更新解跳过')
    if problems:
        print('\nFAIL：')
        for x in problems:
            print('  - ' + x)
        sys.exit(1)


def pin_toggle_case(browser, args, source, shim, pack_version):
    """S7：面板里的固定开关能钉住当前版本，点「立即更新」会解除。"""
    problems = []
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.startswith('https://www.52pojie.cn/'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
        if 'hover-image-zoom' in url and '/rules/' in url:
            serve_rule_file(route, url)
            return
        route.abort()

    page.route('**/*', handle)
    seed(page, {'version': pack_version, 'updatedAt': '2026-12-08T20:28:30+08:00', 'domains': []},
         old_meta(version=pack_version))
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto('https://www.52pojie.cn/thread-regression.html',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)
    page.evaluate("() => document.querySelector('#zoomSettings').click()")
    page.wait_for_selector('#izConfigPanel', state='attached', timeout=5000)
    page.evaluate("() => { const el = document.querySelector('[data-view=rules]'); if (el) el.click(); }")
    page.wait_for_timeout(300)

    on = page.evaluate("() => { const w = document.getElementById('izPackPinWrap'); return !!(w && w.getAttribute('aria-checked') === 'true'); }")
    page.evaluate("() => document.querySelector('#izPackPinWrap').click()")
    page.wait_for_timeout(300)
    st = read_state(page)
    if on:
        problems.append('S7 初始状态不该是已固定')
    if not st['pin']:
        problems.append('S7 点开关后没写入固定版本：%r' % (st['pin'],))
    if not st['pinOn']:
        problems.append('S7 点开关后 UI 没变成已固定')
    note = page.evaluate("() => (document.getElementById('izPackNote') || {}).textContent || ''")
    if '已固定 v' not in note:
        problems.append('S7 状态行没写「已固定 v…」，读到「%s」' % note[:80])

    page.evaluate("() => document.querySelector('#izPackUpdateBtn').click()")
    deadline = time.time() + 10
    pin_after = st['pin']
    while time.time() < deadline:
        pin_after = page.evaluate("() => window.GM_getValue('image_zoom_rule_pack_pin', null)")
        if not pin_after:
            break
        page.wait_for_timeout(250)
    if pin_after:
        problems.append('S7 手动更新后固定没解除：%r' % (pin_after,))
    if errs:
        problems.append('S7 有 pageerror：' + errs[0])
    print('[S7] 固定开关：开→%r，手动更新后→%r' % (st['pin'], pin_after))
    ctx.close()
    return problems


def rollback_case(browser, args, source, shim):
    """S3：更新提示里点「回滚」→ 包回旧版、小点熄灭。"""
    problems = []
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, locale='zh-CN')
    page = ctx.new_page()
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e).split('\n')[0][:240]))

    def handle(route):
        url = route.request.url
        if url.startswith('https://www.52pojie.cn/'):
            route.fulfill(status=200, content_type='text/html; charset=utf-8', body=PAGE_HTML)
            return
        if 'hover-image-zoom' in url and '/rules/' in url:
            serve_rule_file(route, url)
            return
        route.abort()

    page.route('**/*', handle)
    seed(page, old_pack(), old_meta())
    page.add_init_script(shim)
    page.add_init_script(';(function boot(){\n'
                         '  if (!document.documentElement) { setTimeout(boot, 0); return; }\n'
                         + source + '\n})();')
    page.goto('https://www.52pojie.cn/thread-regression.html',
              wait_until='domcontentloaded', timeout=args.timeout * 1000)
    page.wait_for_selector('#zoomSettings', timeout=6000)

    clicked = False
    deadline = time.time() + 10
    while time.time() < deadline:
        if page.evaluate("() => !!document.querySelector('#hvToastEl .hv-t-act')"):
            page.evaluate("() => document.querySelector('#hvToastEl .hv-t-act').click()")
            clicked = True
            break
        page.wait_for_timeout(200)
    if not clicked:
        problems.append('S3 等不到提示里的「回滚」按钮')
    page.wait_for_timeout(500)
    state = read_state(page)
    if errs:
        problems.append('S3 有 pageerror：' + errs[0])
    if clicked:
        if not (state['pack'] and state['pack'].get('version') == OLD_VERSION):
            problems.append('S3 回滚后规则包不是 v%s，current=%r'
                            % (OLD_VERSION, (state['pack'] or {}).get('version')))
        if state['dotOn']:
            problems.append('S3 回滚后小点还亮着')
        if '已回滚到 v%s' % OLD_VERSION not in state['toast']:
            problems.append('S3 回滚后没看到「已回滚到 v%s」，读到「%s」'
                            % (OLD_VERSION, state['toast'][:60]))
        print('[S3] 提示内回滚：包=%s 提示=%r 小点=%s' % (
            (state['pack'] or {}).get('version'), state['toast'][:40], state['dotOn']))
    ctx.close()
    return problems


if __name__ == '__main__':
    main()
