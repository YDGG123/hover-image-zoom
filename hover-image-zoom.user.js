// ==UserScript==
// @name         悬景 · HoverVista｜鼠标悬停图片自动放大预览
// @namespace    https://github.com/YDGG123
// @version      5.11.0
// @description  网页图片鼠标悬停自动放大工具：智能自适应、高清图后台升级、滚轮边界控制、配置备份与恢复
// @author       益达哥哥
// @match        *://*/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_listValues
// @grant        GM_download
// @grant        GM_setClipboard
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @grant        GM_unregisterMenuCommand
// @connect      raw.githubusercontent.com
// @connect      cdn.jsdelivr.net
// @connect      fastly.jsdelivr.net
// @connect      *
// @run-at       document-end
// @license      GPL-3.0
// @homepageURL  https://github.com/YDGG123/hover-image-zoom
// @supportURL   https://github.com/YDGG123/hover-image-zoom/issues
// @updateURL    https://raw.githubusercontent.com/YDGG123/hover-image-zoom/main/hover-image-zoom.meta.js
// @downloadURL  https://raw.githubusercontent.com/YDGG123/hover-image-zoom/main/hover-image-zoom.user.js
// ==/UserScript==

/*
 * 悬景 · HoverVista — 鼠标悬停图片自动放大预览
 * Copyright (C) 2025-2026 益达哥哥
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

(function() {
    'use strict';

    // 幂等守卫：同一文档只初始化一次，避免脚本重复执行导致两个 dock、两套 hover 流互相抢锁。
    // 两次执行共享同一 DOM，用 documentElement 上的标记做守卫。
    if (document.documentElement.getAttribute('data-hv-inited') === '1') return;
    document.documentElement.setAttribute('data-hv-inited', '1');

// ★ 版本号动态取自脚本管理器（@version），避免每次升号后忘记同步这里的常量；
//   GM_info 不可用时回退到当前发布版本字符串。
const SCRIPT_VERSION = (function () {
    try {
        if (typeof GM_info !== 'undefined' && GM_info.script && GM_info.script.version) return GM_info.script.version;
    } catch (e) { }
    return '5.11.0';
})();
// 调试模式（URL 带 ?hvdebug=1）：把智能升级器的诊断信息显示在信息浮层里，便于端到端排查
const HV_DEBUG = (function () { try { return /[?&]hvdebug=1/.test(location.search); } catch (e) { return false; } })();

    // ===== Shadow DOM 穿透（open root 才可达；closed 由浏览器封死，外部脚本无解） =====
    // shadow 内派发的鼠标事件出了边界会被重定向到宿主：document 上的监听照样触发，
    // 但 e.target 变成 host。composedPath() 穿过边界给出真实路径，第一个即最内层目标。
    function deepTarget(e) {
        try {
            if (e && typeof e.composedPath === 'function') {
                const path = e.composedPath();
                if (path && path.length && path[0] && path[0].nodeType) return path[0];
            }
        } catch (err) { }
        return e ? e.target : null;
    }

    // document.elementFromPoint 落在 shadow 里只返回宿主，要逐层进 shadowRoot 才拿到最内层元素。
    function deepElementFromPoint(x, y) {
        let el = null;
        try { el = document.elementFromPoint(x, y); } catch (e) { return null; }
        let hops = 0;
        while (el && el.shadowRoot && hops < 8) {
            let inner = null;
            try { inner = el.shadowRoot.elementFromPoint(x, y); } catch (e) { inner = null; }
            if (!inner || inner === el) break;
            el = inner;
            hops++;
        }
        return el;
    }

    // elementsFromPoint 同理：每层只给到宿主，逐层下潜并把各层栈按「由内到外」拼起来。
    function deepElementsFromPoint(x, y) {
        const out = [];
        let scope = document;
        let hops = 0;
        while (scope && hops < 8) {
            let stack = [];
            try { stack = scope.elementsFromPoint(x, y) || []; } catch (e) { break; }
            if (!stack.length) break;
            for (const el of stack) { if (el && out.indexOf(el) < 0) out.push(el); }
            const top = stack[0];
            if (!top || !top.shadowRoot) break;
            scope = top.shadowRoot;
            hops++;
        }
        return out;
    }

    // 存储读写封装
    const storage = {
        get(key, defaultValue) {
            return GM_getValue(key, defaultValue);
        },
        set(key, value) {
            return GM_setValue(key, value);
        }
    };

    const storageGet = (key, defaultValue) => storage.get(key, defaultValue);
    const storageSet = (key, value) => storage.set(key, value);

    // 全局偏好（跨网站共享）：界面语言、历史视图这类「不随站点变化」的选择。
    // 与面板里按域名保存的配置分开存，改一次到处生效。
    const GLOBAL_PREFS_KEY = 'image_zoom_global_prefs';
    let globalPrefs = (function () {
        try {
            const raw = storageGet(GLOBAL_PREFS_KEY, null);
            if (raw && typeof raw === 'object' && !Array.isArray(raw)) return Object.assign({}, raw);
        } catch (e) { }
        return {};
    })();
    function saveGlobalPrefs() {
        try { storageSet(GLOBAL_PREFS_KEY, Object.assign({}, globalPrefs)); } catch (e) { }
    }

    // 悬浮球显隐（全局偏好，跨网站共享）：不爱看悬浮球的用户一次关掉，处处清净；
    // 关掉后的入口统一收进脚本管理器菜单（隐藏/显示悬浮球、打开配置面板）。
    function isDockHidden() {
        return globalPrefs.hideDock === true;
    }

    // 历史记录（最近悬停看过的图片；只存本机 GM 存储，不上传）
    const HISTORY_KEY = 'hvHistoryV1';
    const HISTORY_MAX = 60;
    function getHistory() {
        try {
            const v = storageGet(HISTORY_KEY, []);
            return Array.isArray(v) ? v : [];
        } catch (e) { return []; }
    }
    function pushHistory(entry) {
        try {
            if (!entry || !entry.u || /^(blob|data):/i.test(entry.u)) return;
            let list = getHistory();
            list = list.filter(function (x) { return x && x.u !== entry.u; }); // 同图去重：重新悬停=置顶刷新
            if (!entry.id) entry.id = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            entry.ts = Date.now();
            list.unshift(entry);
            if (list.length > HISTORY_MAX) list.length = HISTORY_MAX;
            storageSet(HISTORY_KEY, list);
        } catch (e) { }
    }
    function updateHistoryEntry(id, data) {
        try {
            const list = getHistory();
            const it = list.find(function (x) { return x && x.id === id; });
            if (!it) return;
            Object.assign(it, data, { ts: Date.now() });
            const rest = list.filter(function (x) { return x !== it; });
            rest.unshift(it);
            storageSet(HISTORY_KEY, rest.slice(0, HISTORY_MAX));
        } catch (e) { }
    }
    function removeHistoryItem(id) {
        try { storageSet(HISTORY_KEY, getHistory().filter(function (x) { return x && x.id !== id; })); } catch (e) { }
    }
    function clearHistory() { try { storageSet(HISTORY_KEY, []); } catch (e) { } }
    // 预览激活时调用：首次记一条；同实例 HD 升级换图后更新同条（不产生重复）
    // 图集翻页 = 新实例（startPending→show→createInstance），每张各记一条
    function recordHistory(inst) {
        try {
            if (!inst || !inst.imgEl) return;
            const u = inst.infoSrc || inst.imgEl.currentSrc || inst.imgEl.src || '';
            if (!u || /^(blob|data):/i.test(u)) return;
            const s = inst.sourceImg;
            const thumb = s ? (s.currentSrc || s.src || '') : '';
            const data = {
                u: u,
                thumb: thumb,
                host: (parseImageInfo(u) || {}).host || '',
                w: inst.imgEl.naturalWidth || 0,
                h: inst.imgEl.naturalHeight || 0
            };
            if (inst.__histId) updateHistoryEntry(inst.__histId, data);
            else {
                inst.__histId = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
                pushHistory(Object.assign({ id: inst.__histId }, data));
            }
        } catch (e) { }
    }

    function getDomain() {
        try { return new URL(window.location.href).hostname; }
        catch (e) { return window.location.hostname || 'unknown'; }
    }

    function debounce(fn, wait) {
        let t;
        return function(...a) { clearTimeout(t); t = setTimeout(() => fn.apply(this, a), wait); };
    }

    // 仅前沿节流（无尾随重放：每次执行携带自己那一刻的真实事件，无过期数据）
    function throttleLeading(fn, wait) {
        let lastExec = 0;
        return function(...a) {
            const now = Date.now();
            if (now - lastExec >= wait) { lastExec = now; fn.apply(this, a); }
        };
    }

    function escapeHtml(s) {
        return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    }

    // ===== 界面语言 =====
    // auto 跟随浏览器语言；只替换「显示文案」，不参与任何功能逻辑。
    function getLang() {
        if (globalPrefs.lang === 'zh') return 'zh';
        if (globalPrefs.lang === 'en') return 'en';
        try { return /^zh\b/i.test(navigator.language || '') ? 'zh' : 'en'; } catch (e) { return 'zh'; }
    }
    function isEnUI() { return getLang() === 'en'; }

    // 文案字典：键是「渲染后的完整文本」，值是英文。未收录的文案保持中文原样（可随时增补）。
    const I18N_EN = {
        // —— 品牌与框架 ——
        '悬景': '',                       // 品牌区「悬景 + HoverVista」在英文下只保留 HoverVista
        '改动已自动保存': 'Saved automatically',
        '今天也在帮你盯图～': 'Watching the page with you~',
        '悬景设置': 'HoverVista settings',
        '大图大小我来把关': 'I keep an eye on the preview size',
        '想让它什么时候冒出来？': 'When should it pop up?',
        '固定模式的尺子在这': 'The fixed-scale ruler lives here',
        '键盘我都记着': 'I remember every shortcut',
        '先看我的规则再兜底': 'My rules first, built-ins last',
        '这个站我熟': 'I know this site',
        '我都记在小本本上': 'All noted in my little book',
        '预览画质': 'Preview quality',
        '自动裁掉图片四周的纯黑边': 'Auto-crop solid black borders',
        '只认「整行整列都是纯黑」的边；暗色照片、夜景不会被裁。': 'Only trims edges that are solid black row-by-row and column-by-column; dark photos and night shots are kept.',
        '导入本地规则包': 'Import a local rule pack',
        '只读本地 JSON；不联网、不订阅、不自动更新；请遵守站点条款': 'Reads a local JSON only — no network, no subscription, no auto-update. Follow the site’s terms.',
        '如：.$1　（$1 $2 代表匹配到的内容）': 'e.g. .$1 ( $1 / $2 are captured groups )',
        '图片始终保持原始比例。': 'Aspect ratio is always preserved.',
        '与最大宽度一起限制大图的尺寸。': 'Works with max width to cap the preview size.',
        '越小越灵敏，越大越不容易误触发。': 'Smaller = snappier, larger = fewer accidental triggers.',
        '按原图文件尺寸判断；头像、表情、图标一般小于 100px。': 'Judged by the original file size; avatars, emoji and icons are usually under 100px.',
        '内容超出屏幕时，滚轮每次移动的距离。': 'How far the wheel pans when the image is larger than the screen.',
        '再小也不会小于这个倍数。': 'Never scales below this multiplier.',
        '显示尺寸小于这个值的，按小图处理。': 'Images displayed smaller than this are treated as small images.',
        '小图放大后的宽度基准。': 'Width basis for enlarged small images.',
        '小图放大后的高度基准。': 'Height basis for enlarged small images.',
        '关闭 (ESC)': 'Close (ESC)',
        '关闭（Esc）': 'Close (Esc)',
        '关闭': 'Close',
        '完成': 'Done',
        '已保存 ✓': 'Saved ✓',
        '再点一次确认': 'Click again to confirm',
        '撤销': 'Undo',
        '历史记录已清空': 'History cleared',
        '已恢复历史记录': 'History restored',
        '取消': 'Cancel',
        '备注': 'Note',
        '选填': 'Optional',
        '打开配置面板': 'Open settings panel',
        '点击：切换图片放大': 'Click: toggle image zoom',
        // —— 导航 ——
        '概览': 'Overview',
        '总览与诊断': 'Overview',
        '外观': 'Appearance',
        '显示与样式': 'Display',
        '行为': 'Behavior',
        '触发与交互': 'Triggering',
        '固定模式参数': 'Fixed scale',
        '键位': 'Keys',
        '规则与数据': 'Rules & data',
        '图片规则': 'Image rules',
        '站点适配': 'Site fit',
        '历史记录': 'History',
        // —— 总览区 ——
        '当前网站': 'This site',
        '当前网站状态': 'Site status',
        '仅主页': 'Homepage only',
        '启用图片放大': 'Enable image zoom',
        '关闭后本网站的悬停放大与视频预览全部停用（其它网站不受影响）。等效于点击页面上的控制球。': 'Turns off hover zoom and video preview on this site (other sites unaffected). Same as clicking the floating ball.',
        '当前主页已启用图片放大': 'Image zoom is enabled on the homepage',
        '当前主页已禁用图片放大': 'Image zoom is disabled on the homepage',
        '禁用主页图片放大功能': 'Disable zoom on the homepage',
        '启用主页图片放大功能': 'Enable zoom on the homepage',
        '站首页通常图片密集、容易误触发；开启后只关首页，内容子页面照常生效。': 'Homepages are image-dense and easy to trigger by accident. This only disables the homepage; inner pages keep working.',
        '规则与数据概况': 'Rules & data overview',
        '我的规则': 'My rules',
        '云端规则包': 'Cloud rule pack',
        '云端规则包与本站命中情况见「图片规则」': 'See “Image rules” for the cloud pack and this site’s matches',
        '签名校验状态与更新入口在「图片规则」': 'Signature status and the update entry live under “Image rules”',
        '管理': 'Manage',
        '更新': 'Update',
        '界面语言': 'Interface language',
        '只影响显示文案': 'Display text only',
        '跟随浏览器': 'Auto',
        '属全局设置，所有网站共用。': 'A global setting shared by all sites.',
        '遇到问题？': 'Troubleshooting',
        '点一下直达对应设置': 'One click to the right setting',
        '图悬停没反应': 'No response on hover',
        '页面遮罩挡住了鼠标 →': 'An overlay blocks the cursor →',
        '大图太小 / 太大': 'Preview too small / too big',
        '换放大模式或调最大宽高 →': 'Change the zoom mode or max width/height →',
        '图片不够清晰': 'Image not sharp enough',
        '本站有没有更大的图？→ 在': 'Is there a larger version? → open',
        '里「点图选图」试试': 'and try “Pick from page”',
        // —— 显示与样式 ——
        '决定大图「多大、出现在哪、长什么样」。': 'Controls how big the preview is, where it appears and how it looks.',
        '放大模式': 'Zoom mode',
        '方块宽度 = 大图宽度': 'Block width = preview width',
        '推荐': 'Recommended',
        '智能自适应': 'Adaptive',
        '尺寸按每张图自动算，尽量用满屏幕': 'Size is computed per image to fill the screen',
        '每张图不一样': 'Varies per image',
        '固定倍数': 'Fixed scale',
        '始终按你设的倍率，超出屏幕也不缩': 'Always uses your fixed scale — even past the screen edge',
        '固定倍数按你设的倍率出图，可能超出屏幕；这些档位只在「智能自适应」下生效。': 'Fixed scale uses your multiplier and may overflow the screen; these presets apply to Adaptive only.',
        '固定倍数已超出屏幕，滚轮缩小可看全图': 'Fixed scale overflows the screen — scroll down to see the whole image',
        '固定倍数已超出屏幕：滚轮上下移动，Shift + 滚轮左右移动': 'Fixed scale overflows the screen — wheel to pan vertically, Shift + wheel horizontally',
        '图片超出屏幕，Shift + 滚轮左右移动': 'Image overflows the screen — Shift + wheel to pan horizontally',
        '滚动滚轮缩放图片': 'Scroll to zoom the preview',
        '图片超出屏幕，滚动滚轮查看其余部分': 'Image is larger than the screen — scroll to see the rest',
        '每张图都一样': 'Same for every image',
        '大图能有多大': 'How big it can get',
        '方块大小就是大图大小': 'Block size = preview size',
        '高级：分别设置宽高': 'Advanced: set width and height separately',
        '大图出现在哪': 'Where it appears',
        '看动画对比': 'Compare with animations',
        '屏幕居中': 'Screen center',
        '位置稳定，每次都一样': 'Stable position, always the same',
        '原图周围': 'Around the image',
        '不挡住你正在看的那张图': 'Won’t cover the image you are viewing',
        '出现方式': 'Entrance animation',
        '从原图弹出': 'Unfold from image',
        '整块从原图位置长出来，滑到预览位置': 'The whole block grows out of the image and slides into place',
        '从原图绽开': 'Bloom from image',
        '在原图位置用光圈向外扩散': 'A ring expands outward from the image position',
        '直接淡入': 'Fade in',
        '最快，没有任何位移': 'Fastest, no movement',
        '系统开启「减少动态效果」时会自动降级为直接淡入。': 'Falls back to fade-in when the system requests reduced motion.',
        '显示图片信息栏': 'Show image info bar',
        '在大图下方显示尺寸、格式、来源和图说。': 'Show size, format, source and caption below the preview.',
        '小': 'S',
        '中': 'M',
        '大': 'L',
        '跟随视口': 'Fit viewport',
        // —— 触发与交互 ——
        '什么时候弹出、怎么操作它，以及和页面点击放大的相处方式。': 'When the preview appears, how to control it, and how it coexists with click-to-zoom.',
        '触发时机': 'Trigger',
        '停留多久才弹出': 'Hover delay',
        '立刻弹出': 'Instant',
        '原图太小的不放大': 'Skip small originals',
        '多大的图算小图': 'Small-image threshold',
        '小图预览宽度': 'Small-image width',
        '小图预览高度': 'Small-image height',
        '最小不小于': 'Never smaller than',
        '匹配选项（一般不用改）': 'Flags (usually unchanged)',
        '让页面上的图片都能悬停放大': 'Zoom any image on hover',
        '滚轮放大缩放': 'Zoom with the wheel',
        '滚轮放大缩小': 'Zoom with the wheel',
        '只在预览显示时生效。': 'Only while the preview is shown.',
        '滚轮平移距离': 'Wheel scroll distance',
        '滚轮与视频': 'Wheel & video',
        '避免与点击放大功能冲突': 'Avoid sites that zoom on click',
        '避开「点一下才放大」的网站': 'Avoid sites that zoom on click',
        '窗口失焦时收起放大图': 'Hide the preview when the window loses focus',
        '切到别的应用时自动收起': 'Auto-hide when you switch apps',
        '关掉后，切换应用时预览会保留。': 'When off, the preview stays when you switch apps.',
        '悬停视频时预览播放': 'Preview videos on hover',
        '悬停视频卡片时静音浮出播放，按 Esc 关闭。': 'Hover a video card to play it muted; press Esc to close.',
        '图集邻图预加载': 'Preload gallery neighbours',
        '翻页前先预热前后张，翻起来更顺；省流量模式与 2G 网络会自动跳过。': 'Warms up the next and previous images before you page, so flipping feels instant. Skipped on data-saver mode and 2G networks.',
        'B站全屏音量修正': 'Bilibili fullscreen volume fix',
        'B站全屏时如果滚轮调不了音量，开启这项即可。': 'Enable this if the wheel cannot change volume in Bilibili fullscreen.',
        // —— 固定模式参数 / 数值参数 ——
        '这些设置只在「固定倍数」模式下生效': 'These settings only apply in fixed-scale mode',
        '模式，下面 5 项不生效。': 'mode, so the 5 settings below are inactive.',
        '放大倍数': 'Zoom factor',
        '按图片在当前页面显示的大小计算倍率。': 'The factor applies to the image size currently shown on the page.',
        '倍率按图片在当前页面的显示大小算；同一张图在缩略图页和大图页，放大结果会不一样。': 'The factor uses the image size currently shown on the page, so the same image can look different on a thumbnail page and a full-size page.',
        '大图最大宽度': 'Max width',
        '大图最大高度': 'Max height',
        // —— 键位 ——
        '动作快捷键': 'Action shortcuts',
        '键位对所有网站通用': 'Keys apply to all sites',
        '点右侧键帽再按新键即可改绑；按到已占用的键时，原动作自动让出': 'Click a key cap and press a new key. If the key is taken, the previous action yields automatically.',
        '↩ 恢复默认键位': '↩ Reset keys',
        '关闭预览': 'Close preview',
        '放大': 'Zoom in',
        '缩小': 'Zoom out',
        '重置缩放': 'Reset zoom',
        '保存高清图': 'Save full-res',
        '复制图片地址': 'Copy image URL',
        '复制图片': 'Copy image',
        '旋转 90°': 'Rotate 90°',
        '水平翻转': 'Flip horizontally',
        '上一张': 'Previous',
        '下一张': 'Next',
        '全屏': 'Fullscreen',
        '打包下载图集': 'Download gallery as ZIP',
        '收起当前放大图': 'Collapse the current preview',
        '按步进放大约 8%': 'Zooms in about 8% per press',
        '按步进缩小约 7.4%': 'Zooms out about 7.4% per press',
        '回到进入预览时的大小': 'Back to the size when the preview opened',
        // —— 触发方式（按一下键才触发）——
        '触发方式': 'Trigger',
        '悬停触发': 'Hover',
        '按键触发': 'Key press',
        '按一下键才触发放大 / 视频预览': 'Trigger zoom / video preview only after pressing a key',
        '开启后默认不触发。按一下触发键给一次「可放大」信号：移到图片上即弹出，移开鼠标收回；许可用完，下次再看要再按一下。': 'Nothing triggers by default. Press the trigger key once to allow one zoom: hover an image and it opens, move the pointer away and it closes. The allowance is used up, so press again next time.',
        '触发键': 'Trigger key',
        '点键帽后按新键即可改绑（支持 Ctrl / Shift / Alt / ⌘ 等修饰键）': 'Click the key cap and press a new key (modifier keys such as Ctrl / Shift / Alt / ⌘ are supported)',
        '按键触发预览 已开启': 'Key-press trigger: on',
        '按键触发预览 已关闭': 'Key-press trigger: off',
        '按下按键…': 'Press a key…',
        // —— 总开关快捷键 ——
        '总开关快捷键': 'Master switch shortcut',
        '一键启用 / 停用本站': 'Enable / disable this site with one key',
        '快捷键': 'Shortcut',
        '按一下切换本站开关（默认 g，可改绑；输入框内无效）': 'Press to toggle this site (default g, rebindable; ignored while typing)',
        '15 项': '15 items',
        '16 项': '16 items',
        // —— 键位区里并列的「全局快捷键」两项 ——
        '按一下启用 / 停用本站悬停放大': 'Press to enable / disable hover preview on this site',
        '触发键（按一下才触发）': 'Trigger key (press-to-trigger)',
        '开启「触发方式」后，按一下给一次可放大的许可': 'Once “Trigger” is on, each press grants one zoom allowance',
        '已启用本网站图片放大': 'Hover preview enabled for this site',
        '已停用本网站图片放大': 'Hover preview disabled for this site',
        '优先保存高清原图': 'Prefer saving the full-resolution original',
        '复制真实来源地址': 'Copy the real source URL',
        '复制图片本体（跨域可能失败）': 'Copy image data (may fail cross-origin)',
        '顺时针；转四次回原状': 'Clockwise; four presses restore the original',
        '再按一次还原': 'Press again to restore',
        '图集内往前翻': 'Previous in gallery',
        '图集内往后翻': 'Next in gallery',
        '再按一次退出': 'Press again to exit',
        '图集模式下按 Z，把整组图打成 ZIP 下载': 'In gallery mode press Z to download the whole set as a ZIP',
        // —— 图片规则 ——
        '从上到下依次生效：① 我的规则 → ② 云端规则包 → ③ 内置兜底。': 'Applied top-down: ① My rules → ② Cloud pack → ③ Built-in.',
        '① 我的规则（优先）→ ② 云端规则包 → ③ 内置兜底': '① My rules (priority) → ② Cloud pack → ③ Built-in',
        '优先': 'Priority',
        '这里加的规则会盖过云端和内置规则。': 'Rules added here override the cloud pack and built-ins.',
        '生效范围': 'Scope',
        '只在当前网站': 'This site only',
        '所有网站': 'All sites',
        '还没有。用上面的「帮我找大图」就能加一条，不用懂任何技术。': 'Nothing yet. Use “Find a larger image” above to add one — no technical knowledge needed.',
        '高级：手写匹配规则 / 导出': 'Advanced: hand-written rules / export',
        '规则名称': 'Rule name',
        '处理时机': 'Phase',
        '清理图片地址': 'Clean up image URL',
        '换图规则': 'Image-swap rules',
        '匹配规则': 'Match pattern',
        '替换成': 'Replace with',
        '保存规则': 'Save rule',
        '＋ 为当前网站添加规则': '＋ Add a rule for this site',
        '分析这个地址': 'Analyze this URL',
        '帮我找大图': 'Find a larger image',
        '点图选图': 'Pick from page',
        '拾取选择器': 'Pick selector',
        '卡片选择器': 'Card selector',
        '图片容器选择器（背景图元素的 CSS 选择器）': 'Image container selector (CSS selector of the background element)',
        '域名（逗号分隔，留空为当前网站）': 'Domains (comma-separated; empty = current site)',
        '图片看不清？点「点图选图」后，直接在网页上点那张图就行。': 'Image blurry? Click “Pick from page”, then click the image on the page.',
        '不会写选择器？点「拾取选择器」后直接在页面上点一下图片即可自动填写。': 'No selector? Click “Pick selector”, then click the image on the page.',
        '导出为可提交的规则包片段': 'Export as a submittable snippet',
        '提交给官方（自动填好内容）': 'Submit to the project (form pre-filled)',
        '高级：站点规则自定义': 'Advanced: custom site rules',
        '规则明细': 'Rule details',
        '规则包只提供「正则 → 替换」的数据，不执行任何代码。': 'The rule pack only supplies regex → replacement data; no code is executed.',
        '本地缓存优先；本站没取到规则或超过一天未校验时才后台重探。': 'Local cache first; rechecked only when this site has no rules or they are over a day old.',
        '自动更新': 'Auto-update',
        '固定当前版本': 'Pin current version',
        '停在当前版本，不再自动升级；点「立即更新」即解除。': 'Stay on this version and skip auto-upgrades; “Update now” releases the pin.',
        '已固定': 'Pinned',
        '↻ 立即更新': '↻ Update now',
        '↩ 回滚上一版': '↩ Revert to previous',
        '我的规则（优先）': 'My rules (priority)',
        '按站点下发，不能直接改；某个站不合适，就用上面的「我的规则」盖住它。': 'Shipped per site and not editable here. If a site misbehaves, override it with “My rules” above.',
        '内置兜底规则': 'Built-in fallback rules',
        '脚本自带的通用规则，始终生效。': 'Generic rules bundled with the script — always active.',
        '暂无自定义规则。': 'No custom rules yet.',
        // —— 站点适配 ——
        '页面用遮罩挡住鼠标、或图片是背景图时，在这里把真正的图片容器告诉脚本。': 'When an overlay blocks the cursor or images are CSS backgrounds, tell the script the real image container here.',
        '为当前网站添加悬停放大规则，解决遮罩层挡住鼠标、背景图无法放大等问题。保存后刷新页面生效。': 'Add a hover-zoom rule for this site — fixes overlays blocking the cursor and non-zoomable background images. Refresh the page to apply.',
        '加一条容器规则': 'Add a container rule',
        '自动识别这类站点，避免重复触发。': 'Detects these sites automatically to avoid repeated triggers.',
        '这个网站没放大？报告问题': 'Site not zooming? Report it',
        '打开预填诊断信息的 GitHub Issue': 'Open a GitHub issue prefilled with diagnostics',
        '复制这条规则的 JSON': 'Copy this rule as JSON',
        '规则已复制，可粘贴到 Issue 或规则库': 'Rule copied — paste it into an issue or the rule library',
        '复制失败，请手动复制': 'Copy failed, please copy manually',
        '已打开反馈页': 'Feedback page opened',
        '已保存截图并打开反馈页': 'Screenshot saved and feedback page opened',
        '未能自动打开反馈页，诊断信息已复制，请手动新建 Issue': 'Could not open the feedback page; diagnostics copied — please create the issue manually',
        // —— 悬停未触发原因（诊断信息用）——
        '本站放大已关闭': 'Zoom is off for this site',
        '当前主页被排除': 'Homepage is excluded',
        '网站自己的图片查看器已打开，脚本主动让位': 'The site’s own image viewer is open; HoverVista stepped aside',
        '命中视频预览，图片预览让位': 'Video preview matched; image preview stepped aside',
        '其他 frame 有活动预览，本 frame 让位': 'Another frame has an active preview',
        '图片被页面遮罩挡住，可在「站点适配」里加规则': 'Image is covered by a page overlay; add a rule in Site fit',
        '图片是细长条幅，已跳过': 'Image is a thin strip and was skipped',
        '「按一下才触发」未按触发键': 'Press-to-trigger is on; trigger key not pressed',
        '图片未通过可放大校验（尺寸/加载/站点规则）': 'Image failed the zoom eligibility check (size/loading/site rule)',
        '光标下的图片尺寸/可见性不满足条件': 'Image under cursor does not meet size/visibility conditions',
        '光标下没有找到可预览图片（可能被遮罩挡住或图片未加载）': 'No previewable image under cursor (overlay or not loaded)',
        // —— 历史记录 ——
        '最近悬停看过的图片，最多 60 条，只保存在本机。': 'Recently previewed images — up to 60, stored locally only.',
        '最近看过': 'Recently viewed',
        '可回看 / 打开原图 / 复制地址；只保存在本机': 'Revisit / open original / copy URL — stored locally only',
        '点击收起': 'Click to collapse',
        '点开查看': 'Click to expand',
        '列表': 'List',
        '画廊': 'Gallery',
        '清空历史': 'Clear history',
        '打开': 'Open',
        '复制': 'Copy',
        '删除这条': 'Delete this entry',
        '还没有。悬停放大过的图片会自动记在这里（只保存在本机，最多 60 条）。': 'Nothing yet. Images you preview will be recorded here automatically (locally only, up to 60).',
        '仅本地保存': 'Stored locally only',
        // —— 底部 ——
        '使用说明': 'Guide',
        '更新说明': 'Changelog',
        '反馈问题': 'Report a problem',
        '复制诊断信息': 'Copy diagnostics',
        '导出': 'Export',
        '导入': 'Import',
        '恢复本站默认': 'Reset this site',
        '把全部站点配置与自定义规则导出为 JSON 文件': 'Export all site settings and custom rules as JSON',
        '从之前导出的 JSON 文件恢复配置': 'Restore settings from a previously exported JSON file',
        '只重置当前网站的设置，其它网站不受影响': 'Only resets this site; other sites are unaffected',
        '面板中除标注「所有网站」的项外，全部只作用于当前网站': 'Everything here applies to this site only, except items marked “All sites”',
        // —— 表单属性 ——
        'i 或 g，留空即可': 'i or g; leave empty if unsure',
        '例：本站缩略图后缀': 'e.g. this site’s thumbnail suffix',
        '如：.$1 （$1 $2 代表匹配到的内容）': 'e.g. .$1 ($1 and $2 are captured groups)',
        '如：.image-container-top 或 .dt-carousel-img': 'e.g. .image-container-top or .dt-carousel-img',
        '如：.qtd-theme-card': 'e.g. .qtd-theme-card',
        '如：_d+xd+.(jpg|png)': 'e.g. _d+xd+.(jpg|png)',
        '（可选）粘贴图片地址…': '(optional) paste an image URL…',
        '搜索规则 / 域名…': 'Search rules / domains…',
        // —— 首次介绍面板 / 使用说明 / 更新说明 ——
        'HoverVista · 设置只保存在本机': 'HoverVista · settings are stored locally only',
        '欢迎使用': 'Welcome',
        '欢迎使用悬景': 'Welcome to HoverVista',
        '知道了': 'Got it',
        '开始看图': 'Start viewing',
        '· 鼠标停一下就放大': '· Hover to zoom',
        '装好就能用：把鼠标停在网页图片上，稍停一下，大图自动弹出；移开鼠标就收起。不用点击，也不会离开当前页面。': 'Ready to use: rest the cursor on an image and the preview pops up; move away and it collapses. No clicking, no leaving the page.',
        '想换放大后的观感与位置：去「显示与样式」调放大模式与显示位置。': 'To change how the preview looks or sits: open “Display” and adjust zoom mode and placement.',
        '站首页不想启用：在「总览」开「主页不启用」，内容页不受影响。': 'Do not want it on homepages? Turn on “Homepage only” exclusion in “Overview”; inner pages keep working.',
        '① 先试一下': '① Try it',
        '停在图片上 → 弹出大图；移开 → 收起。滚轮放大缩小，按 Esc 关闭。': 'Rest on an image → the preview appears; move away → it collapses. Scroll to zoom, press Esc to close.',
        '② 右下角的小圆球': '② The small ball at the bottom-right',
        '放大镜按钮开关本站放大；旁边的小齿轮打开设置面板。': 'The magnifier toggles zoom on this site; the gear beside it opens settings.',
        '③ 没反应？先看这两点': '③ No response? Two things to check',
        '放大镜按钮是不是关着；图标、按钮这类小图会自动跳过，属正常。只有某个网站不行，再打开「站点适配」，点一下那张图，按提示加条规则。': 'Is the magnifier turned off? Icons and buttons are skipped by design. If only one site fails, open “Site fit”, click that image and add a rule as prompted.',
        '更多用法和快捷键，在面板的「使用说明」里。': 'More usage tips and shortcuts are under “Guide” in the panel.',
        '本次更新：': 'What’s new:',
        '全新配置面板': 'All-new settings panel',
        '视频悬停预览': 'Video hover preview',
        '三层换图规则': 'Three-tier image rules',
        '图集翻页与打包': 'Gallery paging & ZIP export',
        '历史记录 / 键位自定义': 'History & custom keymap',
        '配置备份与恢复': 'Config backup & restore',
        '规则与安全': 'Rules & security',
        '修复与优化': 'Fixes & polish',
        '网页版规则中心': 'Web rule center',
        '规则包签名校验': 'Rule pack signature check',
        '新功能': 'New',
        '：左侧 8 分区导航，图示化选择（放大模式 / 尺寸 / 位置 / 动画一眼对比），改动自动保存。': ': 8-section navigation with visual choices (zoom mode / size / placement / animation). Changes are saved automatically.',
        '：悬停页面视频或 B站 / YouTube 卡片即静音浮出播放，': ': hover a video or a Bilibili / YouTube card to play it muted,',
        '（重采样按倍率分级）。': ' (resampling scales with magnification).',
        '：我的规则 → 云端规则包 → 内置兜底，命中即停；「点图选图」自动生成规则，遮罩层 / 背景图也能放大。': ': My rules → cloud pack → built-ins, first match wins. “Pick from page” generates rules automatically, so overlays and background images zoom too.',
        '：屏幕居中 / 原图周围不遮挡（「显示与样式」里切换）。': ': screen center / around the image without covering it (switch in “Display”).',
        '：最近看过的图可回看、打开原图、复制地址（只存本机）。': ': revisit recent images, open the original, or copy the URL (local only).',
        '：点键帽改绑，冲突自动让出；一键恢复默认。': ': click a key cap to rebind; conflicts yield automatically; one click restores defaults.',
        '：导出 / 导入 JSON，换设备或重装后一键还原。': ': export / import JSON to restore everything on a new device or after reinstalling.',
        '：云端规则带签名与逐站哈希校验，被篡改即拒用。': ': cloud rules are signed and hash-checked per site; tampered packs are rejected.',
        '：ydgg123.github.io/hover-image-zoom/rules.html 可在线浏览全部站点规则。': ': browse all site rules at ydgg123.github.io/hover-image-zoom/rules.html.',
        '；另含显示位置两模式与重采样分级。': '; also includes two placement modes and graded resampling.',
        '（默认上限跟随视口）。': ' (the default cap follows the viewport).',
        '；宽屏自适应放大': '; adaptive zoom on wide screens',
        '；深层嵌套（如表格化）': '; deeply nested layouts (e.g. tables)',
        '；404 / 死链不再出现空白框。': '; no more empty boxes for 404s or dead links.',
        '；升不了的站，用「图片规则 → 帮我找大图」点一下那张图试试。': '; for stubborn sites, try “Image rules → Find a larger image” and click the image.',
        '面板里的设置': 'the settings in the panel',
        // —— 介绍卡 / 帮助里的补漏项 ——
        '先看这里：本站是否生效、规则命中情况，以及最常见的几个问题该去哪里调。': 'Start here: whether it works on this site, which rules matched, and where to fix the most common issues.',
        's 保存高清图 · c 复制图片地址 · r 旋转 · R 水平翻转 · f 图片全屏 · 0 重置大小 · Esc 关闭。都能在设置的「键位」里改成顺手的键。': 's save full-res · c copy image URL · r rotate · R flip · f image fullscreen · 0 reset size · Esc close. Rebind any of them under “Keys”.',
        '打包 ZIP；放大图下方显示尺寸、格式、来源与图说。': 'pack a ZIP; size, format, source and caption appear below the preview.',
        '防盗链图片自动绕过；智能高清升级按需选档，省流量。': 'Hotlink-protected images are bypassed; HD upgrade picks a tier on demand to save bandwidth.',
        '——去「站点适配」点一下那张图，加条规则即可。': '— open “Site fit”, click that image and add a rule.',
        '：规则导出后自动填好 Issue 内容。': ': the export fills the issue form for you.',
        '随时开/关本站放大，也能打开设置面板；隐藏后可从脚本菜单恢复。': 'Toggle zoom for this site anytime, or open the settings panel; if hidden, restore it from the script menu.',
        '很多站的缩略图自带更大的原图，脚本会': 'Many sites ship a larger original behind the thumbnail — the script will',
        '关掉后，滚轮恢复为上下平移；按住 Shift 滚轮可左右平移。': 'When off, the wheel pans vertically; hold Shift and scroll to pan horizontally.',
        '——每个网站一套，互不干扰。': '— one set per site, fully independent.',
        '整组打包成 ZIP 下载 ·': 'download the whole set as a ZIP ·',
        '低分辨率图高倍放大不再出现': 'Low-resolution images no longer break down when zoomed',
        '，改一次到处都是这套键。': ' — change it once and it applies everywhere.',
        '动作快捷键（预览显示时）': 'Action shortcuts (while shown)',
        '「原图周围」模式下大图': 'In “around the image” mode the preview',
        '旋转 / 翻转后外壳框': 'The hull frame after rotate / flip',
        '，停留片刻即放大预览；': ', rest a moment and the preview appears;',
        '缩放（或上下平移），': 'zoom (or scroll),',
        '鼠标悬停任意图片，停留片刻即放大预览；滚轮缩放，关掉滚轮缩放后上下平移、按住 Shift 左右平移。': 'Hover any image — the preview appears after a moment; scroll to zoom. With wheel zoom off, scroll to pan vertically and hold Shift to pan horizontally.',
        '一键提交规则到官方': 'Submit a rule to the project',
        '不再被站点样式染色': 'No longer stained by site styles',
        '🔒 规则包已验签': '🔒 Rule pack verified',
        '· 图片悬停放大': '· Image hover zoom',
        '只对当前网站生效': 'Applies to this site only',
        '复制图片地址 ·': 'copy image URL ·',
        '旋转 90° ·': 'rotate 90° ·',
        '面板文字与选中态': 'Panel text and selected state',
        '🖱️ 基本用法': '🖱️ Basic usage',
        '保存高清图 ·': 'save full-res ·',
        '图悬停没反应？': 'No response on hover?',
        '图集不再漏识别': 'Galleries no longer missed',
        '常见原因是页面': 'The usual cause is a page',
        '显示位置两模式': 'Two placement modes',
        '遮罩挡住了鼠标': 'overlay blocking the cursor',
        '切到固定倍数': 'Switch to fixed scale',
        '复制图片本体': 'Copy image data',
        '悬停任意图片': 'Hover any image',
        '水平翻转 ·': 'flip horizontally ·',
        '页面右下角的': 'the bottom-right',
        '：同一组图片': ': the same group of images',
        '找更大的图': 'Find a larger image',
        '不遮挡原图': 'Without covering the image',
        '去管理规则': 'Manage rules',
        '快退快进。': 'Jump forward / back.',
        '查看细节。': 'to see more detail.',
        '看得更清楚': 'See more detail',
        '键位自定义': 'Custom keymap',
        '，或图片是': ', or the image is',
        '不再偏小': 'No longer too small',
        '图片全屏 ·': 'image fullscreen ·',
        '正在取原图…': 'fetching original…',
        '图集里：': 'In a gallery:',
        '基本玩法': 'Basics',
        '翻页 ·': 'page ·',
        '翻页，按': 'to page, press',
        '自动升级': 'HD upgrade',
        '跟随旋转': 'Rotates with the image',
        '不过滤': 'No filtering',
        '当前是': 'Currently',
        '控制球': 'Floating ball',
        '测试版': 'beta',
        '正式版': 'release',
        '背景图': 'Background image',
        '马赛克': 'Mosaic',
        '拖拽': 'Drag',
        '滚轮': 'Wheel',
        '鼠标': 'Mouse',
        '内置': 'Built-in',
        '配置面板': 'Settings',
        '版本更新说明': 'Release notes',
        '🎛️ 新增：': '🎛️ New: ',
        '▶️ 新增：': '▶️ New: ',
        '🖼️ 新增：': '🖼️ New: ',
        '🕘 新增：': '🕘 New: ',
        '💾 新增：': '💾 New: ',
        '🐛 修复：': '🐛 Fixed: ',
        ' —— 8 个分区、图示化选择（放大模式 / 尺寸 / 位置 / 动画一眼对比），改动自动保存。': ' — 8 sections with visual choices (zoom mode / size / placement / animation). Changes save automatically.',
        ' —— 悬停 B站 / YouTube 卡片或页面视频即静音浮出播放，': ' — hover a video or a Bilibili / YouTube card to play it muted,',
        ' 快退快进。': ' rewind / forward.',
        ' 翻页、按 ': ' to page, press ',
        ' 打包 ZIP；放大图下方还会显示尺寸、格式、来源与图说。': ' to pack a ZIP; size, format, source and caption appear below the preview.',
        ' —— 最近预览随时回看；13 个快捷键可视化改绑，可一键恢复默认。': ' — revisit recent previews; rebind all 13 shortcuts visually, or reset with one click.',
        ' —— 导出 / 导入 JSON，换设备一键还原全部站点设置。': ' — export / import JSON to restore every site setting on a new device.',
        '404 空框、占位图误触发、旋转后外框不跟转、面板被站点样式染色、滚轮误关预览等一批问题。另：本次新增 ': 'a batch of issues: empty 404 boxes, placeholder false-triggers, the hull not following rotation, panel styling leaking from sites, wheel closing the preview. Also added the ',
        ' 权限。': ' permission.',
        // —— 5.9.1 更新说明 / 更新弹窗 ——
        '🔍 新增：': '🔍 New: ',
        '🛡️ 新增：': '🛡️ New: ',
        '🇬🇧 新增：': '🇬🇧 New: ',
        '⚡ 改进：': '⚡ Improved: ',
        '背景图接入预览': 'Background-image previews',
        '更会找大图': 'Finds bigger images',
        '（尺寸 7 族 + srcset / data-* 原图）': ' (7 size families + srcset / data-* originals)',
        '规则包秒开': 'Instant rule packs',
        '英文界面': 'English interface',
        '历史画廊': 'History gallery',
        '；另含一批稳定性修复。': '; plus a batch of stability fixes.',
        '背景图也能放大': 'Background images zoom too',
        '：CSS 背景图预览一次继承全部能力——高清升级、滚轮缩放、键位、图片信息、历史记录、Esc 关闭。': ': background previews now inherit every feature — HD upgrade, wheel zoom, shortcuts, image info, history and Esc to close.',
        '：尺寸识别扩到 7 族（?w= / _Nw. / _NxN. / 七牛 / OSS 等），并接入网页自己声明的原图（srcset、picture、13 个 data-* 属性）。': ': size detection now covers 7 families (?w= / _Nw. / _NxN. / Qiniu / OSS etc.) and picks up page-declared originals (srcset, picture, 13 data-* attributes).',
        '不换成更小的图': 'Never downscale',
        '：反负升级闸门——候选比当前图小一律不采，宁可没有候选也不让预览变模糊。': ': anti-downgrade gate — smaller candidates are always rejected; no candidate beats a blurry preview.',
        '规则包更快更省': 'Faster, lighter rule packs',
        '：条件请求（服务端说没变就免下载）+ 国内镜像回退。': ': conditional requests (no download when unchanged) + China mirror fallback.',
        '：面板语言切换（跟随浏览器 / 中文 / English），中英随时来回切。': ': panel language switch (follow browser / 中文 / English), switchable anytime.',
        '历史记录画廊': 'History gallery',
        '：历史区可在「列表 / 缩略图墙」间切换，一眼找回看过的图。': ': switch the history area between list and thumbnail wall to find images at a glance.',
        '：翻页前静默预热相邻高清图（省流量 / 2G 自动跳过，可关闭）。': ': silently pre-warms neighbouring HD images before paging (skipped on data-saver / 2G; can be turned off).',
        '镜像回退，信任链不变': 'Mirror fallback, trust chain intact',
        '：镜像只换「字节从哪来」，签名与逐域哈希校验照旧执行。': ': mirrors only change where the bytes come from; signature and per-domain hash checks still run.',
        '规则包缓存修复': 'Rule pack cache fixes',
        '：修掉「每次开页都联网重探」与「多站共用缓存互相顶掉」。': ': fixed "re-probe on every page load" and "sites clobbering each other\'s cached pack".',
        '图片卡片覆盖层只能从边缘触发': 'Card overlays only triggered at the edge',
        '：卡片层被误判成菜单浮层已修，整张图都能正常悬停放大。': ': card overlays were misjudged as menus — fixed; the whole image triggers the preview again.',
        '淘宝 / 天猫图片不升级高清': 'Taobao / Tmall images not upgrading to HD',
        '：首页 460×460 → 1280×1280，搜索页 580×580 → 800×800。': ': home 460×460 → 1280×1280, search 580×580 → 800×800.',
        '超宽横幅误触发': 'Ultra-wide banner misfires',
        '：细长条幅（如 7680×120）不再弹预览。': ': elongated banners (e.g. 7680×120) no longer pop a preview.',
        '站点规则背景图延迟计时器空转已修；淘宝 / 天猫已失效的内置规则表退役。': ': fixed an idle delay timer on site-rule background images; retired the dead built-in rules for Taobao / Tmall.',
        '背景图也能放大了': 'Background images zoom too',
        ' —— CSS 背景大图与普通图能力一致：高清升级、滚轮缩放、旋转翻转、图片信息、历史记录、Esc 关闭。': ' — big CSS background images now work like normal images: HD upgrade, wheel zoom, rotate / flip, image info, history, Esc to close.',
        ' —— 尺寸识别扩到 7 族，并接入网页自声明的原图（srcset、data-original 等 13 个属性）。': ' — size detection covers 7 families and picks up page-declared originals (srcset, data-original and 13 attributes).',
        ' —— 反负升级闸门：候选比当前图小一律不采，预览不再从清晰退回模糊。': ' — anti-downgrade gate: smaller candidates are always rejected; the preview never degrades from sharp to blurry.',
        ' —— 条件请求 304 免下载 + 国内镜像回退；修掉每页重探与跨站规则覆盖失效。': ' — conditional requests (304 = no download) + China mirror fallback; fixed per-page re-probing and cross-site cache clobbering.',
        ' —— 面板语言切换（跟随浏览器 / 中文 / English），中英随时来回切。': ' — panel language switch (follow browser / 中文 / English), switchable anytime.',
        '图片卡片层只能从边缘触发、淘宝图不升级高清、超宽横幅误触发、背景图规则延迟计时器空转等一批问题。': 'card overlays only triggering at the edge, Taobao images not upgrading to HD, ultra-wide banner misfires, an idle delay timer on site-rule background images, and more.',
        // —— 5.9.2 更新说明 / 更新弹窗 ——
        '按一下键才触发': 'Press-to-trigger',
        '悬浮预览总开关快捷键': 'Hover preview master shortcut',
        '同一设置多处可改': 'One setting, several places',
        '「一次一放」收紧': 'stricter one-shot allowance',
        '英文提示修复': 'English hint fix',
        '；另含英文提示修复。': '; plus an English hint fix.',
        '⌨️ 新增：': '⌨️ New: ',
        '🎚️ 新增：': '🎚️ New: ',
        '「按一下键才触发」': '“Press-to-trigger”',
        '：开启后悬停不再自动放大 —— 按一下触发键（默认 h）给一次「可放大」许可，移到图片上才弹出；许可用完要再按一下。适合图片密集、容易误触发的页面，也可当作「手动确认」模式。': ': hover no longer auto-zooms. Press the trigger key (default h) once to allow a single zoom — move onto an image and it pops. Press again next time. Handy on image-dense pages, or as a “confirm first” mode.',
        '：默认 g，按一下启用 / 停用本站的悬停放大（等价于点面板总开关或右下角控制球）；可改绑，输入框内不触发。': ': default g. Press to enable / disable hover preview on this site (same as the panel master switch or the floating ball). Rebindable; ignored while typing.',
        '：总开关快捷键就放在「启用图片放大」卡片里；「触发与交互」区也有一份「触发方式」；两项快捷键同时并进「键位」区（共 15 项）—— 在哪一处改都一样。': ': the master-switch shortcut now sits inside the “Enable zoom” card; the “Trigger” block also appears under “Trigger & interaction”; both shortcuts are listed under “Keys” (15 items) — edit them wherever you like.',
        '：一次按键只放行一次显示 —— 预览弹出后移到别的图不再自动弹，图集里按 ←/→ 翻页不受这条限制，可以一路翻。': ': one key press allows exactly one preview. Once it shows, moving to another image no longer auto-pops, Gallery paging with ←/→ is exempt, so you can flip through the set freely.',
        '：英文界面下少数提示仍显示中文，已修。': ': a few toasts still showed Chinese in the English UI — fixed.',
        ' —— 开启后悬停不再自动放大；按一下触发键（默认 h）给一次许可，移到图上即弹出，用完再按。': ' — hover no longer auto-zooms; press the trigger key (default h) to allow one zoom, move onto an image and it pops, press again next time.',
        ' —— 默认 g，一键启用 / 停用本站放大（等于点面板总开关或控制球），可改绑。': ' — default g; one key to enable / disable zoom on this site (same as the panel master switch or the ball). Rebindable.',
        ' —— 一次按键只放行一次显示：弹出后移到别的图不再自动弹、图集翻页也要重按（会给提示）；另修英文界面下少数提示显示中文。': ' — one key press allows exactly one preview: after it shows, moving to another image no longer auto-pops and gallery paging needs another press (with a hint); also fixed a few Chinese toasts in the English UI.',
        // —— 锁定放大图（键位面板动作名 / 帮助分组标题）——
        '锁定放大图': 'Lock preview',
        '按一下：移开鼠标也不收；再按解除锁定（预览留着），点鼠标才收起': 'Press once to keep it while the pointer leaves; press again to unlock (preview stays), click to close',
        '规则包与修复': 'Rule pack & fixes',
        // —— 5.11.0 更新说明 / 更新弹窗 ——
        '本次更新：缩略图上压着东西也能放大，小图判定改按原图尺寸，F 键变成图片全屏，缩略图外套着链接时直接取原图。': 'This update: covers no longer block zoom, “skip tiny images” judges by the original size, F is now image-only fullscreen, and thumbnails wrapped in a link use the linked original.',
        '🖼️ 缩略图上盖着半透明蒙层、压暗层或播放按钮时，也能正常放大了。': '🖼️ Thumbnails under a translucent scrim, a dimming layer or a play button now zoom normally.',
        '🚫 带按钮、链接或长段文字的层，以及整块页面压暗的大蒙层，仍按遮挡处理。': '🚫 Layers with buttons, links or longer text — and page-wide dimming overlays — are still treated as blockers.',
        '🧪 新增 7 条覆盖层离线用例，放行与拦截逐条核对。': '🧪 Seven new offline cases cover the overlay rules, checking every allow and every block.',
        '盖着也能放大': 'Zoom through covers',
        '小图判定': 'Small-image rule',
        '🔍 「太小的图不放大」以前看的是页面上显示多大，现在看原图有多少像素：60px 的头像不会再弹成一片糊图，而显示只有 45px、原图 1200px 的缩略图反而能正常放大。': '🔍 “Skip tiny images” used to look at the displayed size and now looks at the original pixels: a 60px avatar no longer pops up as a blur, while a 45px thumbnail backed by a 1200px file now zooms normally.',
        '🖼️ 缩略图上压着蒙层、播放按钮或角标时，也能正常放大了。': '🖼️ Scrims, play buttons and corner badges on top of a thumbnail no longer block zoom.',
        '🔗 缩略图外套着链接、链接指向原图时，直接用那张原图，不再把小图硬放成糊图。': '🔗 When a thumbnail is wrapped in a link that points at the original, that original is used instead of blowing up the small image.',
        '⏳ 换原图慢的时候，预览左上角会显示「正在取原图…」，换好自动消失。': '⏳ When the original is slow, “fetching original…” shows at the preview’s top-left and clears once it lands.',
        '📑 预览打开后，←/→ 可直接翻页；锁定期间不翻页，再按一次锁定键只解锁、不收图。': '📑 Once a preview is open, ←/→ page straight through; while locked they do not page, and the lock key only unlocks without closing.',
        '🔗 缩略图外面套着链接、链接指向原图时，直接拿链接那张原图放大（GreasyFork 截图、论坛附件、博客图集），不再拿小缩略图硬放成糊图。': '🔗 When a thumbnail is wrapped in a link that points at the original file (GreasyFork screenshots, forum attachments, blog galleries), the script now uses that original instead of blowing up the small thumbnail.',
        '🖥️ F 键改成「图片全屏」：黑底沉浸，画面里只剩这张图和信息栏，而不是整个网页被放进浏览器全屏。': '🖥️ F now gives you an image-only fullscreen: a black backdrop with just the photo and its info bar, instead of putting the whole page into browser fullscreen.',
        '⏳ 换原图要等网络：等待期间预览左上角会出现「正在取原图…」角标（转圈 + 扫光），换好自动消失，不用再猜它到底会不会换。': '⏳ Fetching the original takes a network round-trip: while it loads a “fetching original…” badge (spinner plus a light sweep) sits at the preview’s top-left and disappears once it lands — no more guessing.',
        '📑 图集翻页不再受「按一下才触发」限制：预览已经打开时，←/→ 可以直接一路翻到底；锁定期间则相反，←/→ 不翻页（想翻先解锁）。锁定键再按一次只解锁，预览不会被一起收掉。': '📑 Gallery paging is no longer gated by “press-to-trigger”: once a preview is open, ←/→ flip straight through the set. While locked it is the opposite — ←/→ do not page, unlock first. Pressing the lock key again only unlocks; the preview stays.',
        '📏 小 / 中 / 大档位和固定倍数完全没变。信息栏会分开写：「放大 N 倍」是比页面上那张缩略图大，「超出原图 N 倍」是比原图文件像素还大——后者画面偏糊是原图的极限，不是脚本出错。': '📏 The small / medium / large presets and the fixed multiplier are untouched. The info bar separates the two: “Enlarged N×” means bigger than the thumbnail on the page, “Beyond the original N×” means past the file’s own pixels — a soft image there is the file’s limit, not a bug.',
        '🎚️ 门槛默认 100px，面板里可调，拉到 0 就不过滤；显示尺寸只保留 24px 的最低门槛，用来挡按钮上的小图标。': '🎚️ The threshold defaults to 100px and is adjustable; set it to 0 to skip nothing. A 24px floor on displayed size still filters tiny button icons.',
        '测试与验证': 'Tests & verification',
        '🖼️ 常见于视频站和图片站：缩略图上压着一层半透明蒙层、中间挂一个播放图标、角落贴一个「1/5」角标。以前这类层被当成「页面遮罩」，整张卡都没反应；现在只要这层贴在图上、里面没有按钮和链接，就能正常放大。': '🖼️ Common on video and image sites: a scrim, a play icon in the middle, a “1/5” badge in the corner. Such layers used to count as page overlays, so the whole card did nothing; now, as long as the layer sits on the image and holds no buttons or links, the preview works.',
        '🎯 放行的条件很严：这层不是整页固定遮罩、面积不超过半屏、也不比图片大太多，而且几乎正好盖在这张图上——贴着图的一层算装饰，压住整块内容的才算遮挡。': '🎯 The allowance is strict: not a fixed full-page overlay, no more than half the screen, not much larger than the image, and almost exactly on top of it — a layer glued to the image is decoration, one covering a whole content block is an overlay.',
        '🚫 带按钮（收藏 / 分享）、带链接、带长段文字的层仍然拦截；登录弹窗那类 fixed 全屏遮罩不动，免得放大弹窗背后的图。': '🚫 Layers with buttons (save / share), links or long text are still blocked; fixed full-screen masks such as login prompts stay as they are, so images behind a modal do not pop up.',
        // —— 5.10.0 更新说明 / 更新弹窗 ——
        '本次更新：组件化页面的图片也能放大了；更新检查更轻。': 'This update: images inside web components zoom too, and update checks are lighter.',
        '🧩 组件化页面里的图也能放大了：嵌套两层、加载后才创建、组件内后续新增都能接管。': '🧩 Images inside web components zoom now: two levels of nesting, created after load, or added later.',
        '🚫 少数站点把组件设成 closed，拿不到就静默跳过：不报错，也不出错误的预览。': '🚫 A few sites use a closed root; we skip them silently — no errors, no bogus preview.',
        '⚡ 检查更新只读 1.2 KB 的版本头，不再下载整个脚本。': '⚡ Update checks read a 1.2 KB header instead of downloading the whole script.',
        '组件化页面': 'Web components',
        '更新与验证': 'Updates & tests',
        '🧩 越来越多新站用 Web Components 把图装进 shadow root，以前这类页面完全失效；现在能穿透 open shadow root 找图，也能判断光标落在哪张图上。': '🧩 More sites tuck images inside a shadow root, where this script used to do nothing; it now finds them through open roots and can tell which image the pointer is over.',
        '🔍 嵌套两层、加载后才创建的组件、组件内后续新增的图片与子组件都能接管；单页最多接管 200 个 root，宿主移除后自动回收。': '🔍 Nested components, ones created after load, and images or child components added later are all handled; at most 200 roots per page, released when the host goes away.',
        '🚫 少数站点把 root 设成 closed，浏览器不给外部引用，这类页面静默跳过：不报错，也不会弹出错误的预览。': '🚫 A few sites set the root to closed and browsers hand out no outside reference; those pages are skipped silently — no errors, no bogus preview.',
        '⚡ 检查更新只读 1.2 KB 的版本头，不再为了比对版本下载整个脚本。': '⚡ Update checks read a 1.2 KB header instead of downloading the whole script just to compare versions.',
        '🧪 跨 frame 仲裁与 Shadow DOM 补上离线回归用例，锁定用例也一并接入 CI。': '🧪 Offline regression tests now cover frame arbitration and Shadow DOM, and the lock tests joined CI.',
        // —— 5.9.9 更新说明 / 更新弹窗 ——
        '本次更新：放大图可以锁定不收；规则包更新提示不再重复弹。': 'This update: a preview can be locked in place; rule-pack notices no longer repeat.',
        '🔒 预览显示时按 l（可改绑），右上角出现「已锁定」小标签；移开鼠标、滚页面、切应用都不收。': '🔒 Press l while a preview is showing (rebindable) and a small “Locked” chip appears; moving the pointer away, scrolling or switching apps no longer closes it.',
        '🖱️ 再按一次 l、或按鼠标左/中/右键才收起；这次点击照常传给网页，不会吞事件。': '🖱️ Press l again, or any mouse button, to close; that click still reaches the page instead of being swallowed.',
        '🎨 标签是矢量细描边挂锁 + 品牌淡蓝底，浅色/暗色各一套；键位面板同步多出「锁定放大图」（共 16 项）。': '🎨 The chip uses a stroked vector padlock on a light brand-blue tile, with light and dark variants; the keymap panel gains “Lock preview” for 16 items in total.',
        '🔔 同一版本只提示一次：多标签同时加载、回滚后自动升回同一版，都不再重复弹。': '🔔 One notice per version: loading several tabs at once or auto-upgrading back to a rolled-back version no longer repeats the toast.',
        '↩️ 回滚会粘住：被回滚掉的版本自动校验直接跳过，面板显示「已跳过 v…」，点「立即更新」可恢复。': '↩️ A rollback sticks: automatic checks skip the version you rolled away from, the panel shows “skipped v…”, and “Update now” restores it.',
        '⏱️ 底部提示从 5.2 秒缩到 2.6 秒，回滚确认 3.2 秒缩到 2.2 秒，只提醒、不挡浏览。': '⏱️ The bottom toast shrank from 5.2s to 2.6s and the rollback confirmation from 3.2s to 2.2s — a reminder that no longer blocks reading.',
        '规则包未变（v2026120802，232 站 / 241 条）；无新增权限、无协议变更（仍 GPL-3.0）。': 'Rule pack unchanged (v2026120802, 232 sites / 241 rules); no new permissions or license changes (still GPL-3.0).',
        // —— 5.9.8 更新说明 / 更新弹窗 ——
        '本次更新：规则包更新会提示、可固定版本；等待放大的圆点换成彩球；悬浮球气泡不再挂住。': 'This update: rule-pack updates are announced and can be pinned; the waiting dots became colour bubbles; floating-ball tooltips no longer get stuck.',
        '🌐 规则包更新会提示：拿到新包后底部轻提示「已更新到 v… · 新增 N 站」，可一键回滚；齿轮上的小点在真有新版时才亮。': '🌐 Rule-pack updates are announced: a light toast at the bottom shows “updated to v… · N more sites” with one-click undo; the gear dot only lights up when there really is a new pack.',
        '📌 可以固定当前版本：开启后完全不联网校验，点「立即更新」才解除；回滚会把固定挪到回滚后的版本。': '📌 Pin the current version: once pinned no update checks go out until you press “Update now”; rolling back moves the pin to the older version too.',
        '🔎 本版新增：规则页直接列出这次新增的站点，隔了几版才更新也看得准。': '🔎 New in this pack: the rules page lists the sites added in this pack, accurate even if you skipped several releases.',
        '⏱️ 校验从一周改成一天，新包最快一天送到；没变化时返回 304，几乎不耗流量。': '⏱️ Checks now run daily instead of weekly, so new packs arrive within a day; unchanged packs answer 304 and cost almost no traffic.',
        '✨ 等待放大时换成 6 颗彩球自由漂移，同色会黏在一起，动起来更像在加载。': '✨ While waiting to zoom, six colour bubbles drift and blend instead of three dots, which reads more like loading.',
        '🐞 气泡不再挂住：快速甩出窗口、切换应用、页面弹层盖上来都会收起，超过 6 秒也会自动收。': '🐞 Tooltips no longer get stuck: they collapse when you fling the pointer out of the window, switch apps or a layer covers the page, and after 6 seconds at most.',
        '🖱️ 悬浮区不再吃点击：球与齿轮之间的空白不再挡住页面按钮。': '🖱️ The dock no longer swallows clicks: the gap between the ball and the gear no longer blocks page buttons.',
        '规则包更新到 v2026120802（232 站 / 241 条）；无新增权限、无协议变更（仍 GPL-3.0）。': 'Rule pack updated to v2026120802 (232 sites / 241 rules); no new permissions or license changes (still GPL-3.0).',
        '规则包': 'Rule pack',
        '等待与交互': 'Waiting & interaction',
        // —— 5.9.7 更新说明 / 更新弹窗 ——
        '🎛️ 8 个分区换成数字圆泡导航，三张白卡 + 每页小脸，面板 UI 更新；切页按方向淡入，导航胶囊跟随，左右方向键可循环。': '🎛️ The 8 sections now use numbered bubble navigation, three white cards and a character face per page, with a UI update; pages fade in by direction, the nav pill follows, and ←/→ cycle through sections.',
        '✅ 保存、恢复本站默认（二次确认）、清空历史（可撤销）都有明确状态反馈；卡片入场、开关、折叠、悬停眯眼等动效补齐，并适配减少动态效果偏好。': '✅ Save, reset this site (with confirmation) and clear history (undoable) now give clear feedback; card entrance, switches, folding and hover-squint motions are filled in, with reduced-motion support.',
        '⚡ 外壳与信息栏移除高开销毛玻璃，反馈截图改为按需编码，入场期间关闭容器过渡，放大弹出更顺。': '⚡ The shell and info bar no longer use costly frosted glass; feedback screenshots are encoded on demand and container transitions are off during entrance, so the preview appears more smoothly.',
        '🎞️ GIF 跳过黑边裁剪；高清候选只接受动图地址，并补齐 blob / 动画 WebP / APNG / AVIF 文件头探测，高分辨率动图可正常升级，不再被静态图顶掉。': '🎞️ GIFs skip black-bar cropping; HD candidates must be animated URLs, with header detection for blob / animated WebP / APNG / AVIF, so higher-resolution animations upgrade without being replaced by stills.',
        '🐞 修复滚轮模式黑边裁剪的作用域错误。': '🐞 Fixed a scope error in black-bar cropping in wheel mode.',
        '🧲 悬浮球气泡收起、齿轮限制在视口内、面板打开时自动隐藏，避免压住面板。': '🧲 The floating ball collapses its tooltips, keeps its gear inside the viewport and hides while the panel is open, so it no longer covers the panel.',
        '🐞 规则包自动更新后刷新面板状态不再抛 ReferenceError；补齐英文状态提示与历史撤销。': '🐞 Refreshing the panel after an automatic rule-pack update no longer throws a ReferenceError; English status hints and history undo are filled in.',
        '规则包未变（仍是 224 站 / 229 条）；无新增权限、无协议变更（仍 GPL-3.0）。': 'Rule packs are unchanged (still 224 sites / 229 rules); no new permissions or license changes (still GPL-3.0).',
        '放大与动图': 'Zoom & animations',
        '悬浮球与修复': 'Floating ball & fixes',
        // —— 5.9.5 更新说明 / 更新弹窗 ——
        '本次更新：本地规则包导入、授权原图读取、224 站规则包换血、低清头像规则回撤。': 'This update: local rule-pack import, authorized originals, a 224-site rule pack refresh, and low-resolution avatar pruning.',
        '📥 本地规则包导入：配置面板 →「换图规则」→「我的规则」可导入本地 JSON 用户规则包；按域名追加、自动去重，只读你选的文件，不联网。': '📥 Local rule-pack import: open Settings → “Image rules” → “My rules” and pick a local JSON user rule pack. Rules are appended per domain and deduped; only the file you pick is read — no network.',
        '🖼️ 授权原图读取：声明式 source 新增 document 范围，可读取页面为当前图片声明的授权原图字段；只进高清候选池，失败保持缩略图。': '🖼️ Authorized originals: declarative source now supports document scope, reading the original URL the page declares for the current image. It only feeds the HD candidate pool; the thumbnail stays if it fails.',
        '🌐 规则包换血：公共包切换为 224 个已验证 v2 站点，新增 179 个域，含吾爱破解、虎扑、家电论坛、耳机大家坛、汽车之家论坛；旧 PhotoShow 派生规则退出公共签名包。': '🌐 Rule-pack refresh: the public pack now carries 224 verified v2 sites, including 179 new domains and five Chinese forums (52pojie, Hupu, JDBBS, Erji, Autohome). Legacy PhotoShow-derived rules leave the public signed pack.',
        '🧹 低清头像回撤：结果长边不足 500px 的头像规则不再进公共包，避免小头像放大后更糊。': '🧹 Low-res avatar pruning: avatar rules whose result is under 500px on the long edge no longer enter the public pack, so tiny avatars are not stretched into blur.',
        '兼容与隐私': 'Compatibility & privacy',
        '🔒 本地导入只读你选的文件，不上传、不订阅；规则包仍只含数据，不执行代码。': '🔒 Local import only reads the file you pick; nothing is uploaded or subscribed. Rule packs remain data-only and never execute code.',
        '本版无新增权限、无协议变更（仍 GPL-3.0）。': 'No new permissions or license changes in this release (still GPL-3.0).',
        // —— 5.9.3 更新说明 / 更新弹窗 ——
        '固定倍数不再被压回来': 'Fixed scale stays put',
        '—— 设 2× / 3× 就按这个倍数出图，超出屏幕也不缩；提示会告诉你怎么用滚轮看全。': '— 2× / 3× now stays at that size even past the screen edge; the hint tells you how to scroll to see it all.',
        '右下角可以收起来了': 'The floating ball can be hidden',
        '—— 脚本菜单里能隐藏 / 显示悬浮球，也能直接打开设置面板。': '— hide / show the floating ball or open the settings panel from the script menu.',
        '几个小毛病一起修了': 'A few rough edges fixed',
        '—— 手机面板顶部不挤了；第一次装只弹一个介绍；640 宽视频能预览；英文界面的「未加载」修了。': '— the mobile panel header no longer crowds; first install shows one intro only; 640px videos preview; the leftover “Not loaded” in the English UI is fixed.',
        // —— 5.9.3 使用说明（更新说明 tab）——
        '本次更新：脚本菜单入口、固定倍数修复、超屏提示与信息栏、6 项走查修正。': 'This update: script menu entry, fixed-scale fix, oversize hints & info bar, and six walkthrough fixes.',
        '新功能与修复': 'New & fixed',
        '走查修正': 'Walkthrough fixes',
        '🧰 脚本菜单入口：菜单里可以隐藏 / 显示悬浮球，或直接打开配置面板；隐藏状态所有网站共用，刷新后保持。': '🧰 Script menu entry: hide / show the floating ball or open the settings panel from the menu; the hidden state is shared across sites and survives reloads.',
        '🐛 固定倍数修复：图片加载完不再按屏幕重新校正，固定倍数只认你设的倍率，超出屏幕也不缩；小图仍按「小图预览宽度 / 高度」出图。': '🐛 Fixed-scale fix: the preview is no longer re-fitted to the screen after loading; it uses only your multiplier and may overflow the screen. Small images still follow the small-image width / height presets.',
        '💡 超屏提示：会说明「为什么这么大、怎么看全」；信息栏钉在屏幕底部，尺寸 / 来源 / 图说始终可见。': '💡 Oversize hint: explains why it is this big and how to see it all; the info bar pins to the bottom of the screen so size / source / caption stay visible.',
        '💡 固定模式下「大图能有多大」档位置灰，并注明只对智能自适应生效，避免调了没反应。': '💡 In fixed mode the “How big it can get” presets are greyed out with a note that they apply to Adaptive only, so nobody wonders why changing them does nothing.',
        '🖱️ 关掉滚轮缩放后，按住 Shift 滚动可左右移动超宽预览。': '🖱️ With wheel zoom off, hold Shift and scroll to pan a too-wide preview left and right.',
        '📱 手机面板顶部：390 宽下域名不再竖排，品牌、保存状态和关闭按钮留在第一行。': '📱 Mobile panel header: at 390px the domain no longer stacks vertically; the brand, saved state and close button stay on the first row.',
        '🎈 首装弹窗：第一次装只弹介绍，不再紧跟更新说明；介绍文案也精简成「先试、右下角小圆球、没反应看两点」。': '🎈 First-run popup: a fresh install shows only the intro, with no update notice right after; the intro is now just “try it, the floating ball, two checks if nothing happens”.',
        '🎬 视频：640 宽 + 1px 边框不再被误判成大播放器，能正常预览。': '🎬 Video: a 640px video with a 1px border is no longer mistaken for a large player and previews normally.',
        '🇬🇧 英文界面：云端规则包状态显示 Not loaded，参数提示气泡也跟随中英切换。': '🇬🇧 English UI: the cloud rule pack shows “Not loaded”, and parameter tooltips follow the language too.',
        '🖼️ 坏图：404 等加载失败的图最多等 4 秒自动收起，不再留空白预览壳。': '🖼️ Broken images: a 404 or failed image is dismissed after at most 4 seconds, with no blank preview shell left behind.',
        // —— 5.9.2 使用说明 tab ——
        '键盘也能开关：按一下快捷键（默认 ': 'Keyboard toggle: press ',
        '）即可启用 / 停用本站放大，等价于点控制球。': ' to enable / disable zoom on this site — same as the floating ball.',
        '按一下才放大（可选）': 'Press-to-trigger (optional)',
        '在「总览」的启用图片放大卡片里、或「触发与交互」区，开启': 'Turn on ',
        '：悬停不再自动弹。': ': hover no longer auto-pops.',
        '用法：按一下触发键（默认 ': 'How it works: press the trigger key (default ',
        '，可改绑）拿到一次许可 → 移到图片上才弹出；': ', rebindable) to get one allowance → move onto an image and it pops; ',
        '用完要再按一下': 'press again when done',
        '。图集翻页也算一次，需要再按。': '. Gallery paging counts as another one — press again.'
    };
    // 带变量的文案用模式匹配（条数、域名、版本号等）
    const I18N_EN_PATTERNS = [
        [/^·\s*(\d+)\s*条$/, (m) => '· ' + m[1]],
        [/^(\d+)\s*条生效$/, (m) => m[1] + ' active'],
        [/^(\d+)\s*条$/, (m) => m[1] + ' items'],
        [/^(\d+)\s*项$/, (m) => m[1] + ' items'],
        [/^只作用于\s*(.+)$/, (m) => 'Only on ' + m[1]],
        [/^已导入\s*(\d+)\s*项配置(，跳过\s*(\d+)\s*项)?\s*✅$/, (m) => 'Imported ' + m[1] + ' settings' + (m[3] ? ', skipped ' + m[3] : '') + ' ✅'],
        [/^已导出\s*(\d+)\s*项配置\s*📦?$/, (m) => 'Exported ' + m[1] + ' settings 📦'],
        [/^已是最新规则包\s*v(\S+)$/, (m) => 'Already up to date (v' + m[1] + ')'],
        [/^规则包已更新到\s*v(\S+)$/, (m) => 'Rule pack updated to v' + m[1] + ' 🎉'],
        [/^已回滚到\s*v(\S+)$/, (m) => 'Rolled back to v' + m[1]],
        [/^预览尺寸：(.+)$/, (m) => 'Preview size: ' + m[1]],
        [/^已锁定，先按 (.+) 解锁再翻页$/, (m) => 'Locked — press ' + m[1] + ' to unlock before paging'],
        [/^放大 ([0-9.]+) 倍$/, (m) => 'Enlarged ' + m[1] + '×'],
        [/^超出原图 ([0-9.]+) 倍$/, (m) => 'Beyond the original ' + m[1] + '×'],
        [/^已切到\s*(.+)模式$/, (m) => 'Switched to ' + m[1] + ' mode'],
        [/^触发键已设为「(.+)」$/, (m) => 'Trigger key set to ' + m[1]],
        [/^总开关快捷键已设为「(.+)」$/, (m) => 'Master switch shortcut set to ' + m[1]],
    ];
    const I18N_ATTRS = ['title', 'placeholder', 'aria-label', 'alt', 'data-tip'];

    // ★ 译文只在**英文界面**生效：中文界面一律返回原文。
    //   这条判断必须放在 trText 内部（而不是只放在 applyI18nDeep 里）——
    //   showToast / showSaveToast 是直接调 trText 的，若此函数不判语言，
    //   「中文界面 + 文案恰好在英文字典里有条目」就会弹出英文提示
    //   （实测踩过：新增两句提示词条后，中文界面下它们被翻成了英文）。
    function trText(s) {
        if (!s || !isEnUI()) return s;
        if (!/[\u4e00-\u9fa5]/.test(s)) return s;
        const key = s.trim();
        if (!key) return s;
        let out = I18N_EN[key];
        if (out == null) {
            for (let i = 0; i < I18N_EN_PATTERNS.length; i++) {
                const m = key.match(I18N_EN_PATTERNS[i][0]);
                if (m) { out = I18N_EN_PATTERNS[i][1](m); break; }
            }
        }
        if (out == null) return s;
        return s.replace(key, () => out);   // 函数式替换，避免替换串里的 $ 被当特殊符号
    }

    // 就地翻译一棵子树（文本节点 + 常见文案属性）。只改能命中的节点，改完即不再命中，不会反复触发。
    function applyI18nDeep(root) {
        if (!root || !isEnUI()) return;
        const texts = [];
        if (root.nodeType === 3) texts.push(root);
        else if (root.nodeType === 1 || root.nodeType === 9 || root.nodeType === 11) {
            const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
            let n; while ((n = w.nextNode())) texts.push(n);
        }
        texts.forEach(function (t) {
            if (t.__hvI18n) return;
            const v = trText(t.nodeValue);
            if (v !== t.nodeValue) { t.__hvI18nOrig = t.nodeValue; t.__hvI18n = 1; t.nodeValue = v; }
        });
        const els = [];
        if (root.nodeType === 1) els.push(root);
        if (root.querySelectorAll) root.querySelectorAll('[title],[placeholder],[aria-label],[alt],[data-tip]').forEach(function (e) { els.push(e); });
        els.forEach(function (el) {
            I18N_ATTRS.forEach(function (a) {
                const v = el.getAttribute && el.getAttribute(a);
                if (!v) return;
                const nv = trText(v);
                if (nv === v) return;
                if (!el.__hvI18nAttrOrig) el.__hvI18nAttrOrig = {};
                if (!(a in el.__hvI18nAttrOrig)) el.__hvI18nAttrOrig[a] = v;
                el.setAttribute(a, nv);
            });
        });
    }

    // 还原成中文原文（切换回中文界面时用；面板本身是整块重建，无需还原）
    function restoreI18nDeep(root) {
        if (!root || !root.querySelectorAll) {
            if (root && root.nodeType === 3 && root.__hvI18nOrig != null) { root.nodeValue = root.__hvI18nOrig; delete root.__hvI18nOrig; delete root.__hvI18n; }
            return;
        }
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
        let n; while ((n = w.nextNode())) {
            if (n.__hvI18nOrig != null) { n.nodeValue = n.__hvI18nOrig; delete n.__hvI18nOrig; delete n.__hvI18n; }
        }
        const els = [root];
        root.querySelectorAll('[title],[placeholder],[aria-label],[alt],[data-tip]').forEach(function (e) { els.push(e); });
        els.forEach(function (el) {
            const o = el.__hvI18nAttrOrig;
            if (!o) return;
            Object.keys(o).forEach(function (a) { el.setAttribute(a, o[a]); });
            delete el.__hvI18nAttrOrig;
        });
    }

    // 面板是动态渲染的（切分区、出提示、刷新列表都会新增节点），挂一个观察器持续补齐翻译。
    function i18nWatch(root) {
        if (!root || !isEnUI() || root.__hvI18nWatch) return;
        root.__hvI18nWatch = new MutationObserver(function (muts) {
            muts.forEach(function (m) {
                if (m.type === 'characterData') applyI18nDeep(m.target);
                else m.addedNodes.forEach(function (n) { applyI18nDeep(n); });
            });
        });
        root.__hvI18nWatch.observe(root, { subtree: true, childList: true, characterData: true });
    }

    // 面板外的固定浮层（控制球、首次介绍、说明弹窗、更新弹窗）在英文界面下统一补翻译。
    const I18N_ROOTS = '#zoomDockZone,#izIntroOverlay,#izHelpModal,#izUpdateNotice,.zoom-bubble-tip';
    function applyI18nAll() {
        if (!isEnUI()) return;
        document.querySelectorAll(I18N_ROOTS).forEach(function (el) { applyI18nDeep(el); });
    }

    function isHomepage() {
        const p = window.location.pathname;
        return p === '/' || p === '/index.html' || p === '/index.php' || p === '';
    }

    // 跨 frame 仲裁：每个 frame 各跑一份脚本，用 GM storage 心跳（ACTIVE 期间续约、超时视为退出）
    // 选举出唯一活跃预览，避免多个预览叠加；非顶层 frame 不创建 dock 按钮。
    const IS_TOP = (function () {
        try { return window.top === window.self; } catch (e) { return false; }  // 跨域访问 window.top 会抛
    })();
    const ARBITER_KEY = 'image_zoom_active_frames';
    const ARBITER_TTL = 1500;
    const ARBITER_RENEW = 500;
    // ★ 竞态修复（P1）：准入检查与占位是两次独立读写，两个 frame 可能同时通过检查。
    //   因此占位后追加一个「复核窗口」：等心跳跨 frame 传播完，再按确定性规则选出唯一赢家，
    //   输的一方主动让出预览。SETTLE 要略大于一次 storage 往返回传时间。
    const ARBITER_SETTLE = 140;
    // 输掉仲裁后的静默期：期间不再发起新预览，避免两帧反复互抢（乒乓）
    const ARBITER_COOLDOWN = 800;
    // 空闲上限：本 frame 多久没收到 mousemove 就放弃仲裁锁，防卡住的 frame 无限续约锁死全局。
    const ARBITER_IDLE = 5000;
    // frameId 必须高熵：两帧若碰撞成同一个 key，心跳会互相覆盖，仲裁直接失效。
    // （原实现只有毫秒时间戳 + 5 位 base36 随机，同毫秒创建的兄弟 frame 存在碰撞面）
    const frameId = 'f' + Date.now().toString(36) + '-' + (function () {
        try {
            if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
                return crypto.randomUUID().slice(0, 8);
            }
        } catch (e) { }
        return Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
    })();
    let arbiterTimer = null;
    let arbiterCooldownUntil = 0;
    // 本 frame 最近一次收到鼠标事件的时刻（供 ARBITER_IDLE 判定"光标是否还在这里"）
    let arbiterLastMoveAt = 0;
    window.addEventListener('mousemove', () => { arbiterLastMoveAt = Date.now(); }, { capture: true, passive: true });

    // 图集翻页保持：翻页后显示的是光标外的另一张图，保持期内让心跳跳过几何校验，光标移动超阈值即恢复。
    let galleryHoldAt = null;
    // 解锁保持：按一次锁定键只解锁、不收图。解锁瞬间光标可能已经不在原图上（锁定期间挪开过），
    // 若立刻按普通规则判定就会「一解锁就没了」—— 所以同样记一个位置，等指针真的移动再恢复判定。
    let unlockHoldAt = null;
    // 全屏保持：图片全屏是「独占画面」，用户为了看会移动鼠标、甚至把指针移到图外；
    // 而浏览器真进全屏时视口会变大、原缩略图跟着重排挪位，光标往往已经不在它上面。
    // 这两种情况都不能让心跳/指针裁决把预览收走 —— 全屏只由再按 F、Esc 或点空白主动退出。
    let fsExitHoldAt = null;
    window.addEventListener('mousemove', (e) => {
        if (galleryHoldAt && (Math.abs(e.clientX - galleryHoldAt.x) > 4 || Math.abs(e.clientY - galleryHoldAt.y) > 4)) {
            galleryHoldAt = null;
        }
        if (unlockHoldAt && (Math.abs(e.clientX - unlockHoldAt.x) > 4 || Math.abs(e.clientY - unlockHoldAt.y) > 4)) {
            unlockHoldAt = null;
        }
        if (fsExitHoldAt && (Math.abs(e.clientX - fsExitHoldAt.x) > 4 || Math.abs(e.clientY - fsExitHoldAt.y) > 4)) {
            fsExitHoldAt = null;
        }
    }, { capture: true, passive: true });

    function readActiveMap() {
        try {
            const raw = storageGet(ARBITER_KEY, {});
            return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
        } catch (e) { return {}; }
    }

    function arbiterTouch(active) {
        try {
            const map = readActiveMap();
            const now = Date.now();
            for (const k of Object.keys(map)) {
                if (now - (map[k] && map[k].t || 0) > ARBITER_TTL) delete map[k];
            }
            if (active) {
                // t = 最后一次心跳（判活 / TTL 用）；c = 首次声明时刻，续约时保持不变。
                // 选举必须看 c：否则活跃帧每次续约都会把时间戳刷新成「现在」，
                // 晚到的竞争者就能靠 frameId 平局规则把它顶掉。
                const prev = map[frameId];
                map[frameId] = { t: now, c: (prev && prev.c) || now };
            } else {
                delete map[frameId];
            }
            storageSet(ARBITER_KEY, map);
        } catch (e) { }
    }

    // 别的 frame 是否有 ACTIVE 预览（自己的心跳不算）
    function arbiterOthersActive() {
        const map = readActiveMap();
        const now = Date.now();
        return Object.keys(map).some(k => k !== frameId && now - (map[k] && map[k].t || 0) <= ARBITER_TTL);
    }

    function arbiterStartRenew() {
        arbiterTouch(true);
        if (arbiterTimer) clearInterval(arbiterTimer);
        arbiterTimer = setInterval(() => {
            // 后台页必须停止续约：document.hidden 时心跳暂停，若续约照跑该 frame 会永远占着仲裁锁，
            // 导致其他标签页/frame 无法触发预览。
            try {
                if (document.hidden) { arbiterStopRenew(); return; }
                // 光标已不在本 frame（长时间无鼠标事件）→ 让出仲裁锁，避免永久占用拖垮全局
                if (arbiterLastMoveAt && Date.now() - arbiterLastMoveAt > ARBITER_IDLE) { arbiterStopRenew(); return; }
                if (zoomFSM && zoomFSM.hasActiveZoom()) arbiterTouch(true);
                else { arbiterStopRenew(); }
            } catch (e) { arbiterStopRenew(); }
        }, ARBITER_RENEW);
    }

    function arbiterStopRenew() {
        if (arbiterTimer) { clearInterval(arbiterTimer); arbiterTimer = null; }
        arbiterTouch(false);
    }

    // ★ 切到后台立即释放仲裁，回到前台时若预览仍在再重新占位。
    // 否则本 frame 会在后台一直续约，把其他标签页 / frame 全部锁死。
    document.addEventListener('visibilitychange', () => {
        // zoomFSM 在本模块之后才声明（const），页面加载期间若触发 visibilitychange，
        // 直接访问会命中暂时性死区（TDZ）抛 ReferenceError。故整体包 try/catch。
        try {
            if (document.hidden) {
                if (arbiterTimer) arbiterStopRenew();
            } else if (zoomFSM && zoomFSM.hasActiveZoom()) {
                arbiterStartRenew();
            }
        } catch (e) { }
    });

    // 确定性选举：声明时刻最早者胜（平局按 frameId）。只有明确看到别人更早的声明才算输 ——
    // 自己条目读不到不算输（多 frame 并发读写 GM 存储有延迟）。
    function arbiterElectionLost() {
        try {
            const map = readActiveMap();
            const now = Date.now();
            const mine = map[frameId];
            if (!mine) { arbiterTouch(true); return false; }   // 存储延迟：补一次心跳，不回滚
            const myC = mine.c || mine.t || 0;
            for (const k of Object.keys(map)) {
                if (k === frameId) continue;
                const o = map[k];
                if (!o || now - (o.t || 0) > ARBITER_TTL) continue;
                const oC = o.c || o.t || 0;
                if (oC < myC) return true;
                if (oC === myC && k < frameId) return true;
            }
            return false;
        } catch (e) {
            return false;      // 读取异常一律不回滚，避免误伤正常预览
        }
    }

    // 启动新预览的资格：① 不在输掉仲裁后的静默期；② 别的 frame 没有 ACTIVE 预览。
    // 本 frame 已 ACTIVE 时不会走到这里（调用点用 hasActiveZoom 挡在前面），切图不受影响。
    function arbiterCanAcquire() {
        if (Date.now() < arbiterCooldownUntil) return false;
        return !arbiterOthersActive();
    }

    const FADE_MS = 300;
    const HEARTBEAT_MS = 150;

    // 坐标权威源：只由 mousemove 写入。
    // 停稳裁决器与后续校验（心跳/TIMER_FIRE）使用
    const lastMouse = { x: -1, y: -1, t: 0 };

    // ★ 悬停等待指示器：停稳后继续等待 300ms 才出现，使用轻量的“三点聚焦”动画（增强可见度）。
    // 不拦截鼠标事件；进入 SHOWING/ACTIVE/FADING、切图或取消等待时立即隐藏。
    // #region WAIT_INDICATOR
    // ★ 等待指示器：光标下的一簇彩色小球。
    // 走法参考演示片：每颗球各自沿一条慢速正弦轨道漂移；同色相遇时黏成一颗花生，
    // 异色只叠不放，边缘保持清楚。整个循环用整数频率，最后一帧接回第一帧不跳。
    const WAIT_BALLS = [
        { c: 'red',   r: 1.85, ax: 4.85, ay: 3.35, n1: 1, n2: 1, p1: 0.40, p2: 5.83 },
        { c: 'blue',  r: 1.70, ax: 4.75, ay: 4.05, n1: 2, n2: 2, p1: 3.11, p2: 2.65 },
        { c: 'red',   r: 1.90, ax: 3.35, ay: 3.55, n1: 1, n2: 2, p1: 0.54, p2: 5.35 },
        { c: 'green', r: 1.50, ax: 4.15, ay: 3.50, n1: 2, n2: 1, p1: 0.65, p2: 5.63 },
        { c: 'red',   r: 1.80, ax: 2.95, ay: 3.40, n1: 2, n2: 1, p1: 5.21, p2: 2.69 },
        { c: 'blue',  r: 1.65, ax: 3.85, ay: 4.45, n1: 1, n2: 2, p1: 5.55, p2: 4.31 },
    ];
    const WAIT_CYCLE_MS = 3200;
    const WAIT_SIZE = 64;              // 指示器方框边长（px），光标下方居中
    const WAIT_OFFSET_X = -19;         // 相对光标的左移量：指针主体朝右下展开，球簇要往左让开
    const WAIT_OFFSET_Y = 34;          // 相对光标的下移量，避免盖住指针
    let hoverWaitIndicator = null;
    let hoverWaitIndicatorTimer = null;
    let waitRaf = 0;
    let waitStart = 0;
    let waitEls = null;

    function waitGooFilter(id) {
        return '<filter id="' + id + '" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">'
            + '<feGaussianBlur in="SourceGraphic" stdDeviation="0.55" result="b"/>'
            + '<feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9" result="m"/>'
            + '<feComposite in="SourceGraphic" in2="m" operator="atop"/>'
            + '</filter>';
    }
    function waitSvgMarkup() {
        const order = ['red', 'green', 'blue'];
        const groups = order.map(function (c) {
            const els = WAIT_BALLS.map(function (b, i) {
                return b.c === c ? '<ellipse data-i="' + i + '" fill="url(#iz-wait-grad-' + c + ')"></ellipse>' : '';
            }).join('');
            return '<g filter="url(#iz-wait-goo-' + c + ')">' + els + '</g>';
        }).join('');
        const shadows = WAIT_BALLS.map(function (b, i) {
            return '<ellipse data-s="' + i + '" fill="#0b0d12"></ellipse>';
        }).join('');
        const grads = [
            ['red', '#FF7A62', '#F84B3C', '#D9372A'],
            ['blue', '#6E8BFF', '#2A55F5', '#1739C8'],
            ['green', '#57DDB6', '#16BE8B', '#059669'],
        ].map(function (g) {
            return '<radialGradient id="iz-wait-grad-' + g[0] + '" cx="34%" cy="28%" r="78%">'
                + '<stop offset="0%" stop-color="' + g[1] + '"/>'
                + '<stop offset="48%" stop-color="' + g[2] + '"/>'
                + '<stop offset="100%" stop-color="' + g[3] + '"/>'
                + '</radialGradient>';
        }).join('');
        return '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
            + '<defs>'
            + '<filter id="iz-wait-soft" x="-50%" y="-50%" width="200%" height="200%" color-interpolation-filters="sRGB">'
            + '<feGaussianBlur stdDeviation="0.55"/></filter>'
            + waitGooFilter('iz-wait-goo-red') + waitGooFilter('iz-wait-goo-green') + waitGooFilter('iz-wait-goo-blue')
            + grads
            + '</defs>'
            + '<g filter="url(#iz-wait-soft)" opacity="0.2">' + shadows + '</g>'
            + groups
            + '</svg>';
    }
    function paintWaitIndicator(t) {
        if (!waitEls || !waitEls.balls.length) return;
        const k = ((t % WAIT_CYCLE_MS) + WAIT_CYCLE_MS) % WAIT_CYCLE_MS / WAIT_CYCLE_MS;
        for (let i = 0; i < WAIT_BALLS.length; i++) {
            const b = WAIT_BALLS[i];
            const cx = 12 + b.ax * Math.sin(2 * Math.PI * b.n1 * k + b.p1);
            const cy = 12 + b.ay * Math.sin(2 * Math.PI * b.n2 * k + b.p2);
            const e = waitEls.balls[i];
            if (e) {
                e.setAttribute('cx', cx.toFixed(3));
                e.setAttribute('cy', cy.toFixed(3));
                e.setAttribute('rx', b.r.toFixed(3));
                e.setAttribute('ry', b.r.toFixed(3));
            }
            const sh = waitEls.shadows[i];
            if (sh) {
                sh.setAttribute('cx', cx.toFixed(3));
                sh.setAttribute('cy', (cy + 0.55).toFixed(3));
                sh.setAttribute('rx', b.r.toFixed(3));
                sh.setAttribute('ry', (b.r * 0.92).toFixed(3));
            }
        }
    }
    function waitReducedMotion() {
        try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
    }
    function ensureHoverWaitIndicator() {
        if (hoverWaitIndicator && hoverWaitIndicator.isConnected) return hoverWaitIndicator;
        const el = document.createElement('div');
        el.id = 'hoverWaitIndicator';
        el.setAttribute('aria-hidden', 'true');
        el.innerHTML = waitSvgMarkup();
        document.documentElement.appendChild(el);
        const byIndex = function (attr) {
            return Array.from(el.querySelectorAll('ellipse[' + attr + ']'))
                .sort(function (a, b) { return Number(a.getAttribute(attr)) - Number(b.getAttribute(attr)); });
        };
        waitEls = { balls: byIndex('data-i'), shadows: byIndex('data-s') };
        hoverWaitIndicator = el;
        paintWaitIndicator(0);
        return el;
    }
    function startWaitAnim() {
        if (waitRaf) return;
        waitStart = performance.now();
        const step = function (now) {
            paintWaitIndicator(now - waitStart);
            waitRaf = requestAnimationFrame(step);
        };
        waitRaf = requestAnimationFrame(step);
    }
    function stopWaitAnim() {
        if (waitRaf) cancelAnimationFrame(waitRaf);
        waitRaf = 0;
    }
    function positionHoverWaitIndicator(x, y) {
        const el = ensureHoverWaitIndicator();
        el.style.left = Math.round(x) + 'px';
        el.style.top = Math.round(y) + 'px';
    }
    function showHoverWaitIndicator(x, y, duration) {
        const el = ensureHoverWaitIndicator();
        positionHoverWaitIndicator(x + WAIT_OFFSET_X, y + WAIT_OFFSET_Y);
        el.classList.add('show');
        // 系统开了「减少动态效果」时停在最舒展的一帧，不做循环动画
        if (waitReducedMotion()) { paintWaitIndicator(WAIT_CYCLE_MS * 0.42); return; }
        startWaitAnim();
    }
    function hideHoverWaitIndicator() {
        if (hoverWaitIndicatorTimer) { clearTimeout(hoverWaitIndicatorTimer); hoverWaitIndicatorTimer = null; }
        if (hoverWaitIndicator) hoverWaitIndicator.classList.remove('show');
        stopWaitAnim();
    }
    // #endregion WAIT_INDICATOR
    function scheduleHoverWaitIndicator(img) {
        hideHoverWaitIndicator();
        if (!img || !img.isConnected) return;
        // 等待动画从进入 PENDING 状态就开始，并持续到放大图真正显示（LOADED/ACTIVE）。
        // 不再用固定 300ms 的显示窗口，也不让动画时长与 config.delay 绑定。
        const x = lastMouse.x;
        const y = lastMouse.y;
        if (x >= 0 && y >= 0) showHoverWaitIndicator(x, y, config.delay);
    }
    let pendingImageForIndicator = null;

    // ★ 光标是否在浏览器窗口内：mouseout(relatedTarget=null) 置 false，mousemove 置 true。
    // 原生窗口（文件管理器等）覆盖浏览器时，DOM 对遮挡毫无感知，
    // elementFromPoint 和 lastMouse 都会给出"光标仍在图上"的假象，必须靠此标记纠偏
    let pointerInWindow = true;
    // ★ 浏览器窗口当前是否有焦点。关闭“失焦时收起”后，用它区分
    // “鼠标真正离开浏览器”与“浏览器被文件管理器/其他应用暂时盖住”。
    let browserWindowFocused = true;
    // ★ 恢复保护只看这一个开关；原 suppressWindowExitUntil / resumeBlockX / resumeBlockY
    // 三处状态只有写入、从未被读取（保护逻辑并未接线），已删除以免误导后续维护。
    let resumeBlockedUntilMouseMove = false;

    const currentDomain = getDomain();

    // 「点图选图」进行中：压住悬停预览，让用户能直接点网页图片（设置模块里置位）
    let urlPickMode = false;


    // 统一提示组件：白底 + 品牌蓝圆形图标 + 细边框 + 柔和投影（暗色自动切深底），三个入口共用同一套视觉。
    function hvToast(message, opt) {
        opt = opt || {};
        const variant = opt.variant || 'mid';       // mid=屏幕中央 / center=面板中央 / bottom=底部
        const type = opt.type || 'ok';              // ok | err | warn
        const duration = opt.duration || 1600;
        let el = document.getElementById('hvToastEl');
        if (!el) {
            el = document.createElement('div');
            el.id = 'hvToastEl';
            el.className = 'hv-toast mid';
            el.innerHTML = '<span class="hv-t-ic"></span><span class="hv-t-tx"></span>';
            document.body.appendChild(el);
        }
        el.className = 'hv-toast ' + variant + (type === 'ok' ? '' : ' ' + type);
        el.querySelector('.hv-t-ic').textContent = type === 'ok' ? '✓' : '!';
        el.querySelector('.hv-t-tx').textContent = message;
        // 可选的行动按钮（目前只有规则包更新提示的「回滚」用到）：上一条提示留下的按钮先清掉，
        // 否则连着两条提示时，新提示会带着旧按钮和旧回调。
        const staleAct = el.querySelector('.hv-t-act');
        if (staleAct) staleAct.remove();
        if (opt.action && opt.action.label && typeof opt.action.onClick === 'function') {
            const actBtn = document.createElement('button');
            actBtn.type = 'button';
            actBtn.className = 'hv-t-act';
            actBtn.textContent = opt.action.label;
            actBtn.addEventListener('click', function (ev) {
                ev.preventDefault();
                ev.stopPropagation();
                el.classList.remove('on');
                try { opt.action.onClick(); } catch (e) { }
            });
            el.appendChild(actBtn);
        }
        void el.offsetWidth;                        // 强制重排，让连续提示也能重播进入动画
        el.classList.add('on');
        clearTimeout(el._t);
        el._t = setTimeout(() => el.classList.remove('on'), duration);
    }

    // 面板打开时统一显示在面板中央（面板本身居中，所以屏幕中央即面板中央）
    function showPanelCenterToast(message, type) {
        const overlay = document.getElementById('izModalOverlay');
        if (!overlay || overlay.style.display !== 'flex') return false;
        hvToast(message, { variant: 'center', type: type });
        return true;
    }

    function showToast(message, duration = 2000, type) {
        const msg = trText(String(message));
        if (showPanelCenterToast(msg, type)) return;
        hvToast(msg, { variant: 'mid', duration: duration, type: type });
    }

    function showSaveToast(message, type) {
        const msg = trText(String(message));
        if (showPanelCenterToast(msg, type)) return;
        hvToast(msg, { variant: 'bottom', type: type });
    }


    // 1. 配置模块

    // 键位表默认值：动作名 → 按键列表（event.key 归一化后的小写形式）。新增动作在此加一项并注册实现。
    const KEYMAP_DEFAULTS = Object.freeze({
        close: ['Escape'],
        lock: ['l'],             // ★ 锁定放大图：一次性豁免，移开鼠标也不收
        zoomIn: ['+', '='],
        zoomOut: ['-', '_'],
        resetZoom: ['0'],
        saveImage: ['s'],
        copyLink: ['c'],
        copyImage: ['C'],       // Shift+C：复制图片本体
        rotate: ['r'],
        flip: ['R'],            // Shift+R：水平翻转
        prevImage: ['ArrowLeft'],
        nextImage: ['ArrowRight'],
        fullscreen: ['f'],
        galleryZip: ['z']       // 图集打包下载（store 模式手写 ZIP，不引第三方库）
    });

    // 面板「键位」区展示用（顺序即展示顺序）
    const KEYMAP_ACTION_DEFS = [
        { key: 'close',      name: '关闭预览',     hint: '收起当前放大图' },
        { key: 'lock',       name: '锁定放大图',   hint: '按一下：移开鼠标也不收、也不能翻页；再按解除锁定（预览还留着），点鼠标才收起' },
        { key: 'zoomIn',     name: '放大',         hint: '按步进放大约 8%' },
        { key: 'zoomOut',    name: '缩小',         hint: '按步进缩小约 7.4%' },
        { key: 'resetZoom',  name: '重置缩放',     hint: '回到进入预览时的大小' },
        { key: 'saveImage',  name: '保存高清图',   hint: '优先保存高清原图' },
        { key: 'copyLink',   name: '复制图片地址', hint: '复制真实来源地址' },
        { key: 'copyImage',  name: '复制图片',     hint: '复制图片本体（跨域可能失败）' },
        { key: 'rotate',     name: '旋转 90°',     hint: '顺时针；转四次回原状' },
        { key: 'flip',       name: '水平翻转',     hint: '再按一次还原' },
        { key: 'prevImage',  name: '上一张',       hint: '图集内往前翻' },
        { key: 'nextImage',  name: '下一张',       hint: '图集内往后翻' },
        { key: 'fullscreen', name: '图片全屏',     hint: '黑底只看这张图，再按一次退出' },
        { key: 'galleryZip', name: '打包下载图集', hint: '图集模式下按 Z，把整组图打成 ZIP 下载' }
    ];

    // ★「全局快捷键」：键位区里与动作键位**并列展示**的两项。
    //   它们是**全局**设置（跨网站共用），与按站点存的 `config.keymap` 不是一套
    //   → 渲染时用 `data-km-global` 标记区分，改绑走各自的录制路径；计数文案上是「15 项」。
    const GLOBAL_KEYMAP_DEFS = [
        { key: 'master', name: '总开关快捷键', hint: '按一下启用 / 停用本站悬停放大', cap: () => displayKeyName(masterHotkey.key) },
        { key: 'hold', name: '触发键（按一下才触发）', hint: '开启「触发方式」后，按一下给一次可放大的许可', cap: () => displayKeyName(holdTrigger.key) }
    ];

    // 按键显示名（字母保留大小写，大写即代表 Shift 组合）
    const KEYMAP_KEY_LABELS = {
        'Escape': 'Esc', 'ArrowLeft': '←', 'ArrowRight': '→', 'ArrowUp': '↑', 'ArrowDown': '↓',
        ' ': '空格', 'Enter': '回车', 'Tab': 'Tab', '+': '+', '=': '=', '-': '-', '_': '_'
    };
    function displayKeyName(k) {
        if (KEYMAP_KEY_LABELS[k]) return KEYMAP_KEY_LABELS[k];
        if (typeof k === 'string' && k.length === 1 && k >= 'A' && k <= 'Z') return 'Shift+' + k;
        return k;
    }

    // 把存储里的键表归一化成合法结构；缺失/非法一律回落到默认值
    function normalizeKeymap(raw) {
        const out = {};
        Object.keys(KEYMAP_DEFAULTS).forEach(function (k) {
            const v = raw && Array.isArray(raw[k])
                ? raw[k].filter(function (x) { return typeof x === 'string' && x.length > 0; })
                : null;
            out[k] = (v && v.length) ? Array.from(new Set(v)) : KEYMAP_DEFAULTS[k].slice();
        });
        return out;
    }

    // 键位表是全局配置（按键是肌肉记忆，不随网站变化），只用 image_zoom_keymap_global 一个键。
    const KEYMAP_GLOBAL_KEY = 'image_zoom_keymap_global';
    function loadGlobalKeymap() {
        try {
            const raw = storageGet(KEYMAP_GLOBAL_KEY, null);
            if (raw && typeof raw === 'object') return normalizeKeymap(raw);
        } catch (e) { }
        return null;
    }
    function saveGlobalKeymap(km) {
        try { storageSet(KEYMAP_GLOBAL_KEY, normalizeKeymap(km)); } catch (e) { }
    }

    // ★「按一下键才触发预览」：全局设置（与键位同属肌肉记忆，不随网站变化）。
    //   开启后默认不触发。**短按**一下触发键 = 给一次「可放大」的许可（holdArmed），
    //   许可在**预览真正显示的那一刻当场用掉** ⇒ 一次按键只放行「一次显示」：
    //     · 预览显示后再移到别的图 / 悬停别的图 → 不弹（想再看要再按一下）；
    //     · 图集里按 ←/→ 翻页**不受这条限制**：预览已经显示着，翻页只是换下一张，
    //       不需要许可、也不消耗许可（否则连翻几张就得反复按键）；
    //     · 按了键却没真正显示过（划过太小的图 / 没停稳就移开）→ 许可**不消耗**，继续挂着等下次悬停。
    //   按键**只有「给许可」这一个方向，没有取消动作**；也不弹提示（翻页被拦那条除外，那是「被拦」的反馈）。
    //   闸门只拦「新建」：已显示的预览与按键状态无关，一律要移开鼠标才收回。
    //   默认关闭：开箱不影响任何既有行为。
    const HOLD_TRIGGER_GLOBAL_KEY = 'image_zoom_hold_trigger';
    const HOLD_TRIGGER_DEFAULT = Object.freeze({ enabled: false, key: 'h' });
    function normalizeHoldTrigger(raw) {
        const o = { enabled: !!(raw && raw.enabled), key: HOLD_TRIGGER_DEFAULT.key };
        if (raw && typeof raw.key === 'string' && raw.key.length > 0 && raw.key.length <= 24) {
            // 字母统一小写：按住是持续态、不掺 Shift，录到大小写都归一
            o.key = (raw.key.length === 1 && /[a-z]/i.test(raw.key)) ? raw.key.toLowerCase() : raw.key;
        }
        return o;
    }
    let holdTrigger = normalizeHoldTrigger(null);
    let holdArmed = false;            // 运行期状态：是否持有「可放大」的一次性许可（短按给出）
    let holdShownSession = false;     // 运行期状态：本次许可是否已经「真正显示过预览」
                                      //   —— 把「会话结束」收紧到「预览真的收回」：只有显示过的会话才消耗许可，
                                      //   避免看完一张、淡出中被取消（没有接续出新的预览）时许可残留。
    function loadHoldTrigger() {
        try {
            const raw = storageGet(HOLD_TRIGGER_GLOBAL_KEY, null);
            if (raw && typeof raw === 'object') holdTrigger = normalizeHoldTrigger(raw);
        } catch (e) { }
    }
    function saveHoldTrigger() {
        try { storageSet(HOLD_TRIGGER_GLOBAL_KEY, normalizeHoldTrigger(holdTrigger)); } catch (e) { }
    }
    // 键位表的字母保留大小写（区分 Shift），但触发键是「单次按压」、不该被 Shift 干扰：
    // 单字符键一律折叠大小写比较；修饰键（Control/Shift/Alt/Meta）与功能键按原样比较。
    function holdKeyMatches(e) {
        if (!e || !holdTrigger || !holdTrigger.key) return false;
        const k = holdTrigger.key;
        if (k.length === 1) return String(e.key || '').toLowerCase() === k;
        return e.key === k;
    }
    // ★ 闸门语义：只拦「新建」预览；许可存在期间一切照旧（等价于「一直按着」）。
    //   已显示的预览与按键状态无关 —— 它由 FSM 心跳的「光标离开源图 → 淡出」收回（= 移开鼠标才收回）。
    function holdTriggerBlocksNew() {
        return !!(holdTrigger.enabled && !holdArmed);
    }
    // ★ 许可的有效期 = 「这一次预览从弹出到收回」。
    //   所以**不在触发那一刻消耗**：触发后闸门必须继续开着，否则同一次悬停里的后续裁决会走
    //   HOVER_NONE，而 HOVER_NONE 对 PENDING 状态是 `actions.cancel()`（FSM 行 4878 区）
    //   ⇒ 等待中的预览会被自己取消掉，表现为「按了没反应」。
    //   真正的消耗点 = 「这次看真的结束了」：
    //     · 图片/背景图：FSM 淡出**完成**落 IDLE（不是在 beginFade 处 —— 图集翻页/切图会在其后接续 startPending，本次看并没结束）
    //     · 视频：videoPreviewModule 的 hide()
    //     · 预览被强制拆除（RESET）/ 实例丢失：也算结束
    function holdConsumeArmed() {
        holdArmed = false;
        holdShownSession = false;
    }
    // ★「会话结束」的统一判定：只有**本次许可已经显示过预览**（holdShownSession）才消耗许可。
    //   所有「落 IDLE」的出口都调它 —— 这样「看完一张 → 淡出中被打断（没有接续出新的预览）」
    //   也会正确消耗，不会把一次许可留着反复用（修复「按一下能连续放大好几次」）。
    //   注：接续（FADING → startPending → 新预览又显示）不落 IDLE ⇒ 仍算同一次会话（「连续看算一次」）。
    function holdSettleSession() {
        if (holdShownSession) holdConsumeArmed();
    }
    // ★「悬浮预览总开关」快捷键：一键启用 / 停用本站（等价点面板总开关，isEnabled / image_zoom_enabled_<域名>）。
    //   与 h 的「许可」无关：它不是许可，而是直接切总开关状态。
    //   装上即生效（常驻监听、默认 g、可改绑），输入框内不触发；切换时不主动弹预览，交给下一次悬停。
    const MASTER_HOTKEY_GLOBAL_KEY = 'image_zoom_master_hotkey';
    const MASTER_HOTKEY_DEFAULT = Object.freeze({ key: 'g' });
    function normalizeMasterHotkey(raw) {
        const o = { key: MASTER_HOTKEY_DEFAULT.key };
        if (raw && typeof raw.key === 'string' && raw.key.length > 0 && raw.key.length <= 24) {
            // 与触发键同一套归一：单字符字母折叠大小写（单次按压不掺 Shift）
            o.key = (raw.key.length === 1 && /[a-z]/i.test(raw.key)) ? raw.key.toLowerCase() : raw.key;
        }
        return o;
    }
    let masterHotkey = normalizeMasterHotkey(null);
    function loadMasterHotkey() {
        try {
            const raw = storageGet(MASTER_HOTKEY_GLOBAL_KEY, null);
            if (raw && typeof raw === 'object') masterHotkey = normalizeMasterHotkey(raw);
        } catch (e) { }
    }
    function saveMasterHotkey() {
        try { storageSet(MASTER_HOTKEY_GLOBAL_KEY, normalizeMasterHotkey(masterHotkey)); } catch (e) { }
    }
    // 与 holdKeyMatches 同规则：单字符折叠大小写；修饰键 / 功能键原样比较。
    function masterHotkeyMatches(e) {
        if (!e || !masterHotkey || !masterHotkey.key) return false;
        const k = masterHotkey.key;
        if (k.length === 1) return String(e.key || '').toLowerCase() === k;
        return e.key === k;
    }

    // 用户自定义「图片地址变换规则」：{ id, label, phase:'hd'|'clean', pattern, flags, replace, enabled, scope, domain }
    // scope='site' 只在本站生效，'global' 全站生效；旧数据无 domain 字段视为 global。
    function normalizeUserUrlRules(raw) {
        const out = [];
        if (!Array.isArray(raw)) return out;
        raw.slice(0, 200).forEach(function (r, i) {
            if (!r || typeof r !== 'object') return;
            const pattern = typeof r.pattern === 'string' ? r.pattern : '';
            if (!pattern) return;
            const flags = (typeof r.flags === 'string' ? r.flags : '').replace(/[^gimsuy]/g, '');
            try { new RegExp(pattern, flags); } catch (e) { return; }   // 编译不过直接丢弃
            out.push({
                id: String(r.id || ('u' + Date.now() + '_' + i)),
                label: String(r.label || '').slice(0, 60),
                phase: r.phase === 'clean' ? 'clean' : 'hd',
                pattern: pattern,
                flags: flags,
                replace: typeof r.replace === 'string' ? r.replace : '',
                enabled: r.enabled !== false,
                scope: r.scope === 'global' ? 'global' : (r.scope === 'site' ? 'site' : (r.domain ? 'site' : 'global')),
                domain: typeof r.domain === 'string' ? r.domain.slice(0, 120) : ''
            });
        });
        return out;
    }

    const defaultConfig = {
        delay: 800,
        scale: 2,
        // ★ 3000（= 配置上限）等效「跟随视口」：预览可用空间 = min(视口-60, 此上限)，
        //   旧默认 1200/980 在宽屏上会把自适应/滚轮预览压得很小（validateConfig 里有存量迁移）。
        maxWidth: 3000,
        maxHeight: 3000,
        minScale: 1.4,
        zoomZIndex: 9999,
        scrollSpeed: 50,
        smallImgThreshold: 280,
        smallImgWidth: 500,
        smallImgHeight: 430,
        avoidClickConflict: true,
        blurDismiss: true,
        wheelZoom: true,
        videoHoverPreview: true,   // ★ 视频悬停预览（悬停视频/视频卡片时静音播放）
        galleryPreload: true,      // ★ 图集邻图预加载（翻页前预热前后张的高清地址；省流量/2G 自动跳过）
        showImageInfo: true,
        autoCropBlackBars: true,   // ★ 自动裁掉图片四周的纯黑边（判定从严，只认整行整列纯黑；暗部画面不裁）
        previewPlacement: 'center', // 显示位置：center=屏幕居中（默认）/ around=原图周围不遮挡
        previewTransition: 'dock',  // 入场动效：dock 从原图弹出（默认）/ spotlight 从原图绽开 / fade 直接淡入
        zoomMode: 'adaptive',
        minOriginalSize: 100,
        rulePackAuto: true,      // 规则包：仅在本地没取到本站规则或超过一周未校验时才后台重校验（失败静默降级到内置/缓存）
        userUrlRules: [],        // 用户自定义的图片地址变换规则（面板里增删改）
        keymap: normalizeKeymap(null)
    };

    const CONFIG_LIMITS = {
        delay: [0, 2000],
        scale: [1, 5],
        maxWidth: [300, 3000],
        maxHeight: [300, 3000],
        minScale: [1, 3],
        scrollSpeed: [5, 50],
        smallImgThreshold: [100, 500],
        smallImgWidth: [300, 1000],
        smallImgHeight: [300, 1000],
        minOriginalSize: [0, 500]
    };

    let config = { ...defaultConfig };
    let isEnabled = true;

    // 最近一次「悬停没触发」的判断，供诊断信息和站点反馈使用。
    // 只记原因/元素标签/时间，不记图片地址、页面内容或任何用户数据。
    let lastHoverMiss = null;
    function noteHoverMiss(reason, target, specific) {
        try {
            const now = Date.now();
            const next = {
                reason: String(reason || ''),
                target: (target && target.tagName) ? String(target.tagName).toLowerCase() : '',
                at: now,
                specific: !!specific
            };
            // 从“这张图为什么没放大”走向面板时，鼠标会扫过空白区域；
            // 不要让泛泛的“没找到图片”覆盖掉 12 秒内更具体的失败原因。
            if (lastHoverMiss && lastHoverMiss.specific && !next.specific && now - lastHoverMiss.at < 12000) return;
            if (lastHoverMiss && lastHoverMiss.reason === next.reason && lastHoverMiss.target === next.target && now - lastHoverMiss.at < 1500) return;
            lastHoverMiss = next;
        } catch (e) { }
    }

    function validateConfig(cfg) {
        const v = { ...cfg };
        for (const [key, [min, max]] of Object.entries(CONFIG_LIMITS)) {
            const val = parseFloat(v[key]);
            v[key] = isNaN(val) ? defaultConfig[key] : Math.max(min, Math.min(max, val));
        }
        v.zoomMode = v.zoomMode === 'fixed' ? 'fixed' : 'adaptive';
        v.blurDismiss = typeof v.blurDismiss === 'boolean' ? v.blurDismiss : true;
        v.videoHoverPreview = typeof v.videoHoverPreview === 'boolean' ? v.videoHoverPreview : true;
        v.galleryPreload = typeof v.galleryPreload === 'boolean' ? v.galleryPreload : true;
        v.autoCropBlackBars = typeof v.autoCropBlackBars === 'boolean' ? v.autoCropBlackBars : true;
        v.previewPlacement = ['center', 'around'].indexOf(v.previewPlacement) >= 0 ? v.previewPlacement : 'center';
        v.previewTransition = ['dock', 'spotlight', 'fade'].indexOf(v.previewTransition) >= 0 ? v.previewTransition : 'dock';
        // ★ 旧默认(1200/980)一次性迁移到「跟随视口」(3000/3000)：老用户存储里存着旧默认值，
        //   不迁移的话改默认不生效。用户手动改成其它值的（含恰好 1200 但 maxHeight 非默认）不动。
        if (v.maxWidth === 1200 && v.maxHeight === 980) { v.maxWidth = 3000; v.maxHeight = 3000; }
        // ★ 5.11.0「太小的图不放大」从「页面显示尺寸」改成「原图像素」，门槛随之从 51 → 100。
        //   老用户存着旧默认 51，不迁移等于新口径形同虚设；手动设过其它值的不动。
        if (v.minOriginalSize === 51) { v.minOriginalSize = 100; }
        v.wheelZoom = typeof v.wheelZoom === 'boolean' ? v.wheelZoom : true;
        v.showImageInfo = typeof v.showImageInfo === 'boolean' ? v.showImageInfo : true;
        v.keymap = normalizeKeymap(v.keymap);
        v.userUrlRules = normalizeUserUrlRules(v.userUrlRules);
        return v;
    }

    function loadConfig() {
        const saved = storageGet(`image_zoom_config_${currentDomain}`);
        if (saved) config = { ...defaultConfig, ...validateConfig(saved) };
        // ★ 键位表以全局键为准（跨网站共享）；全局键还不存在时，把本站旧值迁移上去。
        const gkm = loadGlobalKeymap();
        if (gkm) config.keymap = gkm;
        else saveGlobalKeymap(config.keymap);
    }

    function saveConfig() {
        storageSet(`image_zoom_config_${currentDomain}`, config);
    }

    function loadState() {
        isEnabled = storageGet(`image_zoom_enabled_${currentDomain}`) !== false;
        // ⚠ 不要用「主页禁用」覆盖 isEnabled：那会让面板总开关显示「已关闭」（存储其实是开），
        //   用户会误以为设置没保存、且下次点开关会把 false 真正写进存储。
        //   主页禁用的效果由各功能入口的 `!isEnabled || isHomepageZoomDisabled()` 双检查保证。
    }

    // 主页禁用状态
    function isHomepageDisabled() {
        return storageGet(`image_zoom_homepage_disabled_${currentDomain}`, false);
    }

    function isHomepageZoomDisabled() {
        return isHomepage() && isHomepageDisabled();
    }


    // 配置备份 / 恢复：文件格式 { app, format, scriptVersion, exportedAt, keys: { 键: 值 } }，
    // 只搬运 image_zoom_ 开头的键（含各站配置）+ B 站音量开关。
    const BACKUP_FORMAT_VERSION = 1;
    const BACKUP_KEY_PREFIX = 'image_zoom_';
    const BACKUP_EXTRA_KEYS = ['bilibili_volume_enabled'];

    function isBackupKey(k) {
        return typeof k === 'string' && (k.indexOf(BACKUP_KEY_PREFIX) === 0 || BACKUP_EXTRA_KEYS.indexOf(k) >= 0);
    }

    function collectBackupKeys() {
        const keys = new Set();
        try {
            if (typeof GM_listValues === 'function') {
                (GM_listValues() || []).forEach(k => { if (isBackupKey(k)) keys.add(k); });
            }
        } catch (e) { }
        // 兜底：个别脚本管理器不提供 GM_listValues 时，至少带上全局键与当前站点的键
        if (keys.size === 0) {
            ['image_zoom_custom_rules', 'image_zoom_intro_seen', 'image_zoom_update_seen', 'image_zoom_dock_top', 'image_zoom_keymap_global']
                .concat(BACKUP_EXTRA_KEYS).forEach(k => keys.add(k));
            ['config_', 'enabled_', 'homepage_disabled_'].forEach(suffix => {
                keys.add(BACKUP_KEY_PREFIX + suffix + currentDomain);
            });
        }
        return Array.from(keys);
    }

    function exportConfigToFile() {
        try {
            const data = {};
            collectBackupKeys().forEach(k => {
                try {
                    const v = storageGet(k, undefined);
                    if (v !== undefined) data[k] = v;
                } catch (e) { }
            });
            const payload = {
                app: 'HoverVista',
                format: BACKUP_FORMAT_VERSION,
                scriptVersion: SCRIPT_VERSION,
                exportedAt: new Date().toISOString(),
                keys: data
            };
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'HoverVista-配置备份-' + new Date().toISOString().slice(0, 10) + '.json';
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
            showToast('已导出 ' + Object.keys(data).length + ' 项配置 📦');
        } catch (e) {
            showToast('导出失败：' + ((e && e.message) || e));
        }
    }

    // 把备份内容写回存储。成功返回 { ok, skipped }，失败返回 null（内部已提示）。
    function applyImportedConfig(payload) {
        const data = (payload && (payload.keys || payload.data)) || null;
        if (!data || typeof data !== 'object') { showToast('导入失败：配置内容为空'); return null; }
        let ok = 0, skipped = 0;
        Object.keys(data).forEach(k => {
            if (!isBackupKey(k)) { skipped++; return; }
            try {
                let v = data[k];
                // 站点参数走同一套校验，防止备份里的越界值被原样写回
                if (k.indexOf(BACKUP_KEY_PREFIX + 'config_') === 0 && v && typeof v === 'object') v = validateConfig(v);
                storageSet(k, v);
                ok++;
            } catch (e) { skipped++; }
        });
        if (ok === 0) { showToast('导入失败：没有可识别的配置项'); return null; }
        // 让当前会话立刻用上新配置，而不是等下次刷新
        loadConfig();
        loadHoldTrigger();   // ★ 备份里的「按住键才触发」设置也立刻生效
        loadMasterHotkey();  // ★ 备份里的「总开关快捷键」也立刻生效
        loadState();
        try { bilibiliVolumeModule.setEnabled(storageGet('bilibili_volume_enabled', true)); } catch (e) { }
        return { ok, skipped };
    }

    function importConfigFromFile(file, onDone) {
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { showToast('导入失败：文件超过 5MB'); return; }
        const reader = new FileReader();
        reader.onerror = () => showToast('导入失败：无法读取文件');
        reader.onload = () => {
            let payload = null;
            try { payload = JSON.parse(String(reader.result)); }
            catch (e) { showToast('导入失败：不是有效的 JSON 文件'); return; }
            if (!payload || payload.app !== 'HoverVista') { showToast('导入失败：这不是 HoverVista 的配置文件'); return; }
            if (typeof payload.format === 'number' && payload.format > BACKUP_FORMAT_VERSION) {
                showToast('导入失败：备份来自更新版本，请先升级脚本');
                return;
            }
            const res = applyImportedConfig(payload);
            if (res && typeof onDone === 'function') onDone(res);
        };
        reader.readAsText(file);
    }

    // 本地用户规则包：只读用户选择的 JSON 文件，不联网、不订阅、不自动更新。
    // 规则按 domain 写入各站自己的 image_zoom_config_<domain>，不碰官方规则包。
    const USER_RULE_PACK_MAX_FILE = 2 * 1024 * 1024;
    const USER_RULE_PACK_MAX_RULES = 200;
    const USER_RULE_PACK_MAX_PATTERN = 1000;
    const USER_RULE_PACK_MAX_REPLACE = 500;

    function userRulePackDomain(raw) {
        let d = String(raw || '').trim().toLowerCase();
        d = d.replace(/^https?:\/\//, '').split('/')[0].split(':')[0];
        if (!d || d.length > 120 || d.indexOf('..') >= 0 || !/^[a-z0-9.-]+$/.test(d)) return '';
        return d;
    }

    function userRuleSignature(r) {
        return [r.domain, r.scope, r.phase, r.pattern, r.flags, r.replace].join('\u0001');
    }

    function userRulesFromSiteRule(obj) {
        const out = [];
        ['hd', 'clean'].forEach(function (phase) {
            (Array.isArray(obj[phase]) ? obj[phase] : []).forEach(function (rule) {
                const step = (rule && Array.isArray(rule.steps)) ? rule.steps[0] : null;
                if (!step || !step[0]) return;
                const pattern = String(step[0]);
                const flags = typeof step[1] === 'string' ? step[1] : '';
                const replace = typeof step[2] === 'string' ? step[2] : (typeof step[1] === 'string' ? step[1] : '');
                out.push({
                    domain: obj.domain,
                    scope: 'site',
                    phase: phase,
                    pattern: pattern,
                    flags: flags,
                    replace: replace,
                    label: (rule && (rule.name || rule.label)) || obj.label || ''
                });
            });
        });
        return out;
    }

    function extractUserRulePack(payload) {
        let raw = [];
        if (Array.isArray(payload)) raw = payload;
        else if (payload && payload.kind === 'site-rule') raw = userRulesFromSiteRule(payload);
        else if (payload && Array.isArray(payload.rules)) raw = payload.rules;
        else if (payload && payload.kind === 'user-rule-pack' && Array.isArray(payload.rules)) raw = payload.rules;
        else return { rules: [], skipped: 0, error: '没有找到 rules 数组' };

        const rules = [];
        let skipped = 0;
        raw.slice(0, USER_RULE_PACK_MAX_RULES).forEach(function (r, i) {
            if (!r || typeof r !== 'object') { skipped++; return; }
            const domain = userRulePackDomain(r.domain || (r.scope === 'global' ? '' : currentDomain));
            // 规则包只做按站导入：global 规则涉及跨站存储，不在这个入口里假装支持。
            if (!domain || r.scope === 'global') { skipped++; return; }
            const pattern = typeof r.pattern === 'string' ? r.pattern : '';
            const replace = typeof r.replace === 'string' ? r.replace : '';
            const flags = (typeof r.flags === 'string' ? r.flags : '').replace(/[^gimsuy]/g, '');
            if (!pattern || pattern.length > USER_RULE_PACK_MAX_PATTERN) { skipped++; return; }
            if (replace.length > USER_RULE_PACK_MAX_REPLACE) { skipped++; return; }
            try { new RegExp(pattern, flags); } catch (e) { skipped++; return; }
            rules.push({
                id: 'u' + Date.now() + '_' + i,
                label: String(r.label || r.name || '').slice(0, 60),
                phase: r.phase === 'clean' ? 'clean' : 'hd',
                pattern: pattern,
                flags: flags,
                replace: replace,
                enabled: r.enabled !== false,
                scope: 'site',
                domain: domain
            });
        });
        if (raw.length > USER_RULE_PACK_MAX_RULES) skipped += raw.length - USER_RULE_PACK_MAX_RULES;
        return { rules: rules, skipped: skipped, error: '' };
    }

    // 返回 { imported, skipped, domains }；只写用户规则，不动任何官方数据。
    function applyUserRulePack(rules) {
        const byDomain = new Map();
        rules.forEach(function (r) {
            if (!byDomain.has(r.domain)) byDomain.set(r.domain, []);
            byDomain.get(r.domain).push(r);
        });
        let imported = 0;
        let skipped = 0;
        let domains = 0;
        byDomain.forEach(function (list, domain) {
            const key = 'image_zoom_config_' + domain;
            const existing = storageGet(key, null);
            const base = (existing && typeof existing === 'object') ? existing : {};
            const oldRules = normalizeUserUrlRules(base.userUrlRules || []);
            const seen = new Set(oldRules.map(userRuleSignature));
            const add = [];
            list.forEach(function (r) {
                const sig = userRuleSignature(r);
                if (seen.has(sig)) { skipped++; return; }
                seen.add(sig);
                add.push(r);
            });
            if (!add.length) return;
            const merged = normalizeUserUrlRules(oldRules.concat(add));
            const accepted = Math.max(0, merged.length - oldRules.length);
            imported += accepted;
            skipped += add.length - accepted;
            if (!accepted) return;
            try {
                storageSet(key, Object.assign({}, base, { userUrlRules: merged }));
            } catch (e) {
                imported -= accepted;
                skipped += accepted;
                return;
            }
            domains++;
            if (domain === currentDomain) config.userUrlRules = merged;
        });
        if (byDomain.has(currentDomain)) saveConfig();
        return { imported: imported, skipped: skipped, domains: domains };
    }

    function importUserRulePackFromFile(file, onDone) {
        if (!file) return;
        if (file.size > USER_RULE_PACK_MAX_FILE) { showToast('导入失败：规则包超过 2MB'); return; }
        const reader = new FileReader();
        reader.onerror = () => showToast('导入失败：无法读取文件');
        reader.onload = () => {
            let text = String(reader.result || '');
            if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);   // Windows 记事本可能带 BOM
            let payload = null;
            try { payload = JSON.parse(text); }
            catch (e) { showToast('导入失败：不是有效的 JSON 文件'); return; }
            const parsed = extractUserRulePack(payload);
            if (parsed.error) { showToast('导入失败：' + parsed.error); return; }
            if (!parsed.rules.length) { showToast('导入失败：没有可用的站点规则'); return; }
            const domains = new Set(parsed.rules.map(function (r) { return r.domain; }));
            const msg = '将导入 ' + parsed.rules.length + ' 条规则，涉及 ' + domains.size + ' 个站点'
                + (parsed.skipped ? ('；另有 ' + parsed.skipped + ' 条跳过') : '')
                + '。只写入本地用户规则，不联网、不修改官方规则包。继续？';
            if (typeof confirm === 'function' && !confirm(msg)) return;
            const res = applyUserRulePack(parsed.rules);
            if (typeof onDone === 'function') onDone(res);
        };
        reader.readAsText(file);
    }


    // 2. 触发资格判定：此刻是否样式可见（fade 型轮播的 opacity:0 待播帧在此被拒）。
    function isImgVisibleNow(img) {
        if (!img || !img.isConnected) return false;
        try {
            const cs = window.getComputedStyle(img);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            if (parseFloat(cs.opacity) < 0.05) return false;
            if (typeof img.checkVisibility === 'function' &&
                !img.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
        } catch (e) { }
        return true;
    }

    function isImgClippedAway(img) {
        if (!img || !img.isConnected) return true;
        const ir = img.getBoundingClientRect();
        if (ir.width < 2 || ir.height < 2) return true;
        let node = img.parentElement;
        while (node && node !== document.body) {
            try {
                const cs = getComputedStyle(node);
                const hidden = (v) => v === 'hidden' || v === 'clip';
                if (hidden(cs.overflowX) || hidden(cs.overflowY)) {
                    const nr = node.getBoundingClientRect();
                    if (ir.right <= nr.left || ir.left >= nr.right ||
                        ir.bottom <= nr.top || ir.top >= nr.bottom) {
                        return true;
                    }
                }
            } catch (e) { }
            node = node.parentElement;
        }
        return false;
    }

    function inRect(x, y, r) {
        return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }

    // ★ 5.11.0 可放大尺寸判定：不再只看「页面上显示多大」，而是看「原图有多少像素」。
    //   显示尺寸只留一条很低的门槛（挡按钮上的小图标）；真正决定放不放的是原图长边。
    //   这样「显示 45px、原图 1200px」的缩略图能放大，「60px 头像（原图也 60px）」不会弹出糊图。
    //   原图多大走 currentSourcePixelWidth()：srcset 的 w / x 描述符都换算成文件像素。
    //   图还没加载完（拿不到原图尺寸）时退回旧的「按显示尺寸」判定，宁可漏一次也不乱弹。
    const HV_DISPLAY_MIN = 24;
    function imageFileLongSide(img) {
        if (!img || img.tagName !== 'IMG') return 0;
        const nw = Number(img.naturalWidth) || 0, nh = Number(img.naturalHeight) || 0;
        if (!nw || !nh) return 0;
        let fw = nw;
        try {
            const base = (typeof document !== 'undefined' && document.baseURI) || location.href;
            fw = currentSourcePixelWidth(img, base) || nw;
        } catch (e) { fw = nw; }
        const fh = Math.round(fw * nh / nw);
        return Math.max(fw, fh);
    }

    function isZoomableSize(img, rect) {
        const r = rect || (img && img.getBoundingClientRect ? img.getBoundingClientRect() : null);
        if (!r || r.width < HV_DISPLAY_MIN || r.height < HV_DISPLAY_MIN) return false;
        const limit = Number(config && config.minOriginalSize) || 0;
        if (limit <= 0) return true;
        const px = imageFileLongSide(img);
        if (px > 0) return px >= limit;                       // 知道原图像素：按原图判
        return r.width >= limit && r.height >= limit;         // 还在加载：退回显示尺寸兜底
    }

    // 覆盖物性质判定（只服务触发资格）：
    //   isMenuOverlay = 网站菜单/浮层 → 拦截；isBlankCover = 空白占位层 → 拦截；半透明哑遮罩 → 放行；
    //   canPierceBlocker = 装饰性空覆盖层 → 允许穿透继续找下层图片。

    // 🟡 兼容区：网站浮层/菜单兼容规则，改动需重点测试站点。
    function isMenuOverlay(el) {
        if (!el || el === document.body || el === document.documentElement) return false;

        // ★ el 自身是"空白透明层"时不是菜单：交给 isBlankCover 的规则
        //（pointer 覆盖层/轮播点击区放行），否则会被有背景的祖先连坐误杀
        if (isBlankCover(el)) return false;

        try {
            // 语义明确的 ARIA 浮层结构可以直接拦截。
            // 但 role="dialog" 常被 SPA 用作普通内容包裹层：仅当它确实是"覆盖式"(fixed/absolute)才拦截，
            // 否则会把包住卡片的 dialog 当成阻挡菜单，误杀其中的图片。
            const semLayer = el.closest('[role="menu"],[role="listbox"],[role="combobox"],[role="dialog"]');
            if (semLayer) {
                const srole = semLayer.getAttribute('role');
                if (srole === 'menu' || srole === 'listbox' || srole === 'combobox') return true;
                try {
                    const scs = getComputedStyle(semLayer);
                    if (scs.position === 'fixed' || scs.position === 'absolute') return true;
                } catch (e) { }
            }

            // ★ 向上检查有限层级：很多老式网站的弹窗实际命中的是内部
            // span/div/td，而真正的 fixed + z-index 浮层根节点在更上层。
            // 这样可阻止鼠标穿透弹窗去命中下面的图片。
            let node = el;
            let depth = 0;
            while (node && node !== document.body && node !== document.documentElement && depth < 12) {
                const cs = getComputedStyle(node);
                const positioned = cs.position === 'fixed' || cs.position === 'absolute';
                const zIndex = cs.zIndex !== 'auto' && parseFloat(cs.zIndex) > 0;
                const er = node.getBoundingClientRect();

                if (er.width >= 64 && er.height >= 32 && positioned && zIndex) {
                    const m = cs.backgroundColor.match(/rgba?\(([^)]+)\)/);
                    const alpha = m ? (m[1].split(',').length === 4 ? parseFloat(m[1].split(',')[3]) : 1) : 0;
                    const visibleSurface = alpha > 0.5 || cs.backgroundImage !== 'none';
                    const semanticOverlay = node.matches && node.matches('[role="menu"],[role="listbox"],[role="combobox"],[role="dialog"]');
                    const keywordOverlay = node.matches && node.matches(
                        '[class*="dropdown" i],[class*="menu" i],[class*="popup" i],[class*="popover" i],[class*="subnav" i],' +
                        '[class*="modal" i],[class*="dialog" i],[class*="drawer" i],[class*="sheet" i],' +
                        '[class*="login" i],[class*="signin" i],[class*="sign-in" i],[class*="passport" i],' +
                        '[class*="float" i],[class*="layer" i],[class*="mask" i],[class*="panel" i],[class*="fwin" i]'
                    );

                    // ★ 关键词命中还须节点内有实际 UI 内容：
                    // 弹窗外壳(NGA #fwin_login 内含 form)→拦；空的半透明盖图遮罩→放行走路径C
                    const hasRealContent = node.querySelector
                        ? !!node.querySelector('form,input,select,textarea,button,a') || !!(node.textContent || '').trim()
                        : false;

                    if (visibleSurface || semanticOverlay || (keywordOverlay && hasRealContent)) return true;
                }
                node = node.parentElement;
                depth++;
            }
        } catch (e) { }
        return false;
    }

    function isBlankCover(el) {
        if (!el || el === document.body || el === document.documentElement) return false;
        try {
            const cs = getComputedStyle(el);

            // 必须完全不可见：无背景色/图、无边框、无阴影
            const bgT = cs.backgroundColor === 'transparent' ||
                cs.backgroundColor === 'rgba(0, 0, 0, 0)' ||
                /rgba\([^)]*,\s*0\)\s*$/.test(cs.backgroundColor);
            const invisible = bgT && cs.backgroundImage === 'none' &&
                parseFloat(cs.borderTopWidth) === 0 && cs.boxShadow === 'none';
            if (!invisible) return false;

            // 必须无内容：无文字、无任何媒体/交互子元素
            if (el.textContent && el.textContent.trim() !== '') return false;
            if (el.querySelector('img, svg, video, canvas, iframe, button, a, input, select, textarea')) return false;

            // ★ pointer 光标的透明层放行（轮播换页点击区多是这种，避免误杀）
            if (cs.cursor === 'pointer') return false;

            // ★ 轮播/滑块容器内的透明层一律放行
            if (el.closest('[class*="carousel"],[class*="slider"],[class*="swiper"],[class*="gallery"],[class*="slick"]')) return false;

            return true;
        } catch (e) { return false; }
    }

    function isHoverBlocker(el) {
        return isMenuOverlay(el) || isBlankCover(el);
    }

    // 装饰性空覆盖层判定：无文字、无媒体/交互子元素（典型：盖在图片上的点击层 / 渐变浮层 / 空占位 div）。
    function isDecorativeCover(el) {
        if (!el || !el.querySelector) return false;
        try {
            if ((el.textContent || '').trim() !== '') return false;
            if (el.querySelector('img,svg,video,canvas,iframe,button,a,input,select,textarea,form,[role="button"],[role="link"]')) return false;
            return true;
        } catch (e) { return false; }
    }

    // ★ 是否允许"穿透"该拦截层继续找图：
    // 装饰性空层、且不在"覆盖式"语义浮层（菜单/弹窗/对话框，position:fixed/absolute）内 → 放行；
    // 真实菜单/弹窗即便内部为空也仍然拦截，避免悬停穿透浮层。
    function canPierceBlocker(el) {
        if (!isDecorativeCover(el)) return false;
        // ★ 仅对"覆盖式"的语义浮层拒绝穿透。
        // 若对任意 role=dialog/aria-modal 祖先都拒绝，被 dialog 包住的卡片会让覆盖层永远无法穿透。
        const sem = el.closest && el.closest('[role="menu"],[role="listbox"],[role="combobox"],[role="dialog"],[aria-modal="true"]');
        if (sem) {
            try {
                const cs = getComputedStyle(sem);
                if (cs.position === 'fixed' || cs.position === 'absolute') return false;
            } catch (e) { return false; }
        }
        return true;
    }

    // ★ 图片自身的卡片覆盖层判定：网站常把「悬停才出现的按钮层/蒙层」盖在图片上（如卡片 .card-modal）。
    // 该层与光标下的图片同属一个 <a>、且图片矩形基本被它覆盖、非 fixed 覆盖式浮层 ⇒ 允许穿透继续找图；
    // 真弹窗/菜单通常不在图片所属 <a> 内、或为 fixed 定位 ⇒ 仍按拦截处理。
    function isImgCardCover(el, x, y) {
        if (!el || !el.getBoundingClientRect || !el.closest) return false;
        try {
            if (getComputedStyle(el).position === 'fixed') return false;
            const anchor = el.closest('a');
            // 5.11.0：没有被 <a> 包住的卡片（div 卡片 + JS 点击）也纳入，按「装饰性蒙层」从严判定
            if (!anchor) return isDecorativeCardCover(el, x, y);
            let img = null;
            for (const cand of anchor.querySelectorAll('img')) {
                if (cand.closest && cand.closest('.image-zoom-container')) continue;
                if (!isImgVisibleNow(cand)) continue;
                if (inRect(x, y, cand.getBoundingClientRect())) { img = cand; break; }
            }
            if (!img) return false;
            const r = el.getBoundingClientRect(), ir = img.getBoundingClientRect();
            if (ir.width <= 0 || ir.height <= 0) return false;
            const ow = Math.max(0, Math.min(r.right, ir.right) - Math.max(r.left, ir.left));
            const oh = Math.max(0, Math.min(r.bottom, ir.bottom) - Math.max(r.top, ir.top));
            return (ow * oh) >= 0.8 * ir.width * ir.height;
        } catch (e) { return false; }
    }

    // ★ 5.11.0 装饰性卡片蒙层：缩略图上那类「渐变压暗层 / 播放按钮层 / 角标」，没有 <a> 包着，
    //   改动前会被当成「页面遮罩」一票否决，整张卡都放不大。
    //   这里从严放行：非 fixed、面积不超过半屏、不超过图片的 1.4 倍、几乎正好贴在这张图上，
    //   层里只有一个播放图标或很短的一句标签。
    //   带按钮/链接/表单的层、整块内容区压暗的大蒙层、fixed 全屏遮罩仍然拦截。
    const HV_CARD_COVER_MAX_IMG = 24, HV_CARD_COVER_HOPS = 3, HV_CARD_COVER_MAX_LABEL = 24;
    function isDecorativeCardCover(el, x, y) {
        if (!el || !el.parentElement) return false;
        try {
            // 短标签（「1/5」「播放」「广告」）不改变「这层贴在缩略图上」的事实；长文本是内容层，仍算遮挡
            const label = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (label.length > HV_CARD_COVER_MAX_LABEL) return false;
            // 播放按钮多用纯 svg，故放行 svg；视频/画布/表单/链接按钮仍然算「真交互」
            if (el.querySelector && el.querySelector(
                'button,a,input,select,textarea,form,video,canvas,iframe,[role="button"],[role="link"],[role="menuitem"]'
            )) return false;
            const r = el.getBoundingClientRect();
            if (!r || r.width <= 0 || r.height <= 0) return false;
            const area = r.width * r.height;
            if (area > window.innerWidth * window.innerHeight * 0.5) return false;
            let wrap = el.parentElement, hops = 0;
            while (wrap && wrap !== document.body && hops < HV_CARD_COVER_HOPS) {
                const imgs = wrap.querySelectorAll('img');
                const limit = Math.min(imgs.length, HV_CARD_COVER_MAX_IMG);
                for (let i = 0; i < limit; i++) {
                    const im = imgs[i];
                    if (!im || (im.closest && im.closest('.image-zoom-container'))) continue;
                    const ir = im.getBoundingClientRect();
                    if (!isZoomableSize(im, ir)) continue;
                    if (!inRect(x, y, ir)) continue;
                    if (!isImgVisibleNow(im)) continue;
                    const ow = Math.max(0, Math.min(r.right, ir.right) - Math.max(r.left, ir.left));
                    const oh = Math.max(0, Math.min(r.bottom, ir.bottom) - Math.max(r.top, ir.top));
                    if ((ow * oh) < 0.9 * ir.width * ir.height) continue;   // 没盖住这张图
                    if (area > ir.width * ir.height * 1.4) continue;        // 比图片大太多：整块蒙层
                    return true;
                }
                wrap = wrap.parentElement;
                hops++;
            }
            return false;
        } catch (e) { return false; }
    }

    // ★ 细长条幅判定：超宽横幅 / 超窄竖条（长宽比极端、短边又很薄）。
    // 这类图放大后只是把整条等比拉伸，既看不到更多细节、也没有浏览价值 ⇒ 不触发预览。
    // 仅按「显示尺寸」判定；长截图（窄边很宽）与普通全景（比值不大）都不受影响。
    const STRIP_MIN_RATIO = 8, STRIP_MAX_SHORT = 200;
    function isStripLikeImg(img) {
        if (!img || !img.getBoundingClientRect) return false;
        const r = img.getBoundingClientRect();
        const short = Math.min(r.width, r.height);
        if (short <= 0) return false;
        return short <= STRIP_MAX_SHORT && Math.max(r.width, r.height) / short >= STRIP_MIN_RATIO;
    }

    // 实时资格：连接 + 样式可见 + 未被裁出可视区 + 尺寸达标 + 鼠标在实时矩形内
    // 祖先锚（遮罩盖图场景）：面积 ≤ 图片 8 倍、光标距图片矩形 ≤ 120px
    function canTriggerNow(img, x, y) {
        if (!isImgVisibleNow(img)) return null;
        const r = img.getBoundingClientRect();
        if (!isZoomableSize(img, r)) return null;
        if (isStripLikeImg(img)) return null;

        if (inRect(x, y, r)) {
            return isImgClippedAway(img) ? null : img;
        }

        const PROXIMITY = 120;
        const imgArea = r.width * r.height;
        const nearImg = (rect) => x >= rect.left - PROXIMITY && x <= rect.right + PROXIMITY &&
            y >= rect.top - PROXIMITY && y <= rect.bottom + PROXIMITY;

        let node = img.parentElement;
        while (node && node !== document.body) {
            if (node.closest && node.closest('.image-zoom-container')) break;
            const nr = node.getBoundingClientRect();
            const nArea = nr.width * nr.height;
            if (inRect(x, y, nr) && nearImg(nr) && nArea <= imgArea * 8 &&
                nr.width < window.innerWidth * 0.9 && nr.height < window.innerHeight * 0.9) {
                return isImgClippedAway(img) ? null : node;
            }
            node = node.parentElement;
        }
        return null;
    }

    const COMMON_SELECTORS = [
        '[onclick*="zoom"]', '[onclick*="lightbox"]', '[onclick*="gallery"]', '[onclick*="preview"]',
        '[data-action*="zoom"]', '[data-lightbox]', '[data-gallery]', '[data-fancybox]',
        '.zoomable', '.lightbox', '.gallery-item', '.fancybox', '.stretched-link'
    ];

    function checkImageClickBehavior(img) {
        for (const selector of COMMON_SELECTORS) if (img.matches(selector)) return true;
        let parent = img.parentElement;
        while (parent && parent !== document.body) {
            const cls = (typeof parent.className === 'string' ? parent.className : (parent.getAttribute('class') || '')) || '';
            const pid = parent.id || '';
            if (/zoom|lightbox|gallery|fancybox|stretched-link/.test(cls) || /zoom|lightbox|gallery|fancybox/.test(pid)) return true;
            parent = parent.parentElement;
        }
        return false;
    }

    function isValidImage(img) {
        if (!img || img.tagName !== 'IMG' || !img.parentNode) return false;
        if (img.getClientRects().length === 0) return false;
        const style = window.getComputedStyle(img);
        if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) < 0.05) return false;
        // ★ 优先 currentSrc：图片同时有 srcset 时，浏览器实际加载并渲染的是 currentSrc，
        // 而 src 可能是个从未被加载、甚至根本不是图片的兜底地址（用 src 会误判为无效图）。
        const src = img.currentSrc || img.src;
        if (!src || src.trim() === '') return false;
        // data: URI：允许真实内联图片（data:image/*，含 SVG），仅拦截非图片 data: 与 1×1 占位/跟踪像素。
        if (src.startsWith('data:')) {
            if (!/^data:image\//i.test(src)) return false;                                     // 非图片 data: 一律拦截
            if (img.complete && img.naturalWidth <= 1 && img.naturalHeight <= 1) return false; // 1×1 占位/跟踪像素
        } else if (src.includes('placeholder')) {
            return false;
        }
        // 真实像素 ≤1×1 一律拦截（1×1 占位/跟踪像素被 CSS 撑大会渲染成空白/纯色块）。
        // ⚠ 必须 naturalWidth > 0：naturalWidth===0 是未加载/失败，要留给后面的 GM 抓取救回逻辑。
        if (img.complete && img.naturalWidth > 0 && img.naturalWidth <= 1 && img.naturalHeight <= 1) return false;
        // 真实 <img> 带 background-image 作模糊/占位底图时，只要自身有真实 src、已加载且尺寸有效仍视为有效图片。
        // 缩略图自身加载失败（防盗链/死链/加载中）不在此拦截，交给 onerror 的 GM 抓取救回。
        if (/^(?:javascript:|#)/i.test(src)) return false;
        const rect = img.getBoundingClientRect();
        return !(rect.width < 10 || rect.height < 10);
    }


    // 3. 图片处理工具
    // URL 变换规则表（表驱动）：{ id, name, match, loop, steps: [[正则, 替换串], ...] }
    //   match —— 命中条件（null 表示兜底）；loop —— 反复执行整组直到不再变化；steps —— 按序执行。
    // 阿里系 CDN（alicdn）缩略图后缀：把「xxx.jpg_580x580q90.jpg_.webp」还原回「xxx.jpg」。
    // 净化链（背景图地址）与升级链（高清还原）共用同一组步骤 —— 两处各写一份必然漂移。
    const ALICDN_SUFFIX_STEPS = [
        [/(_!![\w\-.,]+?\.(?:jpg|jpeg|png|webp))_[\w.\-]+$/i, '$1'],
        [/\.(jpg|jpeg|png|webp)_[\w.]+$/i, '.$1'],
        [/_\.(webp|jpg|jpeg|png)$/i, '']
    ];

    const URL_RULES = [
        {
            id: 'alicdn',
            name: '阿里系 CDN 缩略图后缀',
            match: /alicdn\.com/i,
            loop: true,
            steps: ALICDN_SUFFIX_STEPS
        },
        {
            id: 'generic',
            name: '通用缩略图后缀',
            match: null,   // 兜底
            loop: true,
            steps: [
                [/![\w\-]+$/i, ''],
                [/_\d+x\d+(q\d+)?\.(jpg|jpeg|png|webp)(\.\w+)?$/i, ''],
                [/\.(jpg|jpeg|png|webp)_[\w.]+$/i, '.$1'],
                [/_\.(webp|jpg|jpeg|png)$/i, ''],
                [/\.webp$/i, '.jpg']
            ]
        }
    ];

    // 高清升级流水线：按顺序全跑（不是命中即停）
    const HD_UPGRADE_RULES = [
        {
            id: 'sized-dir',
            name: '尺寸目录 /s{宽}x{高}_',
            match: null, loop: false,
            steps: [[/\/s\d+x\d+_/g, '/']]
        },
        {
            id: 'avif',
            name: 'avif 后缀回落',
            match: null, loop: false,
            steps: [[/\.avif$/i, '']]
        },
        {
            id: 'remote-thumb',
            name: 'remote/thumb 缩略路径',
            match: null, loop: false,
            steps: [[/\/remote\/thumb\/\d+x\d+\//, '/']]
        },
        {
            // 阿里系 CDN（淘宝 / 天猫 / 1688 / 阿里图床）：缩略档位写在「_580x580q90.jpg_.webp」这类后缀里，
            // 既不是 /s{N}x{N}_ 目录式、也不在 SIZE_FAMILIES 的尺寸指令家族里 —— 去掉后缀即还原成原图。
            id: 'alicdn-orig',
            name: '阿里系 CDN 缩略图后缀',
            match: /alicdn\.com/i,
            loop: true,
            steps: ALICDN_SUFFIX_STEPS
        },
        {
            // 京东：请求与预览框上限一致的 CDN 缩放档（s1200x1200，无水印）；CDN 不会放大超原图。
            id: 'jd-s9999',
            name: '京东原图 s1200',
            match: /360buyimg\.com/,
            loop: false,
            steps: [[/^(\/\/[^/]+\/|[a-z][a-z0-9+.-]*:\/\/[^/]+\/).*?(jfs\/|g\d+\/)/i, '$1n1/s1200x1200_$2']]
        }
    ];

    // 执行单条规则（含 loop 收敛）。lastRewrite 记录最近一次「规则真的改写了地址」，供面板展示是否生效。
    // 安全闸：URL 规则不得「凭空引入」去水印/免费原图标记。站点自己提供的授权地址
    // （source 规则）原样含这些标记时不受影响；只有规则把缩略图改写成 nowater 才拦下。
    // ★ 只约束官方来源（pack / builtin）；用户自己写/导入的规则不在这里做内容审查。
    const WATERMARK_BYPASS_TOKENS = /(?:nowater|no_water|watermark[-_]?free)/i;
    let lastRuleHit = null;

    function applyUrlRule(url, rule, record) {
        let u = url, prev;
        do {
            prev = u;
            for (let i = 0; i < rule.steps.length; i++) {
                u = u.replace(rule.steps[i][0], rule.steps[i][1]);
            }
        } while (rule.loop && u !== prev);
        if (rule.origin !== 'user' && u !== url && !WATERMARK_BYPASS_TOKENS.test(url) && WATERMARK_BYPASS_TOKENS.test(u)) {
            u = url;
        }
        if (record && u !== url) {
            lastRuleHit = { id: rule.id, name: rule.name, from: url, to: u, at: Date.now() };
        }
        return u;
    }

    // 命中即停：取第一条 match 为 null 或能命中的规则（URL_RULES 语义）
    function applyFirstMatchedRule(url, rules, record) {
        for (let i = 0; i < rules.length; i++) {
            if (!rules[i].match || rules[i].match.test(url)) return applyUrlRule(url, rules[i], record);
        }
        return url;
    }

    // 顺序全跑：每条规则各自判断是否命中（HD_UPGRADE_RULES 语义）
    function applyUrlPipeline(url, rules, record) {
        let u = url;
        for (let i = 0; i < rules.length; i++) {
            const r = rules[i];
            if (r.match && !r.match.test(u)) continue;
            u = applyUrlRule(u, r, record);
        }
        return u;
    }

    // ★ 实际生效的规则表：默认＝内置；规则包加载后替换为「规则包规则（站专属，优先）+ 内置规则」
    let activeHdRules = HD_UPGRADE_RULES;
    let activeCleanRules = URL_RULES;
    // 原图来源规则：由规则包 source 提供；没有可用 source 时用首期内置声明兜底。
    let activeSourceRules = [];

    // 高清升级入口：等价于旧的「s尺寸目录 → 去 avif → remote/thumb」三步链
    function upgradeImgUrl(url) {
        if (!url) return url;
        return applyUrlPipeline(url, activeHdRules, true);   // record=true：真实解析才记「最近命中」
    }

    // 防盗链绕过：直连失败时用 GM_xmlhttpRequest 以脚本身份抓取（不受页面 Referer 限制），
    // 转 blob URL 交给 <img> 显示；带 LRU 缓存与静默回退（失败保持源图）。
    const BLOB_URL_CACHE = new Map();      // 原始 URL → blob URL
    const BLOB_CACHE_MAX = 24;

    function releaseBlobUrl(blobUrl) {
        if (!blobUrl) return;
        try { URL.revokeObjectURL(blobUrl); } catch (e) { }
        for (const [k, v] of BLOB_URL_CACHE) { if (v === blobUrl) { BLOB_URL_CACHE.delete(k); break; } }
    }

    function gmFetchBlobUrl(url) {
        return new Promise((resolve, reject) => {
            if (!url) return reject(new Error('empty url'));
            const hit = BLOB_URL_CACHE.get(url);
            if (hit) return resolve(hit);
            if (typeof GM_xmlhttpRequest !== 'function') return reject(new Error('GM_xmlhttpRequest unavailable'));
            GM_xmlhttpRequest({
                method: 'GET',
                url: url,
                responseType: 'blob',
                timeout: 15000,
                onload: (res) => {
                    try {
                        if (res.status >= 400 || !res.response) return reject(new Error('http ' + res.status));
                        const blobUrl = URL.createObjectURL(res.response);
                        if (BLOB_URL_CACHE.size >= BLOB_CACHE_MAX) {
                            const oldestKey = BLOB_URL_CACHE.keys().next().value;
                            const oldestVal = BLOB_URL_CACHE.get(oldestKey);
                            try { URL.revokeObjectURL(oldestVal); } catch (e) { }
                            BLOB_URL_CACHE.delete(oldestKey);
                        }
                        BLOB_URL_CACHE.set(url, blobUrl);
                        resolve(blobUrl);
                    } catch (e) { reject(e); }
                },
                onerror: () => reject(new Error('gm fetch error')),
                ontimeout: () => reject(new Error('gm fetch timeout'))
            });
        });
    }

    // 智能高清升级器：生成多个候选 → 并行探测真实像素 → 选「够用且最小」的那张（都够不上用最大）。
    const HD_MAX_CANDIDATES = 4;

    // 尺寸档位家族表：h = 读出当前档位，b = 按目标档位改写，g = 可选的「能否安全展开」闸门。
    // 新增家族只加一行；写错也不会污染预览——每个变体都要经过真实探测，加载失败直接丢弃。
    // ⚠ g 闸门防的是「改出来的 URL 比例与原图不同」→ 会让预览显示变形图，比不升级更糟：
    //   ① 只带宽或只带高的查询参数：另一个维度不能被同时指定，否则只改一个就变了比例
    //   ② _NNNxNNN.ext：只有本来就是正方形（两维相等）才能等比放大
    const SIZE_FAMILIES = [
        { h: /\/s(\d+)x\d+_/i, b: (u, t) => u.replace(/\/s\d+x\d+_/i, '/s' + t + 'x' + t + '_') },
        { h: /[?&](?:w|width)=(\d+)/i, g: (u) => !/[?&](?:h|height)=/i.test(u), b: (u, t) => u.replace(/([?&](?:w|width)=)\d+/i, (m0, p1) => p1 + t) },
        { h: /[?&](?:h|height)=(\d+)/i, g: (u) => !/[?&](?:w|width)=/i.test(u), b: (u, t) => u.replace(/([?&](?:h|height)=)\d+/i, (m0, p1) => p1 + t) },
        { h: /_(\d+)w\./i, b: (u, t) => u.replace(/_\d+w\./i, '_' + t + 'w.') },
        { h: /_(\d+)h\./i, b: (u, t) => u.replace(/_\d+h\./i, '_' + t + 'h.') },
        { h: /_(\d+)x(\d+)\.(jpe?g|png|webp)/i, g: (u, m) => m[1] === m[2], b: (u, t) => u.replace(/_(\d+)x(\d+)\.(jpe?g|png|webp)/i, (m0, p1, p2, p3) => '_' + t + 'x' + t + '.' + p3) },
        { h: /[?&#\/,]imageView2?\/[^"'\s]*?\/w\/(\d+)/i, b: (u, t) => u.replace(/(\/w\/)\d+/i, (m0, p1) => p1 + t) },
        { h: /[?&#,\/]w_(\d+)/i, b: (u, t) => u.replace(/([?&#,\/]w_)\d+/i, (m0, p1) => p1 + t) }
    ];

    // 命中第一个家族；命中但闸门不放行时返回 null（视作「这张图的尺寸指令不可安全展开」）
    function sizeFamilyMatch(url) {
        for (let i = 0; i < SIZE_FAMILIES.length; i++) {
            const fam = SIZE_FAMILIES[i];
            const m = url.match(fam.h);
            if (!m) continue;
            if (fam.g && !fam.g(url, m)) return null;
            return { fam: fam, m: m };
        }
        return null;
    }

    // 从 URL 的尺寸指令读出「当前档位」；读不到 / 不可安全展开则返回 0
    function sizeHintOf(url) {
        const hit = sizeFamilyMatch(url);
        if (!hit) return 0;
        const n = parseInt(hit.m[1], 10);
        return isNaN(n) ? 0 : n;
    }

    // 按命中的家族逐级展开更大档位（1200 → 1600 → 2400，只取大于当前档位的）
    function buildSizeVariants(url) {
        const hit = sizeFamilyMatch(url);
        if (!hit) return [];
        const hint = parseInt(hit.m[1], 10);
        if (!(hint > 0)) return [];
        const tiers = [];
        [1200, 1600, 2400].forEach((t) => { if (t > hint) tiers.push(t); });
        if (!tiers.length) return [];
        const out = [];
        for (let j = 0; j < tiers.length; j++) {
            let v = url;
            try { v = hit.fam.b(url, tiers[j]); } catch (e) { continue; }
            if (v && v !== url && out.indexOf(v) < 0) out.push(v);
        }
        return out;
    }

    // 候选分两类：
    //   primary  —— 规则链各步的结果（人工/规则包策展出来的地址）
    //   variants —— 从 URL 里的尺寸指令推出来的更大档位（给「没有规则」或「规则结果不可用」时兜底）
    function buildHdCandidates(url) {
        const primary = [], variants = [];
        const pushTo = (arr) => (u) => {
            if (u && u !== url && arr.indexOf(u) < 0 && arr.length < HD_MAX_CANDIDATES) arr.push(u);
        };
        const pushP = pushTo(primary), pushV = pushTo(variants);
        let u = url;
        for (let i = 0; i < activeHdRules.length; i++) {
            const r = activeHdRules[i];
            if (r.match && !r.match.test(u)) continue;
            let nu = u;
            try { nu = applyUrlRule(u, r, false); } catch (e) { continue; }
            if (nu !== u) { u = nu; pushP(u); }
        }
        buildSizeVariants(url).forEach(function (v) { pushV(v); });
        return { primary: primary, variants: variants };
    }

    // ── 起点候选扩展：站点自己声明的「更大图」 ──
    // currentSrc 只是浏览器按视口/DPR 选中的适配档；响应式站点的 srcset 里往往还留着更大档位，
    // 相册/论坛/图床站则常把原图直接写在 data-* 属性里。两者都比「盲猜尺寸变体」更可信。
    // ⚠ 只进备选池（hdExtra）参与探测，绝不改 fallbackSrc —— 首屏预览必须用一定显示得出来的地址。
    const LAZY_SRC_ATTRS = [
        // 高置信度：这些属性在相册/论坛/图床站里普遍直接写着「原图」
        'data-original', 'data-origin', 'data-actualsrc', 'data-echo', 'data-url',
        'data-big', 'data-large', 'data-hi-res', 'data-hires', 'data-full',
        'data-zoom-image', 'data-image',
        // 中置信度：懒加载占位/备用源，常与 currentSrc 相同（相同即被去重丢弃）
        'data-src', 'data-lazy', 'data-lazy-src', 'data-srcset'
    ];

    function absUrl(u, base) {
        if (!u) return '';
        if (/^https?:/i.test(u)) return u;
        if (/^(?:data|blob|javascript|#)/i.test(u)) return '';
        try { return new URL(u, base || location.href).href; } catch (e) { return ''; }
    }

    // 解析 srcset → [{u, w, x}]（w/x 为描述符数值，缺失为 0）
    function parseSrcset(srcset, base) {
        if (!srcset || typeof srcset !== 'string') return [];
        const list = [];
        srcset.split(',').forEach(function (part) {
            const sp = String(part).trim().split(/\s+/);
            if (!sp[0]) return;
            const u = absUrl(sp[0], base);
            if (!u) return;
            const d = sp[1] || '', mw = /^(\d+)w$/i.exec(d), mx = /^([\d.]+)x$/i.exec(d);
            list.push({ u: u, w: mw ? (parseInt(mw[1], 10) || 0) : 0, x: mx ? (parseFloat(mx[1]) || 0) : 0 });
        });
        return list;
    }

    // 「当前这张图在文件层面的像素宽」——用来判断候选是不是真的更大。
    // ⚠ 不能直接拿 img.naturalWidth 当文件像素宽：图片经 srcset 选中时浏览器会按密度校正，
    //   naturalWidth 返回的是 CSS 像素（≈ sizes 值），跟 srcset 的 w 描述符不是同一个量纲。
    //   两者差一个密度系数，直接拿 naturalWidth 与 w 描述符比较会恒错。
    function currentSourcePixelWidth(img, base) {
        const cur = img.currentSrc || img.src || '';
        const nw = img.naturalWidth || 0;
        const sets = [];
        try {
            const pic = img.closest ? img.closest('picture') : null;
            if (pic) Array.prototype.forEach.call(pic.querySelectorAll('source[srcset]'), function (s) { sets.push(s.getAttribute('srcset')); });
        } catch (e) { }
        try { sets.push(img.getAttribute('srcset')); } catch (e) { }
        for (let i = 0; i < sets.length; i++) {
            const entries = parseSrcset(sets[i], base);
            for (let j = 0; j < entries.length; j++) {
                if (entries[j].u !== cur) continue;
                if (entries[j].w > 0) return entries[j].w;              // w 描述符就是文件像素宽
                if (entries[j].x > 0 && nw > 0) return Math.round(nw * entries[j].x);  // x 描述符：density = x
            }
        }
        return nw;   // 无 srcset 时 naturalWidth 即文件像素宽
    }

    // 从属性原文里取出 URL 值；纯数据变换，便于单测。
    function extractDeclarativeValue(raw, rule, base) {
        if (!raw || typeof raw !== 'string' || raw.length > rule.maxLength) return '';
        let val = raw.trim();
        if (!val) return '';
        if (rule.type === 'json') {
            let obj;
            try { obj = JSON.parse(val); } catch (e) { return ''; }
            const keys = rule.path.split('.');
            let cur = obj;
            for (let k = 0; k < keys.length; k++) {
                if (cur == null || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, keys[k])) { cur = null; break; }
                cur = cur[keys[k]];
            }
            if (typeof cur !== 'string' && typeof cur !== 'number') return '';
            val = String(cur).trim();
        } else if (rule.type === 'urlParam') {
            let u;
            try { u = new URL(val, base); } catch (e) { return ''; }
            val = String(u.searchParams.get(rule.param || rule.name) || '').trim();
            for (let d = 0; d < rule.decode && val && !/^https?:\/\//i.test(val); d++) {
                try {
                    const next = decodeURIComponent(val);
                    if (next === val) break;
                    val = next;
                } catch (e) { break; }
            }
        }
        return (val && val.length <= rule.maxLength) ? val : '';
    }

    // 声明式原图来源：按 source 规则读当前图片（或最近祖先）的属性。
    // 只返回候选，不改变 fallbackSrc；调用方会把结果放进高清候选池，失败自然保持缩略图。
    function collectDeclarativeSources(img) {
        if (!img || !activeSourceRules.length) return [];
        const base = (img.ownerDocument && img.ownerDocument.baseURI) || location.href;
        const current = img.currentSrc || img.src || '';
        const out = [], seen = new Set();
        for (let i = 0; i < activeSourceRules.length; i++) {
            const r = activeSourceRules[i];
            if (!r || r.enabled === false) continue;
            let el = null;
            try {
                if (r.target && !img.matches(r.target)) continue;
                if (r.scope === 'self') {
                    el = img.matches(r.selector) ? img : null;
                } else if (r.scope === 'document') {
                    const doc = img.ownerDocument || document;
                    el = doc.querySelector(r.selector);
                } else {
                    el = img.closest ? img.closest(r.selector) : null;
                }
            } catch (e) { continue; }
            if (!el) continue;
            let raw = null;
            try { raw = el.getAttribute(r.attr); } catch (e) { raw = null; }
            // <input hidden> 的原图字段常由脚本写 value 属性；attribute 为空时补读 property。
            if ((raw === null || raw === '') && r.attr === 'value' && 'value' in el) {
                try { raw = el.value; } catch (e) { }
            }
            let val = '';
            try { val = extractDeclarativeValue(raw, r, base); } catch (e) { val = ''; }
            if (!val) continue;
            const abs = absUrl(val, base);
            if (!abs || abs === current || seen.has(abs)) continue;
            let protocol = '';
            try { protocol = new URL(abs).protocol; } catch (e) { continue; }
            if (protocol !== 'http:' && protocol !== 'https:') continue;
            seen.add(abs);
            out.push(abs);
        }
        return out;
    }

    // srcset 候选 → 按推定像素宽从大到小。已知源图文件像素宽 srcPx 时，丢掉 w 更小的档位：
    // 换上比源图还小的图只会更模糊，属于负升级 —— 宁可没有候选，也不要倒退。
    // x 描述符量纲依赖 sizes，无法与 srcPx 可靠比较，只参与排序、不做丢弃。
    function pickLargestSrcset(srcset, base, srcPx) {
        const entries = parseSrcset(srcset, base);
        const scored = [];
        for (let i = 0; i < entries.length; i++) {
            const e = entries[i];
            if (srcPx > 0 && e.w > 0 && e.w < srcPx) continue;
            scored.push({ u: e.u, px: e.w > 0 ? e.w : (e.x > 0 ? Math.round(e.x * 1000) : 0) });
        }
        scored.sort(function (a, b) { return b.px - a.px; });
        return scored.map(function (e) { return e.u; });
    }

    // 收集「这张 <img> 背后可能存在的更大图」：data-* 原图 → <picture><source srcset> → <img srcset>
    function collectElementSources(img, limit) {
        const out = [];
        const max = Math.max(1, limit || HD_MAX_CANDIDATES);
        const base = (img.ownerDocument && img.ownerDocument.baseURI) || location.href;
        const cur = img.currentSrc || img.src || '';
        const srcPx = currentSourcePixelWidth(img, base);   // 源图文件像素宽：挡掉「换上更小的图」这种负升级
        const push = function (u) {
            if (!u || u === cur || out.length >= max || out.indexOf(u) >= 0) return false;
            out.push(u);
            return true;
        };
        const addSrcset = function (ss, cap) {
            const list = pickLargestSrcset(ss, base, srcPx);
            let n = 0;
            for (let i = 0; i < list.length && n < cap && out.length < max; i++) if (push(list[i])) n++;
        };
        // 0) 声明式 source 规则：站点自己暴露的原图字段，置信度高于 data-* 猜测和尺寸变体。
        try {
            const declared = collectDeclarativeSources(img);
            for (let i = 0; i < declared.length && out.length < max; i++) push(declared[i]);
        } catch (e) { }
        // 1) 缩略图外面套着链接、链接指向另一张图 —— 老式「点小图看大图」画廊（GreasyFork 的
        //    用户截图、论坛附件、博客图集、维基文件页都是这套）：那个地址通常就是原图，
        //    比任何尺寸变体都可信。只在「链里就这一张图、没有按钮控件、文字不多、地址看着
        //    像图片文件」时采纳；探不通会被候选池自然丢掉，不会换错图。
        try {
            const a = img.closest ? img.closest('a[href]') : null;
            if (a) {
                const rawHref = a.getAttribute('href') || '';
                const href = absUrl(rawHref, base);
                const hrefHint = href ? sizeHintOf(href) : 0;
                // 只认「地址本身像图片文件」的链接（含灯箱类属性/类名），否则整卡链接会把
                // 商品页、文章页也拉进来探一遍 —— 那是白花流量，还容易误判。
                const looksImg = !!href && (
                    /\.(?:jpe?g|png|webp|gif|avif|bmp|svg)(?:[?#]|$)/i.test(href) ||
                    !!(a.matches && a.matches('[data-fancybox],[data-lightbox],.lightbox,.fancybox,.pswp'))
                );
                const onlyImg = a.querySelectorAll('img').length === 1;
                const textLen = (a.textContent || '').replace(/\s+/g, ' ').trim().length;
                const hasUi = !!a.querySelector('button,input,select,textarea');
                const samePage = href.split('#')[0] === String(location.href).split('#')[0];
                // 链接地址自带「比源图更小」的尺寸提示时跳过：那是往小升级，不是原图。
                const shrinking = srcPx > 0 && hrefHint > 0 && hrefHint < srcPx;
                if (looksImg && onlyImg && !hasUi && textLen <= 60 && !samePage && !shrinking) push(href);
            }
        } catch (e) { }
        // 2) 懒加载 / 原图属性（每个属性最多贡献 1 个地址）
        for (let i = 0; i < LAZY_SRC_ATTRS.length && out.length < max; i++) {
            let v = null;
            try { v = img.getAttribute(LAZY_SRC_ATTRS[i]); } catch (e) { continue; }
            if (!v) continue;
            // 有的站把整串 srcset 塞进 data-src
            if (/,/.test(v) && /\s\d+[wx]\b/i.test(v)) { addSrcset(v, 2); continue; }
            // ★ 反负升级：单 URL 属性没有 srcset 那样的 w 描述符可比，但有些站把尺寸档直接写进了
            //   URL（sizeHintOf 可读）。读得出档位且比源图还小 → 直接丢，连探测请求都省了。
            const one = absUrl(String(v).trim().split(/\s+/)[0], base);
            const hint = one ? sizeHintOf(one) : 0;
            if (srcPx > 0 && hint > 0 && hint < srcPx) continue;
            push(one);
        }
        // 3) <picture> 里的 <source srcset>（站点为不同条件准备的替代源）
        try {
            const pic = img.closest ? img.closest('picture') : null;
            if (pic) {
                const sources = pic.querySelectorAll('source[srcset]');
                for (let i = 0; i < sources.length && out.length < max; i++) addSrcset(sources[i].getAttribute('srcset'), 2);
            }
        } catch (e) { }
        // 4) <img> 自身 srcset
        try { addSrcset(img.getAttribute('srcset'), 2); } catch (e) { }
        return out;
    }

    // ── 图集邻图预加载 ──
    // 翻图集时的体感瓶颈是「下一张还没下载」。预览激活后静默把前后 N 张的「高清首选地址」
    // 预热进浏览器缓存（只发请求，不做探测、不建 DOM），翻到时直接用缓存。
    // 关闭开关 / 省流量模式 / 2G 网络会跳过；同一地址只预热一次。
    const GALLERY_PRELOAD_SPAN = 2;    // 前后各预热几张
    const GALLERY_PRELOAD_MAX = 60;    // 单页面会话最多预热多少个地址，防失控
    const preloadSeen = new Set();
    let preloadCount = 0;
    let preloadTimer = null, preloadSeq = 0;

    // 省流量 / 慢网：不预热（尊重系统的省流量偏好）
    function preloadSuppressed() {
        try {
            const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
            if (!c) return false;
            if (c.saveData) return true;
            return /(^|-)2g$/.test(String(c.effectiveType || ''));
        } catch (e) { return false; }
    }
    function warmUrl(u) {
        if (!u || preloadSeen.has(u)) return false;
        preloadSeen.add(u);
        preloadCount++;
        try {
            const im = new Image();
            if ('decoding' in im) im.decoding = 'async';
            im.src = u;   // 只借浏览器 HTTP 缓存，不持有引用
        } catch (e) { }
        return true;
    }
    // 预热 inst 前后 span 张：有高清规则用规则地址，没有就退化成原图地址
    function prefetchGalleryNeighbors(inst, span) {
        if (!inst || !inst.galleryList || inst.galleryList.length < 2) return 0;
        if (config.galleryPreload === false || preloadSuppressed()) return 0;
        const list = inst.galleryList;
        let i = list.indexOf(inst.sourceImg);
        if (i < 0) i = inst.galleryIndex || 0;
        let n = 0;
        for (let d = 1; d <= Math.max(1, span || GALLERY_PRELOAD_SPAN); d++) {
            [i + d, i - d].forEach(function (k) {
                if (preloadCount >= GALLERY_PRELOAD_MAX) return;
                const im = list[(k + list.length) % list.length];
                if (!im || im === inst.sourceImg) return;
                const src = im.currentSrc || im.src || '';
                if (!src || /^(blob|data):/i.test(src)) return;
                let targets = [src];
                try {
                    const c = buildHdCandidates(src);
                    if (c && c.primary && c.primary.length) targets = c.primary;
                } catch (e) { }
                targets.slice(0, 2).forEach(function (u) { if (warmUrl(u)) n++; });
            });
        }
        return n;
    }
    // 延后一点再预热：先把当前这张显示完，别跟它抢带宽；实例已换/已收起则放弃
    function scheduleGalleryPrefetch(inst, stillValid) {
        if (preloadTimer) { clearTimeout(preloadTimer); preloadTimer = null; }
        const seq = ++preloadSeq;
        preloadTimer = setTimeout(function () {
            preloadTimer = null;
            if (seq !== preloadSeq) return;
            try { if (stillValid && !stillValid()) return; } catch (e) { return; }
            prefetchGalleryNeighbors(inst);
        }, 300);
    }

    // 并行探测候选：返回 [{url, w, h}]（失败的丢弃）。带整体超时，避免慢图拖住预览。
    // 探测结论按「候选集合」做会话级缓存：同一张图二次悬停直接复用结论，不再重复走一遍网络。
    //   命中的结果缓存较久；空结果（多为超时/网络抖动）只缓存很短时间，避免把临时失败固化下来。
    const PROBE_CACHE = new Map();
    const PROBE_CACHE_MAX = 240;
    const PROBE_TTL_HIT = 5 * 60 * 1000;
    const PROBE_TTL_MISS = 30 * 1000;
    function probeCacheKey(list) { return list.join('\n'); }
    function probeCacheRead(key) {
        const hit = PROBE_CACHE.get(key);
        if (!hit) return null;
        if (Date.now() - hit.at > hit.ttl) { PROBE_CACHE.delete(key); return null; }
        PROBE_CACHE.delete(key);
        PROBE_CACHE.set(key, hit);   // 命中即置新（LRU 顺序）
        return hit.list;
    }
    function probeCacheWrite(key, list) {
        PROBE_CACHE.set(key, { at: Date.now(), ttl: list.length ? PROBE_TTL_HIT : PROBE_TTL_MISS, list: list });
        while (PROBE_CACHE.size > PROBE_CACHE_MAX) PROBE_CACHE.delete(PROBE_CACHE.keys().next().value);
    }
    function probeCandidates(list, timeoutMs) {
        const key = probeCacheKey(list);
        const cached = probeCacheRead(key);
        if (cached) return Promise.resolve(cached.map((c) => ({ url: c.url, w: c.w, h: c.h })));
        return new Promise((resolve) => {
            const done = [];
            let left = list.length;
            const finish = () => {
                const out = done.filter(Boolean);
                probeCacheWrite(key, out);
                resolve(out);
            };
            if (!left) return finish();
            const timer = setTimeout(() => { if (left > 0) { left = 0; finish(); } }, timeoutMs || 3500);
            list.forEach((u, i) => {
                const im = new Image();
                const settle = (ok) => {
                    if (left <= 0) return;
                    if (ok) done[i] = { url: u, w: im.naturalWidth, h: im.naturalHeight };
                    left--;
                    if (left <= 0) { clearTimeout(timer); finish(); }
                };
                im.onload = () => settle(im.naturalWidth > 0 && im.naturalHeight > 0);
                im.onerror = () => settle(false);
                im.src = u;
            });
        });
    }

    // 择优选：优先「≥ 需求像素里最小的」，否则取最大的。
    // minPx（可选）：源图较长边。候选全部比它还小 → 返回 null（换上比源图更小的图属于负升级，
    //   只会更模糊；宁可保持源图预览，也不倒退）。不传 minPx 时行为与旧版一致。
    function pickBestCandidate(loaded, needMax, minPx) {
        if (!loaded || !loaded.length) return null;
        const floor = Math.max(0, Number(minPx) || 0);
        const pool = floor > 0 ? loaded.filter((c) => Math.max(c.w, c.h) >= floor) : loaded;
        if (!pool.length) return null;
        const need = Math.max(1, Number(needMax) || 0);
        const enough = pool.filter((c) => Math.max(c.w, c.h) >= need)
            .sort((a, b) => Math.max(a.w, a.h) - Math.max(b.w, b.h));
        if (enough.length) return enough[0];
        return pool.slice().sort((a, b) => (b.w * b.h) - (a.w * a.h))[0];
    }

    function extractBgUrl(el) {
        if (!el || el.nodeType !== 1) return null;
        let m = (el.getAttribute('style') || '').match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
        let url = m ? m[1] : null;
        if (!url) {
            try {
                const bg = getComputedStyle(el).backgroundImage;
                if (bg && bg !== 'none') {
                    m = bg.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
                    if (m) url = m[1];
                }
            } catch (e) { }
        }
        return url ? cleanBgUrl(url) : null;
    }

    function cleanBgUrl(url) {
        // 与旧实现一致：先 trim 再去掉包裹引号，然后交给规则表（命中即停）
        const u = url.trim().replace(/^['"]|['"]$/g, '');
        return applyFirstMatchedRule(u, activeCleanRules);
    }

    // 规则包：远端 raw.githubusercontent.com/<repo>/main/rules/index.json + rules/<domain>.json。
    // 只提供「正则 → 替换」数据、不执行代码；拉取/JSON/正则失败一律保留现状。
    // 供应链加固：index.json 带逐域 SHA-256 + 整包 ECDSA 签名（公钥内嵌），任一失败整包拒绝并沿用旧缓存。
    const RULE_PACK_URL = 'https://raw.githubusercontent.com/YDGG123/hover-image-zoom/main/rules/index.json';
    const RULE_PACK_URL_PREFIX = 'https://raw.githubusercontent.com/YDGG123/hover-image-zoom/main/rules/';
    const RULE_PACK_KEY = 'image_zoom_rule_pack_current';
    // 用户钉住的规则包版本（0 = 不钉）。全局偏好，所有站点共用：
    // 「回滚」只能撑到下一次校验，用户要真的停在某一版就得靠这个。
    const RULE_PACK_PIN_KEY = 'image_zoom_rule_pack_pin';
    const RULE_PACK_PREV_KEY = 'image_zoom_rule_pack_prev';
    const RULE_PACK_META_KEY = 'image_zoom_rule_pack_meta';
    const RULE_PACK_MAX_STEPS = 60;      // 单条规则最多几步，防止恶意/失控数据
    const RULE_PACK_TIMEOUT = 12000;
    // ★ 防供应链护栏（补强）：步数上限挡不住「单个巨正则」的 ReDoS / 内存攻击，
    //   所以再加 pattern / replace 长度上限与单域规则条数上限——超限整条/整段丢弃。
    const RULE_PACK_MAX_PATTERN = 1000;  // 单个正则 pattern 最大长度
    const RULE_PACK_MAX_REPLACE = 500;   // 单个替换串最大长度
    const RULE_PACK_MAX_PER_DOMAIN = 50; // 单域 clean / hd 各自最多条数
    // ★ 原图来源声明（source）：只读 DOM 属性/JSON/查询参数，不执行代码。
    //   与 hd 的 URL 正则链分开：source 产出的地址只进「高清候选池」，不替换首屏 fallback。
    const SOURCE_RULE_MAX_PER_DOMAIN = 5;
    const SOURCE_RULE_MAX_SELECTOR = 200;
    const SOURCE_RULE_MAX_TARGET = 200;
    const SOURCE_RULE_MAX_ATTR = 64;
    const SOURCE_RULE_MAX_PATH = 100;
    const SOURCE_RULE_MAX_VALUE = 16384;
    const SOURCE_RULE_MAX_DECODE = 2;
    // 本地规则包「陈旧」阈值：超过它才在启动时后台重校验一次。
    // 云端规则不常变，本地已有通过验签的整包就不必每次启动联网再探一次
    // ——既省流量，也让首屏悬停不必等一个网络往返。
    // ★ 2026-12：7 天 → 24 小时。index 只有 37 KB（gzip 14 KB），带 If-None-Match 的 304
    //   几乎不耗流量；而 7 天的代价是新规则要一周才铺到老用户（多数人每天开的是同一批站）。
    const RULE_PACK_STALE_MS = 24 * 60 * 60 * 1000;
    // 缓存按域名累积（否则访问 B 站会把 A 站的规则挤掉，回到 A 站又得重下），超出上限按最久未用淘汰。
    const RULE_PACK_MAX_CACHED_DOMAINS = 60;

    /* HVSIGN-BEGIN */
    // 规则包签名校验（ECDSA P-256 + SHA-256，WebCrypto）：先验整包签名，再逐文件比对哈希，
    // 任一步失败 → 整包拒绝并沿用旧缓存。私钥只在维护者本地，仓库里只有公钥。
    const RULE_PACK_PUBKEY_SPKI = 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEMQjaMjNcAdjyvuhVpOzd4n6cyfKpuufMh+aMiAVN2m0MC/Z7072Hh0RIXcgzPZ4rAVm9bn+Cg9dN9nIdIq8wHQ==';

    function rulePackSha256Hex(str) {
        return crypto.subtle.digest('SHA-256', new TextEncoder().encode(str)).then(function (buf) {
            const arr = new Uint8Array(buf), out = [];
            for (let i = 0; i < arr.length; i++) out.push(arr[i].toString(16).padStart(2, '0'));
            return out.join('');
        });
    }

    // DER(0x30…) → P1363 裸 r||s（64 字节）；已是裸格式则原样返回
    function rulePackSigToRaw(sigBytes) {
        if (sigBytes.length === 64) return sigBytes;
        if (sigBytes[0] !== 0x30) throw new Error('sig-format');
        let i = 2;
        if (sigBytes[1] & 0x80) i = 2 + (sigBytes[1] & 0x7f);
        function nextInt() {
            if (sigBytes[i] !== 0x02) throw new Error('sig-format');
            const len = sigBytes[i + 1];
            const v = sigBytes.subarray(i + 2, i + 2 + len);
            i += 2 + len;
            return v;
        }
        const r = nextInt(), s = nextInt();
        const out = new Uint8Array(64);
        out.set(r.length > 32 ? r.subarray(r.length - 32) : r, 32 - Math.min(32, r.length));
        out.set(s.length > 32 ? s.subarray(s.length - 32) : s, 64 - Math.min(32, s.length));
        return out;
    }

    function b64ToBytes(b64) {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
        return out;
    }

    // index 整体验签；resolve 即通过，reject 带 sig-* 原因
    function verifyRulePackIndexSignature(index) {
        if (typeof crypto === 'undefined' || !crypto.subtle) return Promise.reject(new Error('sig-unsupported'));
        if (!index || typeof index.signature !== 'string' || !index.signature) return Promise.reject(new Error('sig-missing'));
        if (index.alg !== 'ECDSA-P256-SHA256') return Promise.reject(new Error('sig-alg'));
        const payload = Object.assign({}, index);
        delete payload.signature;
        const data = new TextEncoder().encode(JSON.stringify(payload));
        let spki, sig;
        try {
            spki = b64ToBytes(RULE_PACK_PUBKEY_SPKI);
            sig = b64ToBytes(index.signature);
        } catch (e) { return Promise.reject(new Error('sig-format')); }
        return crypto.subtle.importKey('spki', spki.buffer, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
            .then(function (key) {
                let rawSig;
                try { rawSig = rulePackSigToRaw(sig); } catch (e) { throw new Error('sig-format'); }
                return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, rawSig, data)
                    .then(function (ok) { if (!ok) throw new Error('sig-invalid'); });
            });
    }

    // 单个域文件哈希校验（与 index.hashes[domain] 比对）
    function verifyRulePackFileHash(rawText, domain, index) {
        const hashes = index && index.hashes;
        if (!hashes || typeof hashes[domain] !== 'string') return Promise.reject(new Error('hash-missing:' + domain));
        return rulePackSha256Hex(rawText).then(function (hex) {
            if (hex !== hashes[domain].toLowerCase()) throw new Error('hash-mismatch:' + domain);
        });
    }
    /* HVSIGN-END */

    function packStepToInternal(step) {
        // 远端格式：[pattern, flags, replace]
        if (!Array.isArray(step) || typeof step[0] !== 'string') return null;
        if (step[0].length > RULE_PACK_MAX_PATTERN) return null;
        const flags = typeof step[1] === 'string' ? step[1].replace(/[^gimsuy]/g, '') : '';
        const replace = typeof step[2] === 'string' ? step[2] : '';
        if (replace.length > RULE_PACK_MAX_REPLACE) return null;
        try { return [new RegExp(step[0], flags), replace]; } catch (e) { return null; }
    }

    // 把远端的一条规则转成内部格式；任何非法字段都丢弃该规则
    function packRuleToInternal(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const rawSteps = Array.isArray(raw.steps) ? raw.steps.slice(0, RULE_PACK_MAX_STEPS) : [];
        const steps = rawSteps.map(packStepToInternal).filter(Boolean);
        if (!steps.length) return null;
        let match = null;
        if (typeof raw.match === 'string' && raw.match) {
            try { match = new RegExp(raw.match, 'i'); } catch (e) { match = null; }
        }
        return {
            id: 'pack:' + (raw.id || 'rule'),
            name: raw.name || '规则包规则',
            match,
            loop: raw.loop === true,
            steps
        };
    }

    // 域名是否匹配（后缀匹配：sub.bilibili.com 命中 bilibili.com）
    // 兼容品牌式键名（无 TLD，如 jd / pinterest）：按整段标签包含，命中 www.jd.com / pinterest.com
    function packDomainMatches(domain, candidate) {
        if (!candidate || !domain) return false;
        if (domain === candidate || domain.endsWith('.' + candidate)) return true;
        return candidate.length >= 2 && ('.' + domain + '.').indexOf('.' + candidate + '.') >= 0;
    }

    // 把规则包/内置的一条 source 声明转成内部格式。
    // 只接受声明式数据：CSS 选择器、属性名、JSON 点路径、查询参数名；不编译正则、不执行代码。
    function packSourceRuleToInternal(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const id = String(raw.id || '').trim().slice(0, 64);
        const selector = String(raw.selector || '').trim();
        const attr = String(raw.attr || '').trim();
        const scope = raw.scope === 'self' || raw.scope === 'closest' || raw.scope === 'document' ? raw.scope : '';
        const target = String(raw.target || '').trim();
        if (!id || !selector || selector.length > SOURCE_RULE_MAX_SELECTOR || !scope) return null;
        if (scope === 'document' && (!target || target.length > SOURCE_RULE_MAX_TARGET)) return null;
        if (target && target.length > SOURCE_RULE_MAX_TARGET) return null;
        if (!attr || attr.length > SOURCE_RULE_MAX_ATTR || !/^[A-Za-z_:][-A-Za-z0-9_:.]*$/.test(attr)) return null;
        const extract = raw.extract;
        if (!extract || typeof extract !== 'object') return null;
        const type = extract.type;
        if (type !== 'raw' && type !== 'json' && type !== 'urlParam') return null;
        let path = '', param = '', decode = 0;
        if (type === 'json') {
            path = String(extract.path || '').trim();
            if (!path || path.length > SOURCE_RULE_MAX_PATH
                || !/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(path)) return null;
        } else if (type === 'urlParam') {
            param = String(extract.name || '').trim();
            if (!param || param.length > 64 || !/^[A-Za-z0-9_.-]+$/.test(param)) return null;
            decode = Math.max(0, Math.min(SOURCE_RULE_MAX_DECODE, Number(extract.decode) || 0));
        }
        let maxLength = Number(raw.maxLength);
        if (!isFinite(maxLength) || maxLength <= 0) maxLength = SOURCE_RULE_MAX_VALUE;
        maxLength = Math.min(SOURCE_RULE_MAX_VALUE, Math.max(256, Math.floor(maxLength)));
        return {
            id: 'src:' + id,
            name: String(raw.name || id).trim().slice(0, 80) || id,
            selector, scope, target, attr, type, path, param, decode, maxLength,
            enabled: raw.enabled !== false
        };
    }

    // 首期内置声明：必应/百度图片搜索。
    // 规则包一旦为某域提供了合法 source，就优先用规则包版本；否则用这里兜底。
    // 这不是站点代码分支——引擎仍然是同一套，迁移到规则包时只需搬 JSON。
    const BUILTIN_SOURCE_RULES = [
        {
            domains: ['bing.com'],
            rule: {
                id: 'builtin-bing-murl',
                name: '必应图片原图',
                selector: 'a.iusc',
                scope: 'closest',
                attr: 'm',
                extract: { type: 'json', path: 'murl' },
                maxLength: SOURCE_RULE_MAX_VALUE
            }
        },
        {
            domains: ['baidu.com'],
            rule: {
                id: 'builtin-baidu-objurl',
                name: '百度图片原图',
                selector: 'img',
                scope: 'self',
                attr: 'data-objurl',
                extract: { type: 'raw' },
                maxLength: SOURCE_RULE_MAX_VALUE
            }
        }
    ];

    function builtinSourceRulesFor(domain) {
        const out = [];
        BUILTIN_SOURCE_RULES.forEach(function (entry) {
            if (!entry || !entry.domains || !entry.rule) return;
            if (!entry.domains.some(function (d) { return packDomainMatches(domain, d); })) return;
            const r = packSourceRuleToInternal(entry.rule);
            if (r) out.push(r);
        });
        return out;
    }

    // 重新计算「实际生效的规则表」：用户规则 > 站专属规则包规则 > 内置规则
    function rebuildEffectiveRules() {
        const domain = currentDomain;
        const pack = rulePackState.current;
        let clean = URL_RULES.slice();
        let hd = HD_UPGRADE_RULES.slice();
        let source = [];
        let hasPackSource = false;
        if (pack && Array.isArray(pack.domains)) {
            for (let i = 0; i < pack.domains.length; i++) {
                const entry = pack.domains[i];
                if (!entry || !packDomainMatches(domain, entry.domain)) continue;
                const extraClean = (entry.clean || []).map(packRuleToInternal).filter(Boolean);
                const extraHd = (entry.hd || []).map(packRuleToInternal).filter(Boolean);
                const extraSource = (entry.source || []).slice(0, SOURCE_RULE_MAX_PER_DOMAIN)
                    .map(packSourceRuleToInternal).filter(Boolean);
                clean = extraClean.concat(clean);   // 站专属命中即停 → 放前面
                hd = extraHd.concat(hd);            // 顺序全跑 → 站专属先跑
                if (extraSource.length) {
                    source = extraSource.concat(source);
                    hasPackSource = true;
                }
            }
        }
        // 规则包没有本站可用的 source 时，用首期内置声明兜底；迁移到规则包后自动以规则包为准。
        if (!hasPackSource) source = builtinSourceRulesFor(domain);
        const seenSource = new Set();
        source = source.filter(function (r) {
            if (!r || seenSource.has(r.id)) return false;
            seenSource.add(r.id);
            return true;
        });
        // ★ 用户自定义规则优先级最高（用户明确为自己这台机器加的，应当先于一切生效）
        const userRules = (config && config.userUrlRules) || [];
        const userClean = [], userHd = [];
        userRules.forEach(function (r) {
            if (r.enabled === false) return;
            // ★ 作用域：scope='site' 只在记录的 domain 生效（面板默认「仅本站」）；'global' 才对所有站点生效
            if (r.scope === 'site' && r.domain && !packDomainMatches(currentDomain, r.domain)) return;
            const internal = packRuleToInternal({
                id: r.id, name: r.label || '自定义规则', loop: false,
                steps: [[r.pattern, r.flags, r.replace]]
            });
            if (!internal) return;
            internal.origin = 'user';   // 用户规则不经过官方内容安全闸
            (r.phase === 'clean' ? userClean : userHd).push(internal);
        });
        clean = userClean.concat(clean);
        hd = userHd.concat(hd);

        activeCleanRules = clean;
        activeHdRules = hd;
        activeSourceRules = source;
        return { clean: clean.length, hd: hd.length, source: source.length, userClean: userClean.length, userHd: userHd.length };
    }

    const rulePackState = {
        current: null,   // { version, updatedAt, domains: [...] }
        meta: null,      // { fetchedAt, source, version, error }
        loading: false
    };
    // 本次页面生命周期内「向规则包取源发起过几次请求」——仅供端到端验证读，不影响行为。
    let rulePackFetchCount = 0;

    function loadRulePackFromStorage() {
        rulePackState.current = storageGet(RULE_PACK_KEY, null) || null;
        rulePackState.meta = storageGet(RULE_PACK_META_KEY, null) || null;
        rebuildEffectiveRules();
    }

    function pinnedPackVersion() {
        try {
            const v = Number(storageGet(RULE_PACK_PIN_KEY, 0));
            return Number.isFinite(v) && v > 0 ? v : 0;
        } catch (e) { return 0; }
    }
    function setPinnedPackVersion(v) {
        const n = Number(v) || 0;
        try { storageSet(RULE_PACK_PIN_KEY, n > 0 ? n : 0); } catch (e) { }
    }
    // 钉住的版本就是当前缓存里的版本 → 真正生效；钉了别的版本（换设备/清过缓存）就不算
    function packIsPinned() {
        const pin = pinnedPackVersion(), cur = rulePackState.current;
        return !!(pin && cur && Number(cur.version) === pin);
    }

    // 启动时是否需要后台重校验规则包。
    // 本地已有「本站命中」且未过陈旧阈值的整包时返回 false —— 云端规则不常变，
    // 没必要每次开页都联网探一次；只有「本站规则从没取到过」或「太久没校验」才拉。
    function rulePackNeedsRefresh() {
        if (packIsPinned()) return false;           // 用户钉住了当前版本：不自动升
        const cur = rulePackState.current;
        const cached = (cur && Array.isArray(cur.domains)) ? cur.domains : [];
        const cachedMatch = cached.some(function (e) { return e && e.domain && packDomainMatches(currentDomain, e.domain); });
        if (!cachedMatch) return true;              // 本站专属规则从未取到 → 需要拉
        const meta = rulePackState.meta || {};
        const ts = Number(meta.revalidatedAt || meta.fetchedAt || 0);
        if (!ts) return true;                       // 没有校验时间戳（旧版写入）→ 当作陈旧
        return (Date.now() - ts) > RULE_PACK_STALE_MS;
    }

    // 拉取（GM_xmlhttpRequest）→ 解析 → 校验 → 落盘 → 生效
    // 说明：不使用 fetch，因为用户脚本运行环境里 GM_xmlhttpRequest 才能正确处理跨域与 @connect
    // 单源抓取；失败即 reject，由上层决定是否换源。
    // 从 GM_xmlhttpRequest 的响应头里取 ETag；拿不到就空串（自动退化为「每次全量」的旧行为）
    function etagOf(headers) {
        if (!headers || typeof headers !== 'string') return '';
        const m = /^etag:[ \t]*(.+)$/im.exec(headers);
        return m ? m[1].trim() : '';
    }

    // 单源抓取；etag 非空时带 If-None-Match，源站返回 304 即 resolve({notModified:true})，
    // 省掉整包 index 的下行流量（index 随站点规则增长，是全量下载里最大的一块）。
    function fetchRulePackOnce(url, etag) {
        return new Promise(function (resolve, reject) {
            try {
                if (typeof GM_xmlhttpRequest !== 'function') { reject(new Error('no-gm-xhr')); return; }
                rulePackFetchCount++;
                const headers = { 'Accept': 'application/json' };
                if (etag) headers['If-None-Match'] = etag;
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url,
                    timeout: RULE_PACK_TIMEOUT,
                    headers: headers,
                    onload: function (res) {
                        if (res.status === 304) { resolve({ notModified: true }); return; }
                        if (res.status >= 200 && res.status < 300 && typeof res.responseText === 'string') {
                            resolve({ text: res.responseText, etag: etagOf(res.responseHeaders) });
                            return;
                        }
                        reject(new Error('http-' + res.status));
                    },
                    ontimeout: function () { reject(new Error('timeout')); },
                    onerror: function () { reject(new Error('network')); }
                });
            } catch (e) { reject(e); }
        });
    }

    // 镜像回退：主源 raw.githubusercontent.com 在部分网络下不可达，依次尝试内容一致的 CDN 镜像。
    // 签名与逐域哈希校验照旧执行，镜像只影响「从哪里取字节」，不影响信任链。
    const RULE_PACK_MIRRORS = [
        'https://cdn.jsdelivr.net/gh/YDGG123/hover-image-zoom@main/rules/',
        'https://fastly.jsdelivr.net/gh/YDGG123/hover-image-zoom@main/rules/'
    ];
    function rulePackUrlCandidates(url) {
        const out = [url];
        if (url.indexOf(RULE_PACK_URL_PREFIX) === 0) {
            const rel = url.slice(RULE_PACK_URL_PREFIX.length);
            RULE_PACK_MIRRORS.forEach(function (base) { out.push(base + rel); });
        }
        return out;
    }
    function fetchRulePackText(url, etag) {
        const urls = rulePackUrlCandidates(url);
        return new Promise(function (resolve, reject) {
            let i = 0, lastErr = null;
            const attempt = function () {
                if (i >= urls.length) { reject(lastErr || new Error('all-sources-failed')); return; }
                fetchRulePackOnce(urls[i++], etag).then(resolve, function (e) { lastErr = e; attempt(); });
            };
            attempt();
        });
    }

    function updateRulePack(manual) {
        if (rulePackState.loading) return Promise.resolve({ ok: false, reason: 'busy' });
        rulePackState.loading = true;
        // 本站是否已有规则包条目（缓存是全局的，只有「第一次取源的那个站」才有）
        const cachedDomains0 = (rulePackState.current && rulePackState.current.domains) || [];
        const cachedMatch0 = cachedDomains0.some(function (e) { return e && e.domain && packDomainMatches(currentDomain, e.domain); });
        // ★ 条件请求只在本站已有条目时才用：index 返回 304 会「整包跳过」，
        //   而「跳过」对本站还没有规则的情况等于**永远拿不到规则**——
        //   它比下面「版本相同」那条更早返回，把 cachedMatch 守卫整个绕过去了。
        //   所以本站无条目时必须放弃 If-None-Match，走全量 index 再取本站文件。
        const useEtag = (!manual && cachedMatch0 && rulePackState.meta && rulePackState.meta.indexEtag) || '';
        const indexUrl = manual ? RULE_PACK_URL + '?t=' + Date.now() : RULE_PACK_URL;
        return fetchRulePackText(indexUrl, useEtag).then(async function (res) {
            // 304：index 未变。发得出 etag 说明本地已有可用整包，直接沿用（同「版本相同即跳过」的语义）
            if (res && res.notModified) {
                rulePackState.loading = false;
                const m2 = Object.assign({}, rulePackState.meta || {}, { revalidatedAt: Date.now() });
                rulePackState.meta = m2;
                storageSet(RULE_PACK_META_KEY, m2);
                return { ok: true, unchanged: true, notModified: true, version: m2.version || 0 };
            }
            const text = res && res.text;
            let index;
            try { index = JSON.parse(text); } catch (e) { throw new Error('index-json'); }
            if (!index || !Array.isArray(index.domains)) throw new Error('index-shape');
            // ★ 供应链加固第一步：index 整体验签，签名不符 → 整包拒绝（沿用旧缓存）
            await verifyRulePackIndexSignature(index);
            const version = Number(index.version) || 0;
            const prevMeta = rulePackState.meta || {};
            // ★ 用户回滚过的那一版不再自动升回（回滚要粘住）；出现更新版本才继续跟。
            if (!manual) {
                const skip = readPackSkip();
                if (skip && version && version <= Number(skip.version)) {
                    rulePackState.loading = false;
                    const mSkip = Object.assign({}, prevMeta, { revalidatedAt: Date.now() });
                    rulePackState.meta = mSkip;
                    storageSet(RULE_PACK_META_KEY, mSkip);
                    return { ok: true, unchanged: true, skipped: true, version: Number(prevMeta.version) || 0 };
                }
            }
            // ★ 源站版本比本地还旧（发布回退 / 镜像滞后 / 拿到旧签名包）：自动校验一律不降级，
            //   只把「刚校验过」的时间戳写回，本地继续用较新的那版。手动「立即更新」才允许强制跟随。
            if (!manual && prevMeta.version && version && version < Number(prevMeta.version)) {
                rulePackState.loading = false;
                const mOld = Object.assign({}, prevMeta, { revalidatedAt: Date.now() });
                rulePackState.meta = mOld;
                storageSet(RULE_PACK_META_KEY, mOld);
                return { ok: true, unchanged: true, version: Number(prevMeta.version) };
            }
            // 只拉取「当前域名」相关的规则文件，避免整包下载
            const wanted = index.domains.filter(function (d) {
                return typeof d === 'string' && packDomainMatches(currentDomain, d);
            });
            // ★「版本相同→跳过」的前提：缓存里已有【当前站点】匹配的规则。
            //   缓存是全局的、domains 是「当时那个站」的——否则 A 站更新后访问 B 站会被短路，
            //   B 永远拉不到自己的规则；一次网络抖动也会把空 domains 固化进缓存。
            // ★「版本相同→跳过」的前提：缓存里已有【当前站点】匹配的规则。
            //   缓存是全局的，domains 可能全是「别的站」的——否则 A 站更新后访问 B 站会被短路，
            //   B 永远拉不到自己的规则；一次网络抖动也会把空 domains 固化进缓存。
            const cachedMatch = cachedMatch0;
            if (!manual && version && prevMeta.version === version && rulePackState.current
                && (wanted.length === 0 || cachedMatch)) {
                rulePackState.loading = false;
                // 已经真去取过 index 并确认版本未变 —— 这就是一次「重校验」，要盖上时间戳，
                // 否则陈旧阈值永远判为过期，每次开页都会再探一次（与「不重复探」的意图相反）。
                const m2 = Object.assign({}, prevMeta, { revalidatedAt: Date.now() });
                rulePackState.meta = m2;
                storageSet(RULE_PACK_META_KEY, m2);
                return { ok: true, unchanged: true, version: version };
            }
            return Promise.all(wanted.map(function (d) {
                return fetchRulePackText(RULE_PACK_URL_PREFIX + encodeURIComponent(d) + '.json')
                    .then(function (r2) {
                        const t2 = r2 && r2.text;
                        const o = JSON.parse(t2);
                        return (o && typeof o === 'object') ? { raw: t2, obj: o } : null;
                    })
                    .catch(function () { return null; });
            })).then(async function (files) {
                // ★ 供应链加固第二步：逐域文件哈希校验（比对 index.hashes，防单文件被篡改/投毒）
                for (let fi = 0; fi < files.length; fi++) {
                    if (!files[fi]) continue; // 拉取失败的照旧跳过
                    await verifyRulePackFileHash(files[fi].raw, wanted[fi], index);
                }
                const domains = files.filter(Boolean).map(function (f) {
                    const o = f.obj;
                    return { domain: String(o.domain || ''), label: String(o.label || ''), clean: Array.isArray(o.clean) ? o.clean.slice(0, RULE_PACK_MAX_PER_DOMAIN) : [], hd: Array.isArray(o.hd) ? o.hd.slice(0, RULE_PACK_MAX_PER_DOMAIN) : [], source: Array.isArray(o.source) ? o.source.slice(0, SOURCE_RULE_MAX_PER_DOMAIN) : [] };
                }).filter(function (e) { return e.domain; });
                if (manual) { setPinnedPackVersion(0); clearPackSkip(); }   // 手动点了「立即更新」＝明确要最新版，解除固定与回滚跳过
                const old = rulePackState.current;
                const oldMeta = rulePackState.meta || {};
                const oldStamps = (oldMeta.domainStamps && typeof oldMeta.domainStamps === 'object') ? oldMeta.domainStamps : {};
                const now = Date.now();
                // ★ 跨站累积：整包只存「本站命中」的域，若直接整体覆盖，访问 B 站会把 A 站的规则挤掉，
                //   回到 A 站又要重下一次（还得再等一个网络往返）——与「下载完就固定在本地」相违背。
                //   因此保留非本站的旧条目，本站条目用新数据覆盖；超出上限按最久未用淘汰。
                const kept = ((old && Array.isArray(old.domains)) ? old.domains : []).filter(function (e) {
                    return e && e.domain && !packDomainMatches(currentDomain, e.domain);
                });
                let merged = kept.concat(domains);
                if (merged.length > RULE_PACK_MAX_CACHED_DOMAINS) {
                    merged = merged.slice().sort(function (a, b) {
                        return Number(oldStamps[b.domain] || 0) - Number(oldStamps[a.domain] || 0);
                    }).slice(0, RULE_PACK_MAX_CACHED_DOMAINS);
                }
                const next = { version: version, updatedAt: String(index.updatedAt || ''), domains: merged };
                // 逐域时间戳：本站刚更新过 → 记 now；保留的其他站 → 沿用旧时间戳（供陈旧判定与淘汰排序）
                const stamps = {};
                merged.forEach(function (e) {
                    stamps[e.domain] = packDomainMatches(currentDomain, e.domain)
                        ? now
                        : Number(oldStamps[e.domain] || oldMeta.fetchedAt || now);
                });
                // ★ 回滚点：把「当前」挪到「上一版」再覆盖
                if (old) storageSet(RULE_PACK_PREV_KEY, old);
                storageSet(RULE_PACK_KEY, next);
                const hl = (Array.isArray(index.highlights) ? index.highlights : []).slice(0, 12)
                    .map(function (h) {
                        if (!h || typeof h.domain !== 'string' || !h.domain) return null;
                        return { domain: h.domain.slice(0, 64), label: (typeof h.label === 'string' ? h.label : '').slice(0, 24) || h.domain.slice(0, 64) };
                    })
                    .filter(Boolean);
                const meta = { fetchedAt: now, source: 'remote', version: version, at: next.updatedAt, domainTotal: index.domains.length, domains: merged.map(function (d) { return d.domain; }), verified: true, indexEtag: (res && res.etag) || '', domainStamps: stamps, highlights: hl, highlightNote: (typeof index.highlightNote === 'string' ? index.highlightNote : '').slice(0, 120) };
                storageSet(RULE_PACK_META_KEY, meta);
                rulePackState.current = next;
                rulePackState.meta = meta;
                const eff = rebuildEffectiveRules();
                rulePackState.loading = false;
                return { ok: true, version: version, domains: meta.domains, clean: eff.clean, hd: eff.hd,
                    prevVersion: Number(prevMeta.version) || 0, domainTotal: index.domains.length,
                    prevDomainTotal: Number(prevMeta.domainTotal) || 0 };
            });
        }).catch(function (e) {
            rulePackState.loading = false;
            const meta = Object.assign({}, rulePackState.meta || {}, { lastError: String(e && e.message || e), lastErrorAt: Date.now() });
            rulePackState.meta = meta;
            storageSet(RULE_PACK_META_KEY, meta);
            return { ok: false, reason: String(e && e.message || e) };
        });
    }

    // 回滚到上一版规则包
    function rollbackRulePack() {
        const prev = storageGet(RULE_PACK_PREV_KEY, null);
        if (!prev) return { ok: false, reason: 'no-prev' };
        const cur = rulePackState.current;
        storageSet(RULE_PACK_KEY, prev);
        if (cur) storageSet(RULE_PACK_PREV_KEY, cur);
        rulePackState.current = prev;
        if (pinnedPackVersion()) setPinnedPackVersion(prev.version || 0);
        // 记下「不要这版」：自动校验不再升回它，出现更新版本时才继续跟。
        // 反过来，如果用户是把包滚回被跳过的那一版（再点一次回滚），就等于主动要它，跳过记录作废。
        const skipNow = readPackSkip();
        if (cur && cur.version && Number(cur.version) > Number(prev.version || 0)) writePackSkip(cur.version);
        else if (skipNow && Number(prev.version || 0) >= Number(skipNow.version)) clearPackSkip();
        const meta = Object.assign({}, rulePackState.meta || {}, { source: 'rollback', version: prev.version || 0, rolledBackAt: Date.now() });
        rulePackState.meta = meta;
        storageSet(RULE_PACK_META_KEY, meta);
        rebuildEffectiveRules();
        return { ok: true, version: prev.version || 0 };
    }

    // ★ 规则包更新提示（2026-12）：自动更新一直是静默的，用户看不出「规则包又涨了」。
    //   现在只有「确实有旧版本且版本变了」才轻提示一次，并在齿轮上留一个未读小点；
    //   首装/首次建缓存不提示（没有旧版本可比，弹了只是噪音），失败照旧静默。
    const RULE_PACK_DOT_KEY = 'image_zoom_rule_pack_dot';   // 全局偏好：待看的规则包版本
    // ★ 提示去重（2026-12）：原先「要不要提示」只看实时 meta.version，meta 一旦落后于实际
    //   （写入被打断、回滚后又被自动升回、多标签页同时拉包……）同一版就会每开一页再弹一次。
    //   这里单独记「已经提示过的版本」，同一版本一辈子只弹一次；小点仍按未读状态走。
    const RULE_PACK_NOTICE_KEY = 'image_zoom_rule_pack_notice';
    // ★ 回滚要「粘住」：用户点过回滚 = 明确不要这一版。只跳过被回滚掉的那个版本号，
    //   之后真出了更新的版本照样自动升级——这比「固定当前版本」（完全不联网）轻一档。
    const RULE_PACK_SKIP_KEY = 'image_zoom_rule_pack_skip';
    function readPackSkip() {
        try {
            const v = storageGet(RULE_PACK_SKIP_KEY, null);
            return (v && typeof v === 'object' && Number(v.version)) ? v : null;
        } catch (e) { return null; }
    }
    function writePackSkip(version) {
        try { storageSet(RULE_PACK_SKIP_KEY, { version: Number(version) || 0, at: Date.now() }); } catch (e) { }
    }
    function clearPackSkip() {
        try { if (readPackSkip()) storageSet(RULE_PACK_SKIP_KEY, null); } catch (e) { }
    }
    function readPackNotice() {
        try {
            const v = storageGet(RULE_PACK_NOTICE_KEY, null);
            return (v && typeof v === 'object' && Number(v.version)) ? v : null;
        } catch (e) { return null; }
    }
    function writePackNotice(version) {
        try { storageSet(RULE_PACK_NOTICE_KEY, { version: Number(version) || 0, at: Date.now() }); } catch (e) { }
    }
    function readPackDot() {
        try {
            const v = storageGet(RULE_PACK_DOT_KEY, null);
            return (v && typeof v === 'object' && Number(v.version)) ? v : null;
        } catch (e) { return null; }
    }
    function writePackDot(val) {
        try { storageSet(RULE_PACK_DOT_KEY, val); } catch (e) { }
    }
    function syncPackDot() {
        const dot = document.getElementById('izPackNewDot');
        if (!dot) return;
        const pend = readPackDot();
        // 小点只是「有新版本没看过」的指示：它是 pointer-events:none，title 根本弹不出来，
        // 具体版本号留给提示条和面板状态行，别在这里放死代码。
        dot.classList.toggle('on', !!(pend && pend.version));
    }
    function clearPackDot() {
        if (readPackDot()) writePackDot(null);
        syncPackDot();
    }
    function isConfigPanelOpen() {
        const o = document.getElementById('izModalOverlay');
        return !!(o && o.style.display === 'flex');
    }
    // 自动更新后的唯一提示入口
    function announceRulePackUpdate(res) {
        if (!res || !res.ok || res.unchanged) return;
        const version = Number(res.version) || 0;
        const prevVersion = Number(res.prevVersion) || 0;
        if (!version || !prevVersion || version === prevVersion) return;   // 首装 / 版本没变 → 不打扰
        if (version < prevVersion) return;  // 源站回了旧版（发布回退/镜像滞后）：不提示、也不劝回滚
        if (isConfigPanelOpen()) return;    // 面板开着：状态行自己就变了，不再叠一层提示
        writePackDot({ version: version, at: Date.now() });
        syncPackDot();
        // 同一版本只提示一次：不管上次用户是点了回滚还是没理它，都不再重播
        const noticed = readPackNotice();
        if (noticed && Number(noticed.version) === version) return;
        writePackNotice(version);
        const en = isEnUI();
        const prevTotal = Number(res.prevDomainTotal) || 0;
        const total = Number(res.domainTotal) || 0;
        const delta = (prevTotal && total) ? (total - prevTotal) : 0;
        let tail = '';
        if (delta > 0) tail = en ? (' · ' + delta + ' more sites') : (' · 新增 ' + delta + ' 站');
        else if (delta < 0) tail = en ? (' · ' + (-delta) + ' sites removed') : (' · 移除 ' + (-delta) + ' 站');
        // 从旧版本升上来的第一次更新：老缓存里没记站点总数，算不出「新增几站」。
        // 这时退成「共 232 站」——比什么都不说有用，也不用等下次更新才好看。
        else if (total) tail = en ? (' · ' + total + ' sites') : (' · 共 ' + total + ' 站');
        hvToast((en ? 'Rule pack updated to v' : '规则包已更新到 v') + version + tail, {
            variant: 'bottom', duration: 2600,
            action: {
                label: en ? 'Undo' : '回滚',
                onClick: function () {
                    const r = rollbackRulePack();
                    if (r && r.ok) hvToast((en ? 'Rolled back to v' : '已回滚到 v') + r.version + (en ? ' · this version won\'t auto-return' : ' · 这一版不再自动升回'), { variant: 'bottom', duration: 2200 });
                    else hvToast(en ? 'Rollback failed' : '回滚失败', { variant: 'bottom', type: 'warn', duration: 2600 });
                    clearPackDot();
                    refreshPackStatusIfOpen();
                }
            }
        });
    }


// 本函数为唯一实现（含滚轮保护分支）。
    // ★ 黑边检测只在缩略图上做：大图 getImageData 既慢又容易被零星噪点带偏。
    const CROP_PROBE_MAX = 320;
    function cropProbeSize(w, h) {
        const s = Math.min(1, CROP_PROBE_MAX / Math.max(1, w, h));
        return { sw: Math.max(8, Math.round(w * s)), sh: Math.max(8, Math.round(h * s)) };
    }

    // GIF 等动图不能走 canvas 裁剪：裁剪会把每一帧压成一张静态 JPEG，动画直接没了。
    // 这里只按 URL 判断（含 query）覆盖常见的 .gif；blob/无后缀/WebP/APNG 由 ensureAnimationState 读文件头兜底。
    function isGifLikeUrl(url) {
        if (!url) return false;
        const raw = String(url);
        if (/^data:image\/gif(?:[;,]|$)/i.test(raw)) return true;
        // 微信/图床常见 ?wx_fmt=gif、?format=gif 这类没有 .gif 后缀的地址
        if (/[?&](?:wx_fmt|format|fm|type)=gif(?:&|#|$)/i.test(raw)) return true;
        try {
            const u = new URL(raw, location.href);
            if (/\.gif$/i.test(u.pathname)) return true;
            return ['wx_fmt', 'format', 'fm', 'type'].some(function (k) {
                return String(u.searchParams.get(k) || '').toLowerCase() === 'gif';
            });
        } catch (e) {
            return /\.gif(?:[?#]|$)/i.test(raw) || /[?&](?:wx_fmt|format|fm|type)=gif(?:&|#|$)/i.test(raw);
        }
    }

    // ★ 黑边裁剪 / 高清替换前的动画探测。
    // URL 只能识别 .gif；blob:、animated WebP、APNG 必须看文件头。只在「已经确认有黑边」
    // 或「高清候选准备替换」时调用，避免给普通预览增加网络请求。
    const ANIM_HEAD_MAX = 64 * 1024;
    const ANIM_HEAD_CACHE_MAX = 48;
    const animHeadCache = new Map();     // url -> Promise<{bytes,mime}>

    function normalizeMime(v) {
        return String(v || '').split(';')[0].trim().toLowerCase();
    }

    function imageFormatFromUrl(url) {
        if (!url) return '';
        const raw = String(url);
        const dm = /^data:image\/(gif|webp|png|jpe?g|avif)(?:[;,]|$)/i.exec(raw);
        if (dm) {
            const x = dm[1].toLowerCase();
            return (x === 'jpg' || x === 'jpeg' || x === 'jpe') ? 'jpeg' : x;
        }
        if (/^blob:/i.test(raw)) return '';
        try {
            const u = new URL(raw, location.href);
            // 图床常见的格式参数优先于路径后缀：xxx.jpg?format=webp 实际可能是 WebP。
            const q = ['wx_fmt', 'format', 'fm', 'type'].map(function (k) {
                return String(u.searchParams.get(k) || '').toLowerCase();
            }).filter(Boolean)[0] || '';
            if (q === 'jpg' || q === 'jpeg' || q === 'jpe') return 'jpeg';
            if (q === 'gif') return 'gif';
            if (q === 'webp') return 'webp';
            if (q === 'png') return 'png';
            if (q === 'apng') return 'apng';
            if (q === 'avif') return 'avif';
            const base = (u.pathname.split('/').pop() || '').toLowerCase();
            const ext = base.indexOf('.') >= 0 ? base.split('.').pop() : '';
            if (ext === 'jpg' || ext === 'jpeg' || ext === 'jpe' || ext === 'jfif') return 'jpeg';
            if (ext === 'gif') return 'gif';
            if (ext === 'webp') return 'webp';
            if (ext === 'png') return 'png';
            if (ext === 'apng') return 'apng';
            if (ext === 'avif') return 'avif';
        } catch (e) { }
        return '';
    }

    function mimeOfHeader(headers) {
        const m = /(?:^|\r?\n)content-type\s*:\s*([^\r\n;]+)/i.exec(String(headers || ''));
        return m ? m[1].trim().toLowerCase() : '';
    }

    // 只读前 max 字节；服务器忽略 Range 时及时取消流，避免把整张大图读完。
    function readResponseHead(res, max) {
        return (async function () {
            if (!res || !res.body || typeof res.body.getReader !== 'function') {
                const buf = await res.arrayBuffer();
                return new Uint8Array(buf).slice(0, max);
            }
            const reader = res.body.getReader();
            const chunks = [];
            let total = 0;
            try {
                while (total < max) {
                    const step = await reader.read();
                    if (step.done) break;
                    const v = step.value;
                    if (!v || !v.length) continue;
                    const take = v.subarray(0, max - total);
                    chunks.push(take.slice());
                    total += take.length;
                }
            } finally {
                try { await reader.cancel(); } catch (e) { }
            }
            const out = new Uint8Array(total);
            let off = 0;
            chunks.forEach(function (c) { out.set(c, off); off += c.length; });
            return out;
        })();
    }

    function fetchAnimationHead(url) {
        return (async function () {
            if (!url) throw new Error('empty url');
            if (/^blob:/i.test(url) || /^data:/i.test(url)) {
                const res = await fetch(url);
                if (!res.ok) throw new Error('local ' + res.status);
                if (/^blob:/i.test(url)) {
                    const blob = await res.blob();
                    const buf = await blob.slice(0, ANIM_HEAD_MAX).arrayBuffer();
                    return { bytes: new Uint8Array(buf), mime: normalizeMime(blob.type || res.headers.get('content-type')) };
                }
                return { bytes: await readResponseHead(res, ANIM_HEAD_MAX), mime: normalizeMime(res.headers.get('content-type')) };
            }
            if (!/^https?:/i.test(url)) throw new Error('unsupported url');
            // 先走浏览器 fetch；同源/CORS 放行时能利用缓存和流式截断。
            try {
                const res = await fetch(url, {
                    credentials: 'omit',
                    headers: { Range: 'bytes=0-' + (ANIM_HEAD_MAX - 1) }
                });
                if (res.ok) {
                    return { bytes: await readResponseHead(res, ANIM_HEAD_MAX), mime: normalizeMime(res.headers.get('content-type')) };
                }
            } catch (e) { }
            // 跨域/防盗链回退到脚本身份；Range 不被支持时会拿到整张图，但只截取前 64KB。
            if (typeof GM_xmlhttpRequest !== 'function') throw new Error('no gm xhr');
            return new Promise(function (resolve, reject) {
                GM_xmlhttpRequest({
                    method: 'GET',
                    url: url,
                    headers: { Range: 'bytes=0-' + (ANIM_HEAD_MAX - 1) },
                    responseType: 'arraybuffer',
                    timeout: 5000,
                    onload: function (res) {
                        try {
                            if (!res || res.status >= 400 || !res.response) return reject(new Error('http ' + (res && res.status)));
                            const buf = res.response;
                            const bytes = buf instanceof ArrayBuffer
                                ? new Uint8Array(buf, 0, Math.min(buf.byteLength, ANIM_HEAD_MAX))
                                : new Uint8Array(0);
                            resolve({ bytes: bytes, mime: normalizeMime(mimeOfHeader(res.responseHeaders)) });
                        } catch (e) { reject(e); }
                    },
                    onerror: function () { reject(new Error('gm error')); },
                    ontimeout: function () { reject(new Error('gm timeout')); }
                });
            });
        })();
    }

    function getAnimationHead(url) {
        const key = String(url || '');
        if (!key) return Promise.reject(new Error('empty url'));
        if (animHeadCache.has(key)) return animHeadCache.get(key);
        const p = fetchAnimationHead(key);
        animHeadCache.set(key, p);
        if (animHeadCache.size > ANIM_HEAD_CACHE_MAX) {
            const oldest = animHeadCache.keys().next().value;
            animHeadCache.delete(oldest);
        }
        p.catch(function () { animHeadCache.delete(key); });
        return p;
    }

    function asciiAt(bytes, off, len) {
        if (!bytes || off < 0 || off + len > bytes.length) return '';
        let s = '';
        for (let i = 0; i < len; i++) s += String.fromCharCode(bytes[off + i]);
        return s;
    }

    function pngAnimationFromHead(bytes) {
        if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return 'unknown';
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let off = 8;
        while (off + 12 <= bytes.length) {
            const size = dv.getUint32(off, false);
            if (size > 0x7fffffff) return 'unknown';
            const type = asciiAt(bytes, off + 4, 4);
            if (type === 'acTL') return 'animated';
            // APNG 规范要求 acTL 位于第一个 IDAT 之前；看到 IDAT/IEND 仍没有它就是普通 PNG。
            if (type === 'IDAT' || type === 'IEND') return 'static';
            off += 12 + size;
        }
        return 'unknown';
    }

    function webpAnimationFromHead(bytes) {
        if (bytes.length < 16 || asciiAt(bytes, 0, 4) !== 'RIFF' || asciiAt(bytes, 8, 4) !== 'WEBP') return 'unknown';
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let off = 12, sawVp8x = false;
        while (off + 8 <= bytes.length) {
            const type = asciiAt(bytes, off, 4);
            const size = dv.getUint32(off + 4, true);
            if (type === 'ANIM' || type === 'ANMF') return 'animated';
            if (type === 'VP8X') {
                sawVp8x = true;
                // VP8X flags 的 bit 1 是 animation；ANIM/ANMF 块是更直接的证据。
                if (off + 8 < bytes.length && (bytes[off + 8] & 0x02)) return 'animated';
            }
            if (type === 'VP8 ' || type === 'VP8L') return 'static';
            if (size > 0x7fffffff) return 'unknown';
            off += 8 + size + (size & 1);
        }
        return sawVp8x ? 'static' : 'unknown';
    }

    function avifAnimationFromHead(bytes) {
        // AVIF 是 ISO BMFF：ftyp box 的 major/compatible brands 里出现 avis 表示动画序列。
        if (bytes.length < 12 || asciiAt(bytes, 4, 4) !== 'ftyp') return 'unknown';
        const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const boxSize = dv.getUint32(0, false);
        const end = Math.min(bytes.length, boxSize > 8 ? boxSize : bytes.length);
        const brands = [];
        for (let off = 8; off + 4 <= end; off += 4) brands.push(asciiAt(bytes, off, 4));
        if (brands.indexOf('avis') >= 0) return 'animated';
        if (brands.indexOf('avif') >= 0 || brands.indexOf('mif1') >= 0) return 'static';
        return 'unknown';
    }

    // GIF 头本身不区分静态/动态；扫描到第二个 Image Descriptor 才算动画。
    // 64KB 内没走完（首帧特别大）则返回 unknown，宁可放弃升级，不把静态首帧当动画。
    function gifAnimationFromHead(bytes) {
        if (!bytes || bytes.length < 13) return 'unknown';
        const sig = asciiAt(bytes, 0, 6);
        if (sig !== 'GIF87a' && sig !== 'GIF89a') return 'unknown';
        let off = 13;
        const packed = bytes[10];
        if (packed & 0x80) {
            off += (1 << ((packed & 0x07) + 1)) * 3;   // 全局调色板
            if (off > bytes.length) return 'unknown';
        }
        let frames = 0;
        const skipSubBlocks = function () {
            while (off < bytes.length) {
                const size = bytes[off++];
                if (size === 0) return true;
                if (off + size > bytes.length) return false;
                off += size;
            }
            return false;
        };
        while (off < bytes.length) {
            const marker = bytes[off++];
            if (marker === 0x3B) {   // trailer
                return frames >= 2 ? 'animated' : (frames === 1 ? 'static' : 'unknown');
            }
            if (marker === 0x21) {   // extension：label + sub-blocks
                if (off >= bytes.length) return 'unknown';
                off++;
                if (!skipSubBlocks()) return 'unknown';
                continue;
            }
            if (marker === 0x2C) {   // image descriptor
                if (off + 9 > bytes.length) return 'unknown';
                const ipacked = bytes[off + 8];
                off += 9;
                if (ipacked & 0x80) {
                    off += (1 << ((ipacked & 0x07) + 1)) * 3;   // 局部调色板
                    if (off > bytes.length) return 'unknown';
                }
                if (off >= bytes.length) return 'unknown';
                off++;   // LZW minimum code size
                frames++;
                if (frames >= 2) return 'animated';
                if (!skipSubBlocks()) return 'unknown';
                continue;
            }
            return 'unknown';
        }
        return 'unknown';
    }

    function animationFromHead(bytes, mime) {
        const m = normalizeMime(mime);
        const len = bytes ? bytes.length : 0;
        if (len >= 6) {
            const sig = asciiAt(bytes, 0, 6);
            if (sig === 'GIF87a' || sig === 'GIF89a') return gifAnimationFromHead(bytes);
            if (len >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50) return pngAnimationFromHead(bytes);
            if (len >= 12 && asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') return webpAnimationFromHead(bytes);
            if (len >= 12 && asciiAt(bytes, 4, 4) === 'ftyp') return avifAnimationFromHead(bytes);
            if (len >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'static';
        }
        if (m.indexOf('gif') >= 0 || m.indexOf('apng') >= 0) return 'animated';
        if (m.indexOf('jpeg') >= 0 || m.indexOf('jpg') >= 0) return 'static';
        return 'unknown';
    }

    function detectAnimationStateFromUrls(urls) {
        return (async function () {
            for (let i = 0; i < urls.length; i++) {
                const u = urls[i];
                if (!u) continue;
                const fmt = imageFormatFromUrl(u);
                if (fmt === 'gif' || fmt === 'apng') return 'animated';
                if (fmt === 'jpeg') return 'static';
                try {
                    const head = await getAnimationHead(u);
                    const state = animationFromHead(head.bytes, head.mime);
                    if (state !== 'unknown') return state;
                } catch (e) { }
            }
            return 'unknown';
        })();
    }

    // 三态：animated / static / unknown。unknown 按“宁可不裁”处理，优先保住动画。
    function ensureAnimationState(inst, imgEl) {
        if (inst && inst.animState) return Promise.resolve(inst.animState);
        if (inst && inst.isGif) { inst.animState = 'animated'; return Promise.resolve('animated'); }
        if (inst && inst.animStatePromise) return inst.animStatePromise;
        const actual = imgEl && (imgEl.currentSrc || imgEl.src || '');
        const urls = [];
        if (actual) urls.push(actual);
        if (inst && inst.infoSrc && urls.indexOf(inst.infoSrc) < 0) {
            // 当前显示的是 blob（通常是防盗链/高清代理）时，先探测实际 blob；
            // 原地址只有在本身也可能动画时才作为第二候选，避免用 .jpg 原地址把未知 blob 误判成静态。
            const fmt = imageFormatFromUrl(inst.infoSrc);
            if (!/^blob:/i.test(actual) || fmt === 'gif' || fmt === 'apng' || fmt === 'webp' || fmt === 'png' || fmt === 'avif') {
                urls.push(inst.infoSrc);
            }
        }
        if (!urls.length) {
            if (inst) inst.animState = 'unknown';
            return Promise.resolve('unknown');
        }
        const p = detectAnimationStateFromUrls(urls).then(function (state) {
            if (inst) { inst.animState = state; inst.animStatePromise = null; }
            return state;
        }, function () {
            if (inst) { inst.animState = 'unknown'; inst.animStatePromise = null; }
            return 'unknown';
        });
        if (inst) inst.animStatePromise = p;
        return p;
    }

    // 候选图动画校验：只在源图已确认 animated 时调用，避免给静态图的高清替换增加请求。
    // 候选是 JPEG 必然静态；GIF 头无法区分静态/动态，沿用“GIF 视为动画”的旧口径；
    // WebP/APNG/PNG/AVIF/blob/无后缀必须读头确认，且 2.5 秒拿不到结论就按 unknown 放弃升级。
    const ANIM_CANDIDATE_TIMEOUT = 2500;
    function withAnimationProbeTimeout(p) {
        return new Promise(function (resolve) {
            let settled = false;
            const timer = setTimeout(function () {
                if (!settled) { settled = true; resolve('unknown'); }
            }, ANIM_CANDIDATE_TIMEOUT);
            p.then(function (state) {
                if (!settled) { settled = true; clearTimeout(timer); resolve(state); }
            }, function () {
                if (!settled) { settled = true; clearTimeout(timer); resolve('unknown'); }
            });
        });
    }
    function ensureCandidateAnimationState(url, blobUrl) {
        const actual = String(blobUrl || url || '');
        if (!actual) return Promise.resolve('unknown');
        const fmt = imageFormatFromUrl(actual);
        if (fmt === 'jpeg') return Promise.resolve('static');
        // GIF 不直接当 animated：候选可能是静态 GIF，必须读头数帧。
        const p = getAnimationHead(actual).then(function (head) {
            return animationFromHead(head.bytes, head.mime);
        }, function () {
            return 'unknown';
        });
        return withAnimationProbeTimeout(p);
    }

    function cropBlackBars(imgEl, inst) {
        try {
            if (inst && (inst.isGif || inst.animState === 'animated')) return;   // 动图优先保动画，宁可不裁黑边
            if (imgEl.dataset.zoomCropped) return;
            if (config.autoCropBlackBars === false) return;
            const w = imgEl.naturalWidth, h = imgEl.naturalHeight;
            if (!w || !h) return;
            const probe = cropProbeSize(w, h);
            const canvas = document.createElement('canvas');
            canvas.width = probe.sw;
            canvas.height = probe.sh;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(imgEl, 0, 0, probe.sw, probe.sh);
            let data;
            try {
                data = ctx.getImageData(0, 0, probe.sw, probe.sh).data;
            } catch (e) {
                // 跨域图 drawImage 后 canvas 被 taint（getImageData 抛 SecurityError），
                // 改用 GM_xmlhttpRequest 抓成同源 blob 再读像素裁剪（用户脚本特权，绕过 CORS）。
                cropBlackBarsViaGm(imgEl, w, h, inst);
                return;
            }
            performBlackCrop(imgEl, imgEl, w, h, data, probe.sw, probe.sh, inst);
        } catch (e) { }
    }

    // 黑边裁剪主体：srcImg 必须是「同源」图源（同源时是 imgEl，跨域时是 GM proxy），
    // 否则 out.drawImage 会再次污染 canvas、toBlob 失败。
    async function performBlackCrop(imgEl, srcImg, w, h, data, sw, sh, inst) {
        try {
            if (!imgEl) return;
            const cropInst = inst || (imgEl.parentNode && imgEl.parentNode.__zoomInstance) || null;
            if (!cropInst) return;   // 没有实例就无法判断动画，宁可不裁
            const cropToken = (cropInst.__cropToken = (cropInst.__cropToken || 0) + 1);
            const cropSrcToken = String(cropInst.infoSrc || '') + '|' + String(imgEl.currentSrc || imgEl.src || '');
            sw = sw || w; sh = sh || h;
            let transparentCount = 0;
            const total = sw * sh, step = Math.max(1, Math.floor(total / 20000));
            let sampled = 0;
            for (let i = 0; i < total; i += step) {
                if (data[i * 4 + 3] < 10) transparentCount++;
                sampled++;
            }
            if (transparentCount / sampled > 0.05) return;
            // 黑边判定口径（从严：宁可少裁，也不许把画面暗部当黑边切掉）：
            //   ① 近黑像素：三通道都 ≤ 16 且不透明（真黑边的 JPEG 噪声通常 ≤ 12）
            //   ② 一行/列里近黑像素占比 ≥ 98.5%
            //   ③ 该行/列平均亮度 ≤ 12，且亮度标准差 ≤ 6（黑边是均匀纯色，夜景暗部不是）
            const NEAR_BLACK = 16;
            const BAR_PIXEL_RATIO = 0.985;
            const BAR_MAX_LUMA = 12;
            const BAR_MAX_STD = 6;
            const isNearBlack = (i) => data[i + 3] > 10 &&
                data[i] <= NEAR_BLACK && data[i + 1] <= NEAR_BLACK && data[i + 2] <= NEAR_BLACK;
            const rowIsBar = (y0) => {
                let near = 0, sum = 0, sumSq = 0;
                for (let x0 = 0; x0 < sw; x0++) {
                    const i = (y0 * sw + x0) * 4;
                    if (isNearBlack(i)) near++;
                    const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
                    sum += l; sumSq += l * l;
                }
                const mean = sum / sw;
                const std = Math.sqrt(Math.max(0, sumSq / sw - mean * mean));
                return near / sw >= BAR_PIXEL_RATIO && mean <= BAR_MAX_LUMA && std <= BAR_MAX_STD;
            };
            // 桥接扫描：允许跳过黑边内部孤立的内容行/列（水印·文字·噪点），连续非黑边行 ≤ maxGap 时可跳过，
            // 超过则判定进入内容区、回退到最后一个黑边行。（maxGap 按缩略图口径算）
            const MAX_GAP_R = Math.max(2, Math.round(sh * 0.02));
            const MAX_GAP_C = Math.max(2, Math.round(sw * 0.02));
            const scanEdge = (start, dir, len, isBarFn, maxGap) => {
                let pos = start, lastBar = start - dir, gap = 0;
                while (pos >= 0 && pos < len) {
                    if (isBarFn(pos)) { lastBar = pos; gap = 0; }
                    else { gap++; if (gap > maxGap) break; }
                    pos += dir;
                }
                return lastBar;   // 最后一个黑边行/列的位置（无则 start-dir）
            };
            // 阶段①：先裁上下黑边（行）
            let top = scanEdge(0, 1, sh, rowIsBar, MAX_GAP_R) + 1;
            if (top >= sh) return;
            let bottom = scanEdge(sh - 1, -1, sh, rowIsBar, MAX_GAP_R) - 1;
            if (bottom < top) return;
            // 阶段②：再裁左右黑边（列）——只在已确定的 [top,bottom] 内容行范围内判定，
            // 否则上下各占大半黑边的图会把每一列都拉到黑边水平、整幅被判成黑边。
            const innerH = bottom - top + 1;
            const colIsBar = (x0) => {
                let near = 0, sum = 0, sumSq = 0;
                for (let y0 = top; y0 <= bottom; y0++) {
                    const i = (y0 * sw + x0) * 4;
                    if (isNearBlack(i)) near++;
                    const l = (data[i] + data[i + 1] + data[i + 2]) / 3;
                    sum += l; sumSq += l * l;
                }
                const mean = sum / innerH;
                const std = Math.sqrt(Math.max(0, sumSq / innerH - mean * mean));
                return near / innerH >= BAR_PIXEL_RATIO && mean <= BAR_MAX_LUMA && std <= BAR_MAX_STD;
            };
            let left = scanEdge(0, 1, sw, colIsBar, MAX_GAP_C) + 1;
            let right = scanEdge(sw - 1, -1, sw, colIsBar, MAX_GAP_C) - 1;
            if (right < left) return;
            // 缩略图坐标 → 原图坐标
            const kx = w / sw, ky = h / sh;
            // ★ 单边最多裁 12%（旧值 45% 一旦误判就会把画面切掉一大条）
            const CROP_CAP = 0.12;
            left = Math.min(Math.round(left * kx), Math.floor(w * CROP_CAP));
            right = Math.max(Math.round(right * kx), w - 1 - Math.floor(w * CROP_CAP));
            top = Math.min(Math.round(top * ky), Math.floor(h * CROP_CAP));
            bottom = Math.max(Math.round(bottom * ky), h - 1 - Math.floor(h * CROP_CAP));
            const cw = right - left + 1, ch = bottom - top + 1;
            // 裁掉超过 30% 面积的一律不做：真黑边很少这么夸张，误判时损失太大
            if (cw * ch < w * h * 0.7) return;
            // 只裁掉几个像素的「边」没有意义，还容易因缩放插值误伤，直接放过
            const MIN_TRIM = Math.max(2, Math.round(Math.min(w, h) * 0.01));
            if ((w - cw) < MIN_TRIM && (h - ch) < MIN_TRIM) return;
            if (cw < 20 || ch < 20) return;
            // 真正开始 canvas 裁剪之前才做动画判断：静态 JPEG 立即返回，只有 WebP/PNG/blob/无后缀
            // 这类可能动画的源才需要读 64KB 头；拿不准（unknown）时保留原图，绝不再把动画压静。
            const animState = await ensureAnimationState(cropInst, imgEl);
            if (animState !== 'static') return;
            if (cropInst.__cropToken !== cropToken || !imgEl.isConnected) return;
            const nowSrcToken = String(cropInst.infoSrc || '') + '|' + String(imgEl.currentSrc || imgEl.src || '');
            if (nowSrcToken !== cropSrcToken) return;
            const out = document.createElement('canvas');
            out.width = cw;
            out.height = ch;
            out.getContext('2d').drawImage(srcImg, left, top, cw, ch, 0, 0, cw, ch);
            imgEl.dataset.zoomCropped = '1';
            out.toBlob((blob) => {
                if (!blob) return;
                if (cropInst.__cropToken !== cropToken || !imgEl.isConnected) return;
                // 异步 toBlob 期间可能已经换上高清图；infoSrc / 当前 src 变了就放弃旧裁图，
                // 否则旧裁图会反向覆盖刚换上的高清图，甚至 revoke 掉高清 blob。
                const nowSrcToken = String(cropInst.infoSrc || '') + '|' + String(imgEl.currentSrc || imgEl.src || '');
                if (nowSrcToken !== cropSrcToken) return;
                const url = URL.createObjectURL(blob);
                if (imgEl.__zoomBlobUrl) URL.revokeObjectURL(imgEl.__zoomBlobUrl);
                imgEl.__zoomBlobUrl = url;
                imgEl.src = url;
                // 裁剪完成后不能按容器重新 contain 重排，否则异步 toBlob 回调会重置用户刚滚轮放大的尺寸（竖图跳回最小）。
                // 同时让容器始终与实际图片尺寸一致，避免透明大框。
                const box = imgEl.parentNode;
                const activeInst = box && box.__zoomInstance;
                if (box && box.classList.contains('image-zoom-container') && activeInst && activeInst.wheelZoom) {
                    const currentZoom = Number.isFinite(activeInst.currentZoom) ? activeInst.currentZoom : 1;
                    const visualW = parseFloat(imgEl.style.width) || box.clientWidth || w;
                    // 必须按「裁剪后」比例 cw/ch 重算容器与图片尺寸；自适应模式再等比收进可用空间（不超视口，信息栏高度一并预留）。
                    // 固定倍数不收缩：裁剪只改比例，不改用户设定的倍率。
                    const scale = Math.max(0.01, visualW / Math.max(1, w));
                    const availW = Math.max(160, window.innerWidth - 60);
                    const capRes = (function () {
                        try {
                            if (!config.showImageInfo) return 0;
                            const bar = box && box.querySelector('.hv-capbar');
                            return ((bar && bar.offsetHeight) ? bar.offsetHeight : 56) + 12;
                        } catch (e) { return 0; }
                    })();
                    const availH = Math.max(160, window.innerHeight - 60 - capRes);
                    let nw = Math.max(1, Math.round(cw * scale));
                    let nh = Math.max(1, Math.round(ch * scale));
                    const kFit = config.zoomMode === 'fixed' ? 1 : Math.min(1, availW / nw, availH / nh);
                    if (kFit < 1) { nw = Math.max(1, Math.round(nw * kFit)); nh = Math.max(1, Math.round(nh * kFit)); }
                    activeInst.zoomBaseW = Math.max(1, nw / currentZoom);
                    activeInst.zoomBaseH = Math.max(1, nh / currentZoom);
                    box.style.setProperty('width', nw + 'px', 'important');
                    box.style.setProperty('height', nh + 'px', 'important');
                    box.style.setProperty('max-width', 'none', 'important');
                    box.style.setProperty('max-height', 'none', 'important');
                    box.style.setProperty('overflow', 'visible', 'important');
                    imgEl.style.setProperty('width', nw + 'px', 'important');
                    imgEl.style.setProperty('height', nh + 'px', 'important');
                    imgEl.style.setProperty('left', '0px', 'important');
                    imgEl.style.setProperty('top', '0px', 'important');
                    imgEl.style.setProperty('object-fit', 'fill', 'important');
                } else if (box && box.classList.contains('image-zoom-container')) {
                    // 容器尺寸保持不变（尊重当前模式的尺寸语义），
                    // 只按新宽高比在容器内做 contain 重排
                    const bw = box.clientWidth, bh = box.clientHeight;
                    const ratio = cw / ch;
                    let nw = bw, nh = Math.round(bw / ratio);
                    if (nh > bh) { nh = bh; nw = Math.round(bh * ratio); }
                    imgEl.style.width = nw + 'px';
                    imgEl.style.height = nh + 'px';
                    imgEl.style.left = Math.round((bw - nw) / 2) + 'px';
                    imgEl.style.top = Math.round((bh - nh) / 2) + 'px';
                }
            }, 'image/jpeg', 0.92);
        } catch (e) { }
    }

    // ★ 跨域图的黑边裁剪：GM_xmlhttpRequest 抓成同源 blob → 加载 proxy 图 → 读像素 → 走同一裁剪主体。
    //   只对 http(s) 跨域图启用；data:/blob: 本就同源（不会触发污染分支），无需处理。
    //   GM 抓取失败（断网/防盗链且 GM 也被拒）则放弃裁剪，保留原图，不影响预览本身。
    function cropBlackBarsViaGm(imgEl, w, h, inst) {
        try {
            if (imgEl.dataset.zoomCropGm) return;   // 防重入（同一张图只抓一次）
            const src = imgEl.src;
            if (!/^https?:/i.test(src)) return;
            imgEl.dataset.zoomCropGm = '1';
            gmFetchBlobUrl(src).then((blobUrl) => {
                const proxy = new Image();
                proxy.onload = () => {
                    try {
                        // GM 抓取是异步的；等待期间如果已经换了高清图 / 已经被裁过，旧代理不能再动当前图。
                        if (imgEl.dataset.zoomCropped || (inst && inst.usingHiRes) || imgEl.src !== src) return;
                        const probe = cropProbeSize(w, h);
                        const canvas = document.createElement('canvas');
                        canvas.width = probe.sw;
                        canvas.height = probe.sh;
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(proxy, 0, 0, probe.sw, probe.sh);
                        const data = ctx.getImageData(0, 0, probe.sw, probe.sh).data;   // blob 同源，不污染
                        performBlackCrop(imgEl, proxy, w, h, data, probe.sw, probe.sh, inst);
                    } catch (e) { }
                };
                proxy.onerror = () => { };
                proxy.src = blobUrl;
            }).catch(() => { });
        } catch (e) { }
    }


    // 7. 站点规则（背景图模式）
    // 内置规则表：按 domains 命中后由 setupBgRuleProxy 轮询 itemSelector，**仅对 CSS 背景图生效**
    // （extractBgUrl 只读内联 style / 计算样式的 background-image，不会去找容器内的 <img>）。
    // 当前无内置条目（原淘宝/天猫条目已退役）。
    // 用户自定义背景规则（image_zoom_custom_rules）不受影响，且优先命中。
    // 如需补回内置规则，按 { domains, itemSelector, cardSelector, pollInterval } 结构添加。
    const SITE_HOVER_PROXY_RULES = [];

    function getCustomRules() {
        try { return storageGet('image_zoom_custom_rules', []); } catch (e) { return []; }
    }
    function saveCustomRules(rules) {
        storageSet('image_zoom_custom_rules', rules);
    }

    // 空字符串选择器不能丢给 closest()/querySelectorAll()（closest('') 抛 SyntaxError），统一归一为「非空串 或 null」。
    function toSelector(v) {
        return (typeof v === 'string' && v.trim()) ? v.trim() : null;
    }


    // 背景图悬停模块

    function setupBgRuleProxy() {
        const customRules = getCustomRules()
            .filter(r => r.enabled && r.imgMode === 'background')
            .map(r => ({
                domains: String(r.domains || '').split(',').map(s => s.trim()).filter(Boolean),
                itemSelector: toSelector(r.itemSelector),
                cardSelector: toSelector(r.cardSelector),
                pollInterval: Math.max(100, parseInt(r.pollInterval) || 300)
            }))
            .filter(r => r.itemSelector && r.domains.length);

        const domainMatch = (r) => r.domains.some(d => currentDomain === d || currentDomain.endsWith('.' + d));
        const rule = customRules.find(domainMatch) || SITE_HOVER_PROXY_RULES.find(domainMatch);
        if (!rule) return;

        let lastBgCard = null, bgDelayTimer = null;

        setInterval(() => {
            if (document.hidden) return;
            if (!pointerInWindow) return;   // ★ 光标不在浏览器内，不做背景图识别
            if (!isEnabled || isHomepageZoomDisabled()) return;
            // ★「按住键才触发」闸门（只拦新建）：未按住触发键时不排「显示」计时器。
            //   这里**不**收预览：已显示的背景预览在上面 `hasActiveZoom()` 已提前 return 保留，
            //   它由 FSM 心跳按「光标离开源元素 → 淡出」收回（= 移开鼠标才收回，松手不收回）。
            //   放开后第一个轮询周期里 `lastBgCard` 会被归零 ⇒ 能重新走一遍显示流程。
            if (holdTriggerBlocksNew()) {
                if (bgDelayTimer) { clearTimeout(bgDelayTimer); bgDelayTimer = null; }
                return;
            }
            // 背景预览一旦不在显示（无论是被 Esc / 心跳 / 光标离开收掉），就允许重新进入同一张卡片时再次显示。
            // 若只在「光标离开卡片」时重置 lastBgCard，则「离开又立刻回来」会因卡片不变而不再弹出。
            // ★ 但「延迟显示计时器在途」时必须例外：本函数按 pollInterval 轮询，若每 tick 都把 lastBgCard
            //   清空，则下面 card !== lastBgCard 恒成立 → 每 tick 都 clearTimeout 掉尚未到期的显示计时器；
            //   当 config.delay > pollInterval（默认 800 > 300）时，该计时器永远等不到触发，
            //   背景图放大在本路径下永不弹出（延迟计时器被轮询饿死）。
            if (!zoomFSM.isBgActive() && !bgDelayTimer) lastBgCard = null;
            if (zoomFSM.hasActiveZoom()) return;
            const x = lastMouse.x, y = lastMouse.y;
            if (x < 0) return;
            const el = deepElementFromPoint(x, y);
            if (!el || !el.closest) return;

            let wrapper = el.closest(rule.itemSelector);
            if (!wrapper) {
                // ★ 卡片选择器可能为空（归一为 null），空串会让 closest() 抛 SyntaxError，
                // 而定时代码每 pollInterval 跑一次，异常会持续刷控制台。
                const card0 = rule.cardSelector ? el.closest(rule.cardSelector) : null;
                if (card0) {
                    const w = card0.querySelector(rule.itemSelector);
                    if (w) {
                        const r = w.getBoundingClientRect();
                        if (inRect(x, y, r)) wrapper = w;
                    }
                }
            }

            if (wrapper) {
                const card = (rule.cardSelector ? el.closest(rule.cardSelector) : null) || wrapper;
                if (card !== lastBgCard) {
                    lastBgCard = card;
                    bgZoomLayer.hide();
                    if (bgDelayTimer) clearTimeout(bgDelayTimer);
                    const mx = x, my = y;
                    bgDelayTimer = setTimeout(() => {
                        bgDelayTimer = null;
                        if (Math.abs(lastMouse.x - mx) < 20 && Math.abs(lastMouse.y - my) < 20) {
                            const url = extractBgUrl(wrapper);
                            if (url) bgZoomLayer.show({ cleaned: url, raw: url }, 1, wrapper);
                        } else {
                            // ★ 本次延迟显示已放弃，lastBgCard 必须回滚：
                            // 否则回到同一张卡片时 card === lastBgCard，背景图放大永久失效。
                            lastBgCard = null;
                        }
                    }, config.delay);
                }
            } else {
                const card = rule.cardSelector ? el.closest(rule.cardSelector) : null;
                if (!card || !card.querySelector(rule.itemSelector)) {
                    if (bgDelayTimer) { clearTimeout(bgDelayTimer); bgDelayTimer = null; }
                    bgZoomLayer.hide();
                    lastBgCard = null;
                }
            }
        }, rule.pollInterval);
    }

    // 8. 背景图自动识别兜底
    // ★ 背景图不再自建浮层：改为把「显式图片源」交给统一的 zoomFSM / createInstance 管线。
    //   这样背景图预览与 <img> 预览共享同一套能力：高清升级（含 srcset/data-* 与尺寸家族）、
    //   滚轮缩放、键位快捷键（含 Esc 关闭）、图片信息栏、历史记录、以及 FSM 的状态/巡检/跨 frame 仲裁。
    //   触发层（站点规则轮询 / 自动识别）只负责决定「何时显示哪张图」，不再自己画浮层。
    const bgZoomLayer = (function() {
        let lastUrl = null;

        function hide() {
            lastUrl = null;
            // 只收「背景图来源」的预览：触发层会在大量与背景图无关的时机调用 hide()，
            // 若无条件收起，会误伤用户正在看的普通 <img> 预览。
            try { if (zoomFSM.isBgActive()) zoomFSM.dispatch('HOVER_NONE', { force: true }); } catch (e) { }
        }

        // srcEl：背景图宿主元素（站点规则模式传 wrapper，自动识别传 bgEl）。它同时是
        //   ① 预览几何来源（源矩形 / 入场动画起点）② 保活判据（光标仍在其矩形内则保持显示）。
        // zOffset：旧实现用它把背景层压在图片层之下。现在同一时刻只可能有一层（单实例 FSM），
        //   该参数已无需生效，仅为调用点兼容保留。
        function show(loadUrls, zOffset, srcEl) {
            const target = loadUrls && loadUrls.cleaned;
            if (!target || !srcEl) return;
            // ★「按住键才触发」闸门（只拦新建）：背景图的两条触发路径（站点规则轮询 / 自动识别）
            //   都汇聚到本函数，在这里拦一道即可与 resolveCursorTarget 的闸门同语义 —— 未按住触发键就不**新开**。
            //   已显示的背景预览不在这里收（由 FSM 心跳按「移开即收」处理）。
            if (holdTriggerBlocksNew()) return;
            // 普通图片预览优先级更高：背景图是兜底路径，不抢用户正在看的那张图
            if (zoomFSM.hasActiveZoom() && !zoomFSM.isBgActive()) return;
            if (target === lastUrl && zoomFSM.isBgActive()) return;   // 同一张图已在显示
            lastUrl = target;
            zoomFSM.dispatch('SHOW', { el: srcEl, srcOpts: { srcUrl: target } });
        }

        return { show, hide };
    })();

    // ★ 按住触发键时的「唤醒」钩子：由 setupAutoBackgroundHover 注册。
    //   光标停着不动时不会再有 mouseover，背景图自动识别因此不会自己重跑；
    //   按住触发键后需要手动复算一次，否则「先停在背景图上、再按键」不会弹。
    let pokeAutoBgHover = null;

    function setupAutoBackgroundHover() {
        let bgTimer = null, pendingUrl = null;
        const cancelBg = () => {
            if (bgTimer) { clearTimeout(bgTimer); bgTimer = null; }
            pendingUrl = null;
        };

        // 背景图自动识别：入参显式化为 (x, y, target) —— 这样「按住触发键」时可以在
        // 不产生 mouseover 的情况下复用同一段逻辑复算一次。
        function autoBgAt(x, y, target) {
            if (!isEnabled || isHomepageZoomDisabled()) { cancelBg(); bgZoomLayer.hide(); return; }
            // ★「按住键才触发」闸门（只拦新建）：未按住触发键时不做识别、也不排显示计时器；
            //   **不**收已显示的预览 —— 它由 FSM 心跳按「光标离开源元素 → 淡出」收回。
            if (holdTriggerBlocksNew()) { cancelBg(); return; }
            if (config.avoidClickConflict && isImageInLightboxMode()) { cancelBg(); bgZoomLayer.hide(); return; }
            if (target.closest && target.closest('#zoomDockZone, #izModalOverlay, #izIntroOverlay, #izUpdateNotice, #izHelpModal, .image-zoom-container')) return;
            if (isHoverBlocker(target) && !canPierceBlocker(target)) { cancelBg(); bgZoomLayer.hide(); return; }
            if (zoomFSM.hasActiveZoom()) { cancelBg(); return; }

            // 光标下已有合格 img → 不做背景图识别
            if (pickVisibleImgUnderPoint(x, y)) { cancelBg(); return; }

            if (!(target instanceof Element)) { cancelBg(); return; }

            let node = target, bgEl = null, bgFromSibling = false;
            while (node && node !== document.body) {
                try {
                    const bg = getComputedStyle(node).backgroundImage;
                    if (bg && bg !== 'none' && bg.includes('url(')) { bgEl = node; break; }
                } catch (err) { }
                if (node.querySelectorAll) {
                    const kids = node.querySelectorAll('*');
                    if (kids.length <= 500) {
                        for (const kid of kids) {
                            if (kid === node) continue;
                            try {
                                const bg2 = getComputedStyle(kid).backgroundImage;
                                if (bg2 && bg2 !== 'none' && bg2.includes('url(')) {
                                    const kr = kid.getBoundingClientRect();
                                    if (kr.width >= 120 && kr.height >= 120 && inRect(x, y, kr)) {
                                        bgEl = kid;
                                        bgFromSibling = true;
                                        break;
                                    }
                                }
                            } catch (err) { }
                        }
                        if (bgEl) break;
                    }
                }
                node = node.parentElement;
            }
            if (!bgEl) { cancelBg(); bgZoomLayer.hide(); return; }

            if (!bgFromSibling) {
                const cs = getComputedStyle(bgEl);
                if (cs.backgroundRepeat.split(' ').some(v => v.startsWith('repeat') && v !== 'no-repeat')) {
                    cancelBg(); bgZoomLayer.hide(); return;
                }
                if (cs.backgroundPosition !== '0% 0%' && cs.backgroundSize !== 'cover' &&
                    cs.backgroundSize !== 'contain' && cs.backgroundSize !== '100% 100%') {
                    cancelBg(); bgZoomLayer.hide(); return;
                }
            }

            // 占屏接近全屏的背景基本是装饰底图，放大只会挡住页面内容，不是用户意图
            try {
                const br = bgEl.getBoundingClientRect();
                const vw = window.innerWidth, vh = window.innerHeight;
                const isDecorative = (br.width >= vw * 0.7 && br.height >= vh * 0.6) ||   // 宽屏 hero/banner
                    (br.width >= vw * 0.5 && br.height >= vh * 0.85) ||                    // 竖向大背景
                    (br.width * br.height >= vw * vh * 0.5);                               // 面积过半屏
                if (isDecorative || getComputedStyle(bgEl).backgroundAttachment === 'fixed') {
                    cancelBg(); bgZoomLayer.hide(); return;
                }
            } catch (err) { }

            const url = extractBgUrl(bgEl);
            if (!url) { cancelBg(); bgZoomLayer.hide(); return; }

            if (url === pendingUrl && bgTimer) return;
            cancelBg();
            pendingUrl = url;

            if (config.delay <= 0) {
                bgZoomLayer.show({ cleaned: url, raw: url }, 2, bgEl);
                return;
            }
            bgTimer = setTimeout(() => {
                bgTimer = null;
                const r = bgEl.isConnected ? bgEl.getBoundingClientRect() : null;
                if (!inRect(lastMouse.x, lastMouse.y, r) || zoomFSM.hasActiveZoom()) {
                    pendingUrl = null;
                    return;
                }
                bgZoomLayer.show({ cleaned: url, raw: url }, 2, bgEl);
            }, config.delay);
        }

        document.addEventListener('mouseover', throttleLeading((e) => {
            autoBgAt(e.clientX, e.clientY, deepTarget(e));
        }, 100), true);

        // ★ 按住触发键时唤醒：复用同一条识别逻辑（光标没动 ⇒ 没有 mouseover ⇒ 必须手动复算）
        pokeAutoBgHover = function () {
            if (lastMouse.x < 0) return;
            const el = deepElementFromPoint(lastMouse.x, lastMouse.y);
            if (el) autoBgAt(lastMouse.x, lastMouse.y, el);
        };

        document.addEventListener('mouseout', (e) => {
            if (!e.relatedTarget) { cancelBg(); bgZoomLayer.hide(); }
        }, true);
    }

// 图片登记处理器（不改 processImage 行为）

    // 4. 图片登记
    function processImage(img) {
        if (!isEnabled || !img || !img.parentNode) return;
        // ★ 自有 UI 隔离：放大层自身的 <img> 也是 document.body 子树里的 IMG，
        // 会被 MutationObserver 当成页面新图送进来（追加容器 → 触发 childList）。
        // 这里统一拦掉，避免给自己的预览层打上 image-zoom-processed 并多跑一轮登记。
        if (img.closest && img.closest('.image-zoom-container')) return;
        try {
            if (!isValidImage(img)) return;
            if (img.classList.contains('image-zoom-processed')) return;
            img.classList.add('image-zoom-processed');
            img.__zoomHasClick = config.avoidClickConflict ? checkImageClickBehavior(img) : false;
            if (!img.__zoomHasClick) {
                img.classList.add('image-zoom-hover');
                const p = img.parentNode;
                if (p && p !== document.body) p.classList.add('image-zoom-hover');
            }
        } catch (error) { }
    }


    // 4. 图片登记
    // 图片信息浮层（尺寸 · 格式 · 来源域名 · 是否已升级到原图）：只从 inst.infoSrc 取 URL，
    // 不取 imgEl.src（黑边裁剪后会换成 blob:，域名与格式会丢失）。
    function parseImageInfo(url) {
        try {
            const u = new URL(url, window.location.href);
            let host = '';
            try { host = String(u.hostname || '').replace(/^www\./, ''); } catch (e) { }
            let ext = '';
            if (u.protocol === 'data:') ext = 'DATA';
            else {
                const m = String(u.pathname || '').match(/\.([a-zA-Z0-9]{2,5})$/);
                if (m) ext = m[1].toUpperCase();
            }
            return { host, ext };
        } catch (e) { return { host: '', ext: '' }; }
    }

    // 图说（caption）：优先 alt，其次 title，再次最近的 figcaption。只认页面上的源图。
    function extractCaption(inst) {
        try {
            const s = inst && inst.sourceImg;
            if (!s || !s.getAttribute) return '';
            let t = (s.getAttribute('alt') || '').trim() || (s.getAttribute('title') || '').trim();
            if (!t) {
                const fig = s.closest ? s.closest('figure') : null;
                const fc = fig ? fig.querySelector('figcaption') : null;
                if (fc) t = (fc.textContent || '').trim();
            }
            if (!t) return '';
            t = t.replace(/\s+/g, ' ');
            return t.length > 120 ? t.slice(0, 119) + '…' : t;
        } catch (e) { return ''; }
    }

    // 倍数标注跟着缩放刷新：滚轮每一档都重拼整块信息栏没必要，120ms 合并一次。
    const upscaleBadgeTimers = new WeakMap();
    function scheduleUpscaleBadge(inst) {
        try {
            if (!inst || !inst.container) return;
            const prev = upscaleBadgeTimers.get(inst);
            if (prev) clearTimeout(prev);
            upscaleBadgeTimers.set(inst, setTimeout(() => {
                upscaleBadgeTimers.delete(inst);
                if (!inst.container || !inst.container.isConnected) return;
                updateImageInfo(inst);
            }, 120));
        } catch (e) { }
    }

    function updateImageInfo(inst) {
        try {
            const box = inst && inst.container;
            if (!box) return;
            syncHdWaitChip(inst);   // 等待角标不依赖信息栏，先同步它
            const existing = box.querySelector('#izImageInfo');
            const barExisting = box.querySelector('.hv-capbar');
            if (!config.showImageInfo) {
                if (barExisting) barExisting.remove();   // 信息栏整块移除（外壳保留）
                if (existing) existing.remove();
                const capGone = box.querySelector('#izImageCaption');   // 图说随开关一起隐藏
                if (capGone) capGone.remove();
                return;
            }

            const imgEl = inst.imgEl;
            if (!imgEl) return;
            const w = imgEl.naturalWidth, h = imgEl.naturalHeight;
            const src = inst.infoSrc || imgEl.currentSrc || imgEl.src || '';
            // 空地址不能交给 new URL()：它会被解析成当前页面地址，凭空多出一个“来源域名”
            const info = src ? parseImageInfo(src) : { host: '', ext: '' };
            // 图片名称：URL 末段文件名（去掉扩展名与查询串，解码后截断）
            const fileName = (function () {
                try {
                    const last = String(src).split('?')[0].split('#')[0].split('/').pop() || '';
                    let n = decodeURIComponent(last).replace(/\.[A-Za-z0-9]{2,5}$/, '');
                    n = n.replace(/[_-]+/g, ' ').trim();
                    return n.length > 46 ? n.slice(0, 45) + '…' : n;
                } catch (e) { return ''; }
            })();

            const parts = [];
            if (w > 0 && h > 0) parts.push(w + '×' + h);
            if (info.ext) parts.push(info.ext);
            if (info.host) parts.push(info.host);
            if (inst.usingHiRes) parts.push('原图');
            // ★ 5.11.0：倍数分两种口径写，别让人误以为「在页面上看着变大」就等于「像素被拉伸」。
            //   「放大 N 倍」= 预览比页面上那张缩略图大多少（看着变大了）；
            //   「超出原图 N 倍」= 预览比原图文件像素还大（画面发虚就是这里的极限）。
            //   两者都成立时只写后者，信息栏不被两句话挤满。
            try {
                // 显示宽度用「缩放基准 × 当前倍率」推算：信息栏可能在容器落位前就刷新，
                // 这时 getBoundingClientRect() 还是 0，直接读会漏掉倍数。
                const zoom = Number(inst.currentZoom) || 1;
                const baseW = Number(inst.zoomBaseW) || 0;   // 1× 基准，即缩略图在页面上的宽
                let shownW = baseW > 0 ? baseW * zoom : 0;
                const liveW = imgEl.getBoundingClientRect().width || 0;
                if (liveW > shownW) shownW = liveW;
                const fmtZoom = (n) => (n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));
                if (w > 0 && shownW > 0) {
                    const over = shownW / w;
                    const grow = baseW > 0 ? shownW / baseW : 0;
                    if (over >= 1.5) parts.push('超出原图 ' + fmtZoom(over) + ' 倍');
                    else if (grow >= 1.5) parts.push('放大 ' + fmtZoom(grow) + ' 倍');
                }
            } catch (e) { }
            // ★ 诊断：显示「源缩略图尺寸 → 实际加载尺寸」与渲染策略（截图排障用，尺寸不同才显示）
            try {
                const sw = inst.sourceImg ? Number(inst.sourceImg.naturalWidth) || 0 : 0;
                const sh = inst.sourceImg ? Number(inst.sourceImg.naturalHeight) || 0 : 0;
                if (sw > 0 && sh > 0 && (sw !== w || sh !== h)) parts.push('源' + sw + '×' + sh);
                if (HV_DEBUG && inst.hdDiag) parts.push(inst.hdDiag);
            } catch (e) { }
            // 图集位置（仅在确实有多张时显示，如「3/9」）
            if (inst.galleryList && inst.galleryList.length >= 2) {
                parts.push((inst.galleryIndex + 1) + '/' + inst.galleryList.length);
            }
            if (parts.length === 0 && !fileName) return;

            // ★ 信息栏（capbar）：位于外壳下方，与图片分离，不遮挡画面
            let bar = barExisting;
            if (!bar) {
                bar = document.createElement('div');
                bar.className = 'hv-capbar';
                bar.setAttribute('aria-hidden', 'true');
                box.appendChild(bar);
            }
            // 名称（主标题，最左）
            let nameEl = bar.querySelector('.hv-capname');
            if (fileName) {
                if (!nameEl) {
                    nameEl = document.createElement('span');
                    nameEl.className = 'hv-capname';
                    bar.insertBefore(nameEl, bar.firstChild);
                }
                if (nameEl.textContent !== fileName) nameEl.textContent = fileName;
            } else if (nameEl) { nameEl.remove(); }

            let el = existing;
            if (!el) {
                el = document.createElement('div');
                el.id = 'izImageInfo';
                bar.appendChild(el);
            } else if (el.parentNode !== bar) { bar.appendChild(el); }
            el.style.cssText = '';   // 样式全部交给 .hv-capbar / #izImageInfo 的 CSS 规则
            const text = parts.join(' · ');
            if (el.textContent !== text) el.textContent = text;
            // 与放大图淡入同步：容器完全显示后才亮出，避免加载阶段闪一下
            if (box.style.opacity === '1') {
                el.style.opacity = '1';
                if (bar) bar.style.opacity = box.classList.contains('hv-nocap') ? '0' : '1';
            }
            updateCaption(inst, box, bar);
            syncCapbarPin(inst);
        } catch (e) { }
    }

    // ★ 「正在取原图」角标：贴在预览图左上角，与右上角的锁定标对称。
    //   为什么不在信息栏里写：信息栏一行灰字里混着尺寸、格式、域名、倍数，字重字号完全一样，
    //   实测放在里面根本注意不到；而且关掉「显示图片信息」就什么都没有了。
    //   角标是独立浮层：有转圈、有扫光、位置固定，扫一眼就知道还在换。
    function syncHdWaitChip(inst) {
        try {
            const c = inst && inst.container;
            if (!c || !c.isConnected) return;
            const want = !!(inst.hdPending && !inst.usingHiRes && inst.hdWaitShown);
            const old = c.querySelector('.hv-hdwait');
            if (!want) { if (old) old.remove(); return; }
            if (old) return;
            const chip = document.createElement('span');
            chip.className = 'hv-hdwait';
            chip.setAttribute('aria-hidden', 'true');
            const spin = document.createElement('i');
            spin.className = 'hv-hdwait-spin';
            chip.appendChild(spin);
            const label = document.createElement('em');
            label.className = 'hv-hdwait-txt';
            label.textContent = trText('正在取原图…');
            chip.appendChild(label);
            c.appendChild(chip);
        } catch (e) { }
    }

    // ★ 信息栏钉底：固定倍数允许大图超出屏幕，原来跟在图下方的信息栏会一起跑出屏幕。
    //   一旦预览超出视口，就把信息栏改钉到屏幕底部中间，随时能看到尺寸/来源/图说。
    //   （容器带 transform，position:fixed 会以容器为参照，所以这里用「换算成容器内坐标」的办法）
    function syncCapbarPin(inst) {
        try {
            const c = inst && inst.container;
            if (!c || !c.isConnected) return;
            const bar = c.querySelector('.hv-capbar');
            if (!bar) return;
            // 旋转/翻转时信息栏本来就是隐藏的，不做换算
            const rot = ((Number(inst.rotation) || 0) % 360 + 360) % 360;
            if (rot || inst.flipH || inst.flipV) return;
            const rect = c.getBoundingClientRect();
            const vw = window.innerWidth, vh = window.innerHeight;
            const over = rect.bottom > vh + 2 || rect.top < -2 || rect.right > vw + 2 || rect.left < -2;
            if (!over) {
                bar.style.top = ''; bar.style.left = ''; bar.style.right = ''; bar.style.width = '';
                bar.style.transform = ''; bar.style.boxSizing = '';
                return;
            }
            // 先定宽度（图说可能换行、高度会变），再按真实高度算纵向位置
            bar.style.boxSizing = 'border-box';
            bar.style.left = 'calc(50% - ' + Math.round(inst.panX || 0) + 'px)';
            bar.style.right = 'auto';
            bar.style.width = Math.min(560, vw - 24) + 'px';
            bar.style.transform = 'translateX(-50%)';
            const bh = bar.offsetHeight || 40;
            bar.style.top = Math.round(vh - 12 - bh - rect.top) + 'px';
        } catch (e) { }
    }

    // 图说：显示为信息栏的第二行（随「显示图片信息」开关一起开关）
    function updateCaption(inst, box, bar) {
        try {
            const target = bar || box;
            const cap = extractCaption(inst);
            let capEl = box.querySelector('#izImageCaption');
            if (!cap) { if (capEl) capEl.remove(); return; }
            if (!capEl) {
                capEl = document.createElement('div');
                capEl.id = 'izImageCaption';
                capEl.setAttribute('aria-hidden', 'true');
                capEl.className = 'hv-capcap';
                target.appendChild(capEl);
            } else if (capEl.parentNode !== target) { target.appendChild(capEl); }
            if (capEl.textContent !== cap) capEl.textContent = cap;
            if (box.style.opacity === '1') capEl.style.opacity = box.classList.contains('hv-nocap') ? '0' : '1';
        } catch (e) { }
    }

    // 5. ★ 核心：单实例状态机 zoomFSM

    // 6. ★ 全局事件流 + 停稳裁决器（🔴 核心保护区：target resolve / zoom self filtering）
    function pickVisibleImgUnderPoint(x, y) {
        let stack = [];
        try { stack = deepElementsFromPoint(x, y) || []; } catch (e) { }
        for (const el of stack) {
            // 🔴 防止自身放大层污染 elementsFromPoint 结果
            if (el && el.closest && el.closest('.image-zoom-container')) { continue; }
            if (el.tagName !== 'IMG') {
                // ★ 从顶往下扫，先碰到菜单/空白占位 → 判定无图，不再穿透（图片自身的卡片覆盖层除外）
                if (el !== document.body && el !== document.documentElement && isHoverBlocker(el) && !canPierceBlocker(el) && !isImgCardCover(el, x, y)) return null;
                continue;
            }
            if (!isImgVisibleNow(el)) continue;
            const r = el.getBoundingClientRect();
            if (isZoomableSize(el, r) && inRect(x, y, r)) {
                return el;
            }
        }
        return null;
    }

    // ★ 统一裁决：光标位置 (x,y) 下是什么？派发 HOVER / HOVER_NONE / 保持
    // 被 mouseover 流（事件坐标）和停稳裁决器（lastMouse 坐标）共用
    function resolveCursorTarget(x, y, t) {
        // ★ 图集翻页刚切过去的一瞬间：预览里显示的不是光标下的那张图，而光标还停在原来的
        //   缩略图上。这时任何指针裁决都会把「人没动」误判成「离开原图 / 换了目标」，
        //   刚接续上的预览当场被取消（翻页后闪一下就没了）。等用户真的移动鼠标再恢复裁决。
        //   galleryHoldAt 在指针移动超过 4px 时自动失效，不会长期停掉裁决。
        if (galleryHoldAt || unlockHoldAt || fsExitHoldAt) return;
        // ★ 图片全屏中：画面被预览独占，光标下已经没有「原图」可判，
        //   此时任何几何裁决都会把「人想看看大图」误判成「离开原图」。
        try { if (zoomFSM.isFsActive()) return; } catch (e) { }
        // 点图选图模式：不触发悬停预览（预览会挡住要点的那张图）
        if (urlPickMode) { zoomFSM.dispatch('HOVER_NONE', { x, y, force: true }); return; }
        if (!isEnabled) { noteHoverMiss('本站放大已关闭', t, true); zoomFSM.dispatch('DISMISS'); return; }
        if (isHomepageZoomDisabled()) { noteHoverMiss('当前主页被排除', t, true); zoomFSM.dispatch('DISMISS'); return; }
        // ★「按住键才触发」闸门只拦「新建」，不在这里收已有预览：
        //   已显示的预览由 FSM 心跳的「光标离开原图 → 淡出」负责收回（即「移开鼠标才收回」）。
        //   因此本函数下面的 HOVER_NONE 分支全部保留原样，闸门只落在「发起 HOVER / 排显示计时器」的点上。
        // 网页自身进入灯箱后：旧的 hover 放大立即收起，且灯箱内部图片不再触发新的放大。
        if (isImageInLightboxMode(t)) {
            noteHoverMiss('网站自己的图片查看器已打开，脚本主动让位', t, true);
            zoomFSM.dispatch('HOVER_NONE', { x, y, force: true });
            return;
        }
        if (t && t.closest && t.closest('#zoomDockZone, #izModalOverlay, #izIntroOverlay, #izUpdateNotice, #izHelpModal')) {
            zoomFSM.dispatch('HOVER_NONE', { x, y });
            return;
        }
        if (t && t.closest && t.closest('.image-zoom-container')) return;
        // ★ 视频悬停预览优先：命中视频/视频卡片时，图片悬停逻辑让位（避免缩略图被顶出来）
        if (videoPreviewModule.handleHover(x, y, t)) {
            noteHoverMiss('命中视频预览，图片预览让位', t, true);
            zoomFSM.dispatch('HOVER_NONE', { x, y });
            return;
        }
        // 跨 frame 仲裁：别的 frame 有 ACTIVE 预览时本 frame 让位（只拦新触发，不打断已有预览）。
        // 自己已 ACTIVE 时 arbiterCanAcquire 仍为 true（自己的心跳不算「别人」），切图不受影响。
        if (!zoomFSM.hasActiveZoom() && !arbiterCanAcquire()) {
            noteHoverMiss('其他 frame 有活动预览，本 frame 让位', t, true);
            zoomFSM.dispatch('HOVER_NONE', { x, y });
            return;
        }
        let img = null;

        // 路径A：target 是 img（可见 + 在矩形内 + 未被裁出可视区）
        if (t && t.tagName === 'IMG' && isImgVisibleNow(t) &&
            inRect(x, y, t.getBoundingClientRect()) && !isImgClippedAway(t)) img = t;

        // 路径B：命中栈选图
        if (!img) img = pickVisibleImgUnderPoint(x, y);

        // 路径B+：stretched-link / card-link 整卡链接桥接
        if (!img && t && t.closest) {
            const link = t.closest('a.stretched-link, a.card-link');
            if (link) {
                let node = link.parentElement, hops = 0;
                while (node && node !== document.body && hops < 4) {
                    for (const cImg of node.querySelectorAll('img')) {
                        // ★ 自有 UI 隔离：放大层 img 不作为桥接目标
                        if (cImg.closest && cImg.closest('.image-zoom-container')) continue;
                        if (isImgVisibleNow(cImg) && !isImgClippedAway(cImg) && inRect(x, y, cImg.getBoundingClientRect())) {
                            img = cImg;
                            break;
                        }
                    }
                    if (img) break;
                    node = node.parentElement;
                    hops++;
                }
            }
        }

        // 路径B++：同一 <a> 内的标题/文本桥接
        // 仅在链接内恰好存在 1 张合格图片、且没有按钮/表单控件时启用，
        // 避免把普通导航、商品操作区等整卡误判成图片触发区。
        if (!img && t && t.closest) {
            const anchor = t.closest('a');
            if (anchor && anchor !== document.body && anchor !== document.documentElement) {
                const ar = anchor.getBoundingClientRect();
                if (inRect(x, y, ar)) {
                    const hasInteractive = !!anchor.querySelector('button,input,select,textarea,[role="button"],[role="menuitem"]');
                    if (!hasInteractive) {
                        const candidates = Array.from(anchor.querySelectorAll('img')).filter(cImg =>
                            !cImg.closest('.image-zoom-container') &&
                            isImgVisibleNow(cImg) &&
                            !isImgClippedAway(cImg) &&
                            cImg.naturalWidth > 0 &&
                            cImg.naturalHeight > 0
                        );
                        if (candidates.length === 1) {
                            const cImg = candidates[0];
                            const cr = cImg.getBoundingClientRect();
                            if (isZoomableSize(cImg, cr)) {
                                img = cImg;
                            }
                        }
                    }
                }
            }
        }

        // 路径C：遮罩盖图 —— 局部扫描
        if (!img) {
            if (t && t !== document.body && isHoverBlocker(t) && !canPierceBlocker(t) && !isImgCardCover(t, x, y)) {
                noteHoverMiss('图片被页面遮罩挡住，可在「站点适配」里加规则', t, true);
                zoomFSM.dispatch('HOVER_NONE', { x, y });
                return;
            }
            const scope = (t && t.closest && t.closest('a, article, section, li, picture, div[class]')) || document;
            const imgs = scope.querySelectorAll('img');
            for (const im of imgs) {
                // ★ 自有 UI 隔离：scope=document 时会扫到放大层自身 img，
                // 否则将自举 HOVER → 对放大图再开实例（图上叠图）
                if (im.closest && im.closest('.image-zoom-container')) continue;
                const r = im.getBoundingClientRect();
                if (r.width >= 80 && r.height >= 80 && isZoomableSize(im, r) &&
                    inRect(x, y, r) && isImgVisibleNow(im) && !isImgClippedAway(im)) {
                    img = im;
                    break;
                }
            }
        }

        // ★ 细长条幅（超宽横幅/超窄竖条）：无放大意义 → 直接判为无目标。
        //   在这里统一收口，路径 A~C 全覆盖；同时避免被标记成已处理图。
        let missNoted = false;
        if (img && isStripLikeImg(img)) {
            noteHoverMiss('图片是细长条幅，已跳过', img, true);
            img = null;
            missNoted = true;
        }

        // ★「按住键才触发」闸门（只拦新建）：未按住触发键时，本张图不发起 HOVER → 落到下面的 HOVER_NONE。
        //   HOVER_NONE 自带「光标仍在当前预览的源图上就保持」的保活判断 ⇒ 已显示的预览既不会被误收，
        //   也无需额外 force-hide；光标一离开源图，它自然会淡出（正是「移开鼠标才收回」）。
        if (img && holdTriggerBlocksNew()) {
            noteHoverMiss('「按一下才触发」未按触发键', img, true);
        }
        if (img && !holdTriggerBlocksNew()) {
            if (!img.classList.contains('image-zoom-processed')) processImage(img);
            if (img.classList.contains('image-zoom-processed')) {
                zoomFSM.dispatch('HOVER', { img, x, y });
                // 已经成功进入预览流程：上一条失败原因不再代表“最近未触发”。
                if (zoomFSM.state !== 'IDLE') lastHoverMiss = null;
                return;
            }
            noteHoverMiss('图片未通过可放大校验（尺寸/加载/站点规则）', img, true);
        } else if (!img && !missNoted && !(t && t.closest && t.closest('#zoomDockZone, #izModalOverlay, #izIntroOverlay, #izUpdateNotice, #izHelpModal'))) {
            noteHoverMiss(
                (t && t.tagName === 'IMG')
                    ? '光标下的图片尺寸/可见性不满足条件'
                    : '光标下没有找到可预览图片（可能被遮罩挡住或图片未加载）',
                t,
                !!(t && t.tagName === 'IMG')
            );
        }
        zoomFSM.dispatch('HOVER_NONE', { x, y });
    }


    // 5. 核心：单实例状态机 zoomFSM
    // 保存图片：文件名模板 {标题}_{宽}x{高}.{扩展名}
    const SAFE_NAME_MAX = 100;

    // 去掉文件系统不接受的字符、压缩空白、限制长度
    function sanitizeFileName(s) {
        return String(s || '')
            .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
            .replace(/[\r\n\t]+/g, ' ')
            .replace(/\s+/g, ' ')
            .replace(/^[.\s]+|[.\s]+$/g, '')
            .slice(0, SAFE_NAME_MAX)
            .trim();
    }

    // 从 URL 推断扩展名；data: URL 走 MIME
    function guessExt(url) {
        const u = String(url || '');
        const dm = u.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)/i);
        if (dm) {
            const sub = (dm[1].split('/')[1] || '').split('+')[0] || 'jpg';
            return sub.replace('jpeg', 'jpg').toLowerCase();
        }
        try {
            const p = new URL(u, location.href).pathname;
            const m = p.match(/\.([a-z0-9]{2,5})$/i);
            if (m) return m[1].toLowerCase().replace('jpeg', 'jpg');
        } catch (e) { }
        return 'jpg';
    }

    // 取「被保存的那张图」的像素尺寸：优先预览图（高清升级后即高清尺寸），
    // 但黑边裁剪会把 imgEl.src 换成 blob:，那时尺寸不代表原始文件 → 回落到源图尺寸。
    function savedImageSize(inst) {
        const z = inst && inst.imgEl, s = inst && inst.sourceImg;
        const zSrc = (z && z.src) || '';
        if (z && z.naturalWidth > 0 && zSrc.indexOf('blob:') !== 0) {
            return { w: z.naturalWidth, h: z.naturalHeight };
        }
        if (s && s.naturalWidth > 0) return { w: s.naturalWidth, h: s.naturalHeight };
        return { w: 0, h: 0 };
    }

    // ---------------- 图集 ZIP 打包（手写最小实现：store 模式 + CRC32，不引第三方库） ----------------
    // 说明：图片已是压缩格式（jpg/png），ZIP store（不二次压缩）体积几乎无差，还能省 ~90KB 的 jszip。
    const ZIP_CRC_TABLE = (function () {
        const t = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            t[n] = c >>> 0;
        }
        return t;
    })();
    function zipCrc32(bytes) {
        let c = 0xFFFFFFFF;
        for (let i = 0; i < bytes.length; i++) c = ZIP_CRC_TABLE[(c ^ bytes[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    // files: [{ name:string, data:Uint8Array }] → Blob（标准 ZIP，资源管理器/解压软件均可打开）
    function makeZipBlob(files) {
        const enc = new TextEncoder();
        const chunks = [], central = [];
        let offset = 0;
        files.forEach(function (f) {
            const nameBytes = enc.encode(f.name);
            const crc = zipCrc32(f.data), sz = f.data.length;
            const lh = new DataView(new ArrayBuffer(30));
            lh.setUint32(0, 0x04034b50, true);   // local file header signature
            lh.setUint16(4, 20, true);           // version needed
            lh.setUint16(6, 0x0800, true);       // UTF-8 文件名标志
            lh.setUint16(8, 0, true);            // store
            lh.setUint16(10, 0, true); lh.setUint16(12, 0, true); // time/date（留空即可）
            lh.setUint32(14, crc, true);
            lh.setUint32(18, sz, true); lh.setUint32(22, sz, true);
            lh.setUint16(26, nameBytes.length, true); lh.setUint16(28, 0, true);
            chunks.push(new Uint8Array(lh.buffer), nameBytes, f.data);
            const ch = new DataView(new ArrayBuffer(46));
            ch.setUint32(0, 0x02014b50, true);   // central directory signature
            ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
            ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
            ch.setUint16(12, 0, true); ch.setUint16(14, 0, true);
            ch.setUint32(16, crc, true);
            ch.setUint32(20, sz, true); ch.setUint32(24, sz, true);
            ch.setUint16(28, nameBytes.length, true);
            ch.setUint32(42, offset, true);
            central.push(new Uint8Array(ch.buffer), nameBytes);
            offset += 30 + nameBytes.length + sz;
        });
        let centralSize = 0;
        central.forEach(function (c) { centralSize += c.length; });
        const eocd = new DataView(new ArrayBuffer(22));
        eocd.setUint32(0, 0x06054b50, true);
        eocd.setUint16(8, files.length, true); eocd.setUint16(10, files.length, true);
        eocd.setUint32(12, centralSize, true);
        eocd.setUint32(16, offset, true);
        return new Blob(chunks.concat(central, [new Uint8Array(eocd.buffer)]), { type: 'application/zip' });
    }
    // 抓单张图的字节：同源/CORS 放行的直接 fetch；防盗链/跨域回退 GM_xmlhttpRequest（复用 blob 缓存）
    async function fetchImageBytes(url) {
        try {
            const res = await fetch(url, { credentials: 'omit' });
            if (res.ok) {
                const buf = await res.arrayBuffer();
                if (buf.byteLength > 0) return new Uint8Array(buf);
            }
        } catch (e) { }
        const blobUrl = await gmFetchBlobUrl(url);   // 抛错则由调用方跳过该张
        const res2 = await fetch(blobUrl);
        return new Uint8Array(await res2.arrayBuffer());
    }
    // 把整组图集打包成 ZIP 并下载
    async function downloadGalleryZipFor(inst) {
        if (!inst || !inst.galleryList || inst.galleryList.length < 2) { showToast('当前不是图集', 1200); return true; }
        const list = inst.galleryList.filter(function (im) { return im && im.isConnected !== false; });
        if (!list.length) { showToast('图集内容不可用', 1500); return true; }
        showToast('图集打包中（' + list.length + ' 张）…', 2500);
        let host = '';
        try { host = location.hostname.replace(/^www\./, ''); } catch (e) { }
        const zipName = sanitizeFileName('图集_' + host + '_' + list.length + '张_' + (document.title || '').slice(0, 30)) + '.zip';
        const files = [];
        let okN = 0;
        for (let i = 0; i < list.length; i++) {
            const im = list[i];
            let u = '';
            try { u = new URL(im.currentSrc || im.src || '', location.href).href; } catch (e) { u = im.src || ''; }
            if (!u) continue;   // blob:/data: 也能被 fetch 直接读取，无需排除
            try {
                const bytes = await fetchImageBytes(u);
                if (!bytes || !bytes.length) continue;
                let base = '';
                try { base = decodeURIComponent((new URL(u)).pathname.split('/').pop() || ''); } catch (e) { base = ''; }
                base = sanitizeFileName(base) || ('img_' + (i + 1));
                // 防重名：同包内同名加序号
                if (files.some(function (x) { return x.name === base; })) {
                    base = base.replace(/(\.[^.]+)?$/, '_' + (i + 1) + '$1');
                }
                files.push({ name: base, data: bytes });
                okN++;
            } catch (e) { /* 单张失败跳过，不阻塞整包 */ }
        }
        if (!okN) { showToast('打包失败：一张都没抓到', 2000); return true; }
        try {
            const blob = makeZipBlob(files);
            const objUrl = URL.createObjectURL(blob);
            downloadViaAnchor(objUrl, zipName);
            setTimeout(function () { URL.revokeObjectURL(objUrl); }, 30000);
            showToast('已打包 ' + okN + '/' + list.length + ' 张：' + zipName, 2400);
        } catch (e) { showToast('打包失败：' + (e && e.message || e), 2000); }
        return true;
    }

    // ---------------- 反馈：预览激活时留一份小尺寸截图（仅本地，供「反馈问题」附带） ----------------
    let lastPreviewShotData = null;   // dataURL(PNG)；跨域直连图会污染 canvas → 抓不到就留空
    let lastPreviewShotImg = null;    // 最近一次预览的 <img>；只记引用，等反馈时再编码，避免打断入场动画
    function rememberPreviewShot(inst) {
        const im = inst && inst.imgEl;
        lastPreviewShotImg = (im && im.naturalWidth) ? im : null;
        lastPreviewShotData = null;
    }
    // 反馈时才同步编码 PNG。预览已收起也能从 <img> 的已解码帧取图；跨域污染/已释放则静默返回 null。
    function ensurePreviewShotData() {
        if (lastPreviewShotData) return lastPreviewShotData;
        const im = lastPreviewShotImg;
        if (!im || !im.naturalWidth) return null;
        try {
            const MAXS = 900;
            const f = Math.min(1, MAXS / Math.max(im.naturalWidth, im.naturalHeight));
            const cv = document.createElement('canvas');
            cv.width = Math.max(1, Math.round(im.naturalWidth * f));
            cv.height = Math.max(1, Math.round(im.naturalHeight * f));
            cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
            lastPreviewShotData = cv.toDataURL('image/png');
            return lastPreviewShotData;
        } catch (e) { return null; }   // canvas 被跨域污染等情况：静默放弃截图
    }

    function buildDownloadName(inst, url) {
        const s = inst && inst.sourceImg;
        let title = '';
        try { title = (document.title || '').trim(); } catch (e) { }
        if (!title && s) title = (s.alt || '').trim();
        title = sanitizeFileName(title) || 'image';
        const size = savedImageSize(inst);
        const dim = (size.w > 0 && size.h > 0) ? ('_' + size.w + 'x' + size.h) : '';
        return title + dim + '.' + guessExt(url);
    }

    // 降级下载：<a download>。同源可直接落盘；跨域时浏览器多半改为「另存为」，
    // 这是在不引入额外权限的前提下能做到的最好结果。
    function downloadViaAnchor(url, name) {
        try {
            const a = document.createElement('a');
            a.href = url;
            a.download = name;
            a.rel = 'noopener';
            a.style.display = 'none';
            (document.body || document.documentElement).appendChild(a);
            a.click();
            setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); }, 0);
            showToast('已开始下载：' + name, 1800);
        } catch (e) {
            showToast('保存失败', 1600);
        }
    }

    // ---------------- 复制 ----------------

    // 复制文本：GM_setClipboard 优先 → navigator.clipboard → 临时 textarea
    function copyTextLegacy(text) {
        try {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;left:-9999px;top:0';
            (document.body || document.documentElement).appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            if (ta.parentNode) ta.parentNode.removeChild(ta);
            return !!ok;
        } catch (e) { return false; }
    }

    function copyText(text) {
        return new Promise(function (resolve) {
            try {
                if (typeof GM_setClipboard === 'function') { GM_setClipboard(text, 'text'); resolve(true); return; }
            } catch (e) { }
            try {
                if (navigator.clipboard && navigator.clipboard.writeText) {
                    navigator.clipboard.writeText(text).then(
                        function () { resolve(true); },
                        function () { resolve(copyTextLegacy(text)); }
                    );
                    return;
                }
            } catch (e) { }
            resolve(copyTextLegacy(text));
        });
    }

    // 复制图片本体：canvas → blob → ClipboardItem。
    // ⚠️ 跨域且未开放 CORS 的图片会污染 canvas，此时浏览器必然拒绝（安全限制，脚本无法绕过）。
    function copyImageBody(inst) {
        return new Promise(function (resolve) {
            const img = inst && inst.imgEl;
            if (!img || !img.naturalWidth) { resolve('noimg'); return; }
            if (!(window.ClipboardItem && navigator.clipboard && navigator.clipboard.write)) { resolve('unsupported'); return; }
            let canvas;
            try {
                canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth;
                canvas.height = img.naturalHeight;
                canvas.getContext('2d').drawImage(img, 0, 0);
            } catch (e) { resolve('tainted'); return; }
            try {
                canvas.toBlob(function (blob) {
                    if (!blob) { resolve('noblob'); return; }
                    navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]).then(
                        function () { resolve('ok'); },
                        function () { resolve('writefail'); }
                    );
                }, 'image/png');
            } catch (e) { resolve('tainted'); }   // 污染 canvas 调 toBlob 会抛 SecurityError
        });
    }

    // 图集识别：从当前图往上找祖先，第一个包含 ≥2 张「可见且够大」图片的层即图集容器（上溯上限 GALLERY_MAX_DEPTH 层）。
    const GALLERY_MAX = 80;
    const GALLERY_MIN_PX = 60;
    // 上溯层数上限 8：覆盖表格化/深嵌套布局（图集容器常在第 6~7 层祖先），同时避免把整页图片算成一个图集。
    const GALLERY_MAX_DEPTH = 8;

    function isGalleryCandidate(el) {
        if (!el || !el.isConnected) return false;
        if (el.closest && el.closest('.image-zoom-container')) return false;
        const r = el.getBoundingClientRect();
        if (r.width < GALLERY_MIN_PX || r.height < GALLERY_MIN_PX) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && st.opacity !== '0';
    }

    // 返回按文档顺序排列的图集列表；识别不到就返回只含自身的一项
    function collectGalleryImages(img) {
        if (!img || !img.isConnected) return [];
        let root = img.parentElement;
        for (let depth = 0; depth < GALLERY_MAX_DEPTH && root && root !== document.body; depth++) {
            const imgs = Array.prototype.slice.call(root.querySelectorAll('img')).filter(isGalleryCandidate);
            if (imgs.length >= 2) {
                if (imgs.indexOf(img) < 0) imgs.unshift(img);
                return imgs.slice(0, GALLERY_MAX);
            }
            root = root.parentElement;
        }
        return [img];
    }

    // 图片全屏的底板：全屏时铺满屏幕，退出时淡出（元素常驻复用，避免反复建删）
    function fsBackdrop() {
        let el = document.getElementById('hvFsBackdrop');
        if (!el) {
            el = document.createElement('div');
            el.id = 'hvFsBackdrop';
            el.setAttribute('aria-hidden', 'true');
            (document.body || document.documentElement).appendChild(el);
        }
        return el;
    }

    // 刚退出全屏的时刻：浏览器自己的 Esc 会先退全屏，再把这个 Esc 派发给页面，
    // 若不认这一下，就会出现「一次 Esc 把全屏和预览一起关掉」。
    let lastFsExitAt = 0;

    // 进出全屏时重算预览的缩放基准（zoomFSM 在后面才定义，所以包 try/catch 防 TDZ）
    document.addEventListener('fullscreenchange', () => {
        try {
            if (!document.fullscreenElement) {
                lastFsExitAt = Date.now();
                const bd = document.getElementById('hvFsBackdrop');
                if (bd) bd.classList.remove('on');
            }
        } catch (e) { }
        try {
            if (!zoomFSM || !zoomFSM.hasActiveZoom()) return;
            zoomFSM.dispatch('FULLSCREEN_LAYOUT', { on: !!document.fullscreenElement });
        } catch (e) { }
    });

    // 单次出现位置覆盖：若用户设「屏幕居中」，下一次图片预览临时改用「原图周围」（避免挡住站点自带视频预览），
    // 仅生效一次、不写回 config。装载点：视频预览关闭时 / 视频预览开关关闭且悬停卡片时。
    const PLACE_ONCE_WINDOW = 5000;   // 触发后多久内有效（够用户重新移到图上；过期自动作废）
    let placeOnce = null;          // 'around' | null
    let placeOnceAt = 0;

    // ★「锁定放大图」：一次性豁免，只对**当前这一次显示**生效。
    //   按一下锁定键 → 移开原图、滚动页面、切走应用都不再收起；再按一次、或任意鼠标键按下 → 收起。
    //   图一旦收起（不管什么原因），锁定自动作废，下次放大要重新按。
    // ★ 锁定期间按 ←/→ 的轻提示：节流 1.5s（连按不至于刷屏），顺带把解锁键名带上。
    let lockBlockedToastAt = 0;
    function notifyLockedGallery() {
        const now = Date.now();
        if (now - lockBlockedToastAt < 1500) return;
        lockBlockedToastAt = now;
        try { showSaveToast('已锁定，先按 ' + lockKeyName() + ' 解锁再翻页'); } catch (e) { }
    }

    function lockKeyName() {
        try {
            const list = (config && config.keymap && config.keymap.lock) || KEYMAP_DEFAULTS.lock;
            return displayKeyName((list && list[0]) || 'l');
        } catch (e) { return 'l'; }
    }
    // 锁定标签的小挂锁：细描边矢量，跟品牌蓝走，不用 emoji（emoji 在不同系统里字形差太多）
    const LOCK_ICON_SVG = '<span class="hv-lock-ic"><svg viewBox="0 0 24 24" fill="none" '
        + 'stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">'
        + '<rect x="4.9" y="10.1" width="14.2" height="10.7" rx="3"/>'
        + '<path d="M8.5 10.1V7.5a3.5 3.5 0 0 1 7 0v2.6"/>'
        + '<circle cx="12" cy="15.4" r="1.15" fill="currentColor" stroke="none"/>'
        + '</svg></span>';
    // 放大图右上角的常显轻标签：不遮挡画面，键位改了文案自动跟着变
    function paintLockChip(inst, on) {
        if (!inst || !inst.container) return;
        const c = inst.container;
        let chip = c.querySelector('.hv-lock-chip');
        if (!on) { if (chip) chip.remove(); return; }
        if (!chip) {
            chip = document.createElement('div');
            chip.className = 'hv-lock-chip';
            chip.setAttribute('aria-hidden', 'true');
            c.appendChild(chip);
        }
        const k = lockKeyName();
        chip.innerHTML = LOCK_ICON_SVG
            + '<span class="hv-lock-main">' + (isEnUI() ? 'Locked' : '已锁定') + '</span>'
            + '<span class="hv-lock-sep"></span>'
            + '<span class="hv-lock-hint">' + (isEnUI() ? 'press ' : '再按 ')
            + '<span class="hv-lock-key">' + escapeHtml(k) + '</span> '
            + (isEnUI() ? 'to unlock · click to close' : '解锁 · 点击收起') + '</span>';
        // 下一帧再上 on：容器本身是 opacity:0 淡入的，跟着一起出现更自然
        requestAnimationFrame(function () { if (chip && chip.isConnected) chip.classList.add('on'); });
    }

    const zoomFSM = (function() {
        const S = Object.freeze({ IDLE:'IDLE', PENDING:'PENDING', SHOWING:'SHOWING', ACTIVE:'ACTIVE', FADING:'FADING' });
        let state = S.IDLE;
        let instance = null;      // 唯一活实例
        // 按下 F 到 fullscreenchange 之间有一个空窗：真浏览器会先派 mouseout/blur（光标交给顶层），
        // 若不认这段空窗，预览会在「已经按了 F、但全屏还没生效」的瞬间被收掉。带超时兜底，请求失败不长期冻结裁决。
        let fsPendingUntil = 0;
        let lockOn = false;       // ★ 是否处于「锁定」状态
        let lockInst = null;      // ★ 锁在哪一个实例上：实例换了（翻页/换图/新一次放大）锁定自然失效
        let oversizeHintShown = false;   // 固定倍数超屏说明每次开页只提示一次，避免每张图都弹
        let generation = 0;       // 代际计数：每次目标变化/离开/切换 +1，旧异步任务据此丢弃
        let currentAbort = null;  // 当前在途媒体加载的取消控制器（leave/switch 时 abort）
        let pendingImg = null;    // PENDING 中等待的图
        let pendingTimer = null;
        let pendingFails = 0;     // 心跳连续失败计数（容忍轮播动画的瞬时错位）
        let pendingGraceUsed = false; // TIMER_FIRE 宽限重试是否已用
        let wheelTicking = false, lastWheelEvent = null;

        function clearPending() {
            if (pendingTimer) { clearTimeout(pendingTimer); pendingTimer = null; }
            hideHoverWaitIndicator();
            pendingImg = null;
            pendingImageForIndicator = null;
            pendingFails = 0;
            pendingGraceUsed = false;
        }

        // 预览过渡动画（入场 / 收起）：容器 transform 由 applyZoom 独占，动画只作用于图片与装饰层；
        // 动画结束一律「先写内联终态 → 再释放动画」，不用 commitStyles。方案：dock / spotlight / fade。
        const PT_EASE = 'cubic-bezier(.16,1,.3,1)';
        const PT_SP_EASE = 'cubic-bezier(.3,1.25,.3,1)'; // spotlight 用爆感缓动：快速冲进 + 轻微回弹过冲（区别于 dock 的顺滑滑行）
        // 两套方案的性格参数：dock = 整体位移（慢而长，320~560）；spotlight = 光圈收敛（快而收，220~380）。
        const PT_DUR = { dock: 420, spotlight: 380 };
        // 聚焦专用缓动：先快后稳地收住（与 dock 的顺滑滑行明显区分）
        // 可调：cubic-bezier(.2,.7,.3,1)=干脆收敛；(.34,1.2,.64,1)=带一点过冲的“聚拢”
        const PT_AP_EASE = 'cubic-bezier(.2,.7,.3,1)';
        // 聚焦时图片的起始缩放（1 = 不做缩放；0.90~0.97 越小“从内向外长”越明显）
        const PT_AP_SCALE = 0.94;
        // 聚焦时图片的位移占比（0 = 完全不位移、纯靠光圈；0.15 = 带一点轻微靠拢；建议 ≤0.2）
        const PT_AP_SHIFT = 0.06;
        // 聚焦时图片的起始不透明度（0.2~0.5；越低越像“从光里浮出来”）
        const PT_AP_OPACITY = 0.35;
        const PT_LAG = 90;              // 辅助层（外壳/信息栏）与主体的时序差
        // 收起动画结束后的清理缓冲（建议 30~80；过大=残留可见，过小=可能截断最后一帧）
        const PT_CLEANUP = 40;
        let ptToken = 0;                // 每次进入/收起领新号；旧流程过期即退让

        function ptReducedMotion() { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
        function ptMode() {
            const m = config.previewTransition;
            return (!m || !PT_DUR[m] || ptReducedMotion()) ? 'fade' : m;
        }
        // FLIP 几何：从「原图当前 rect」到「放大图当前 rect」
        function ptGeom(inst) {
            try {
                const im = inst && inst.imgEl, src = inst && inst.sourceImg;
                if (!im || !src || !src.isConnected) return null;
                if ((((Number(inst.rotation) || 0) % 360) + 360) % 360 !== 0 || inst.flipH || inst.flipV) return null;
                const ir = im.getBoundingClientRect(), sr = src.getBoundingClientRect();
                if (!(ir.width > 2 && ir.height > 2 && sr.width > 2 && sr.height > 2)) return null;
                return {
                    dx: (sr.left + sr.width / 2) - (ir.left + ir.width / 2),
                    dy: (sr.top + sr.height / 2) - (ir.top + ir.height / 2),
                    s: Math.max(0.02, sr.width / ir.width),
                    src: { l: sr.left, t: sr.top, w: sr.width, h: sr.height },
                    dst: { l: ir.left, t: ir.top, w: ir.width, h: ir.height }
                };
            } catch (e) { return null; }
        }
        function ptTf(dx, dy, s) { return 'translate(' + Math.round(dx) + 'px,' + Math.round(dy) + 'px) scale(' + s.toFixed(4) + ')'; }
        // spotlight 光圈半径：圆心到四角的最远距离作完整半径，确保绽开后完全覆盖图片不露边；起始半径取极小值。
        function ptSpotRadius(im, lx, ly) {
            try {
                const elW = im.offsetWidth || im.clientWidth || 0;
                const elH = im.offsetHeight || im.clientHeight || 0;
                const dx = Math.max(lx, elW - lx);   // 圆心到左/右两侧较远者
                const dy = Math.max(ly, elH - ly);   // 圆心到上/下两侧较远者
                const full = Math.ceil(Math.sqrt(dx * dx + dy * dy)) + 4;   // 到最远角 + 余量
                const tiny = Math.max(2, Math.round(Math.min(elW, elH) * 0.04));
                return { tiny: tiny, full: full };
            } catch (e) { return { tiny: 2, full: 9999 }; }
        }
        // 清掉元素上全部 WAAPI 动画（含 fill:forwards 的旧动画）。快速连续悬停/切图时旧动画
        // 未 settle 就会叠加新动画，fill 帧 + 合成层堆积 → 残影；这里统一释放。
        function ptClearAnim(el) {
            if (!el) return;
            try { el.getAnimations().forEach(function (x) { x.cancel(); }); } catch (e) { }
        }
        // 落定（入场）：先写内联终态（此刻被动画 fill 压住，视觉无变化）再释放动画
        function ptSettleIn(inst, a, clearClip) {
            try {
                const im = inst.imgEl, c = inst.container;
                if (im) {
                    im.style.transform = 'none'; im.style.opacity = '1'; if (clearClip) im.style.clipPath = 'none';
                    ptClearAnim(im);   // ★ 释放 img 上全部动画（不止传入的 a），杜绝旧 fill 帧残留
                }
                if (c) {
                    c.style.transition = '';   // 落位后恢复，fade 模式/非动画路径仍用原来的 CSS 淡入
                    c.querySelectorAll('.hv-hull, .hv-capbar').forEach(function (el) {
                        el.style.transform = 'none'; el.style.opacity = '1';
                        ptClearAnim(el);
                    });
                }
                if (a) a.cancel();
            } catch (e) { }
        }
        // ★ spotlight「炸开」：在源图中心生成一个径向白光，scale 0→爆散→淡出。
        //   独立浮层（不裁剪图片本身）→ 动画结束彻底移除节点，杜绝「光斑残留/全图一圈」。
        //   lx/ly 为源图中心在容器内的坐标（本函数在容器内绝对定位）。
        function ptFlare(c, lx, ly, size, D, entering) {
            try {
                const f = document.createElement('div');
                f.className = 'hv-flare';
                f.setAttribute('aria-hidden', 'true');
                Object.assign(f.style, {
                    position: 'absolute', left: (lx - size / 2) + 'px', top: (ly - size / 2) + 'px',
                    width: size + 'px', height: size + 'px',
                    borderRadius: '50%',
                    background: 'radial-gradient(circle, rgba(255,255,255,.96) 0%, rgba(196,220,255,.6) 38%, rgba(150,190,255,0) 68%)',
                    pointerEvents: 'none', zIndex: '2', willChange: 'transform,opacity', opacity: entering ? '0' : '1'
                });
                (c || document.body).appendChild(f);
                // 进场：白光瞬间爆开到最大（scale 冲过 1）再轻微回缩、同时整体淡出 —— 炸开感
                // 出场：白光在源点再闪一下随即收拢消散
                const frame = entering
                    ? [{ transform: 'scale(0)', opacity: 0 },
                       { transform: 'scale(1.25)', opacity: .95, offset: .42 },
                       { transform: 'scale(1)', opacity: 0 }]
                    : [{ transform: 'scale(1.1)', opacity: .9 },
                       { transform: 'scale(.85)', opacity: .5, offset: .45 },
                       { transform: 'scale(0)', opacity: 0 }];
                const tot = entering ? Math.max(360, D) : D;
                const a = f.animate(frame, { duration: tot, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'forwards' });
                setTimeout(function () {
                    try { a.cancel(); if (f.parentNode) f.parentNode.removeChild(f); } catch (e) { }
                }, tot + 90);
            } catch (e) { }
        }
        function ptAux(c, D, entering) {
            // ★ 只负责信息栏（capbar）。外壳（hull）由各分支内联处理（dock 跟图 FLIP、
            //   spotlight 独立淡入/淡出），这里不再重复动画 —— 避免两条 fill:forwards 叠加，
            //   离场时 ptAux 的首关键帧 opacity:1 会把已淡出的 hull 拉回 → 残影。
            const bar = c.querySelector('.hv-capbar');
            if (bar) {
                if (entering) bar.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 240, delay: Math.max(60, D - 110), easing: PT_EASE, fill: 'forwards' });
                else bar.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: PT_EASE, fill: 'forwards' });
            }
        }
        function ptEnter(inst) {
            const mode = ptMode();
            if (mode === 'fade') return false;
            const geom = ptGeom(inst);
            if (!geom) return false;
            const c = inst.container, im = inst.imgEl;
            if (!c || !im) return false;
            const D = PT_DUR[mode], tk = ++ptToken;
            try {
                // ★ 先释放上轮遗留动画再入场 —— 防止快速悬停/切图时旧 fill 帧叠加产生残影
                ptClearAnim(im);
                ptClearAnim(c.querySelector('.hv-hull'));
                ptClearAnim(c.querySelector('.hv-capbar'));
                im.style.clipPath = 'none';
                c.style.opacity = '1';
                im.style.opacity = '1';
                im.style.transformOrigin = 'center center';
                // 容器自身的 opacity 过渡会和 WAAPI 叠加，多一层离屏合成；入场期间交给 WAAPI 直接置 1。
                c.style.transition = 'none';
                if (mode === 'dock') {
                    const a = im.animate([
                        { transform: ptTf(geom.dx, geom.dy, geom.s), opacity: .25 },
                        { transform: 'none', opacity: 1 }
                    ], { duration: D, easing: PT_EASE, fill: 'forwards' });
                    const hull = c.querySelector('.hv-hull');
                    if (hull) hull.animate([                                // 外壳与图片同一条路径
                        { transform: ptTf(geom.dx, geom.dy, (geom.src.w + 20) / (geom.dst.w + 20)), opacity: 0 },
                        { transform: 'none', opacity: 1 }
                    ], { duration: D, easing: PT_EASE, fill: 'forwards' });
                    const bar = c.querySelector('.hv-capbar');
                    if (bar) bar.animate([{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'translateY(0)' }], { duration: 240, delay: Math.max(60, D - 110), easing: PT_EASE, fill: 'forwards' });
                    setTimeout(function () { if (ptToken === tk) ptSettleIn(inst, a, false); }, D + 90);
                } else { // spotlight：从原图绽开 —— 图片几乎不动（原地），
                    //   用 clip-path 圆形光圈从源点向外绽开 + 轻微缩放；白光爆闪作为增强保留。
                    //   与 dock 的区别：dock 是「整块滑行」，spotlight 是「原地聚焦」，肉眼可辨。
                    const cr = c.getBoundingClientRect();
                    const lx = (geom.src.l + geom.src.w / 2) - cr.left, ly = (geom.src.t + geom.src.h / 2) - cr.top;
                    const flareSize = Math.hypot(c.clientWidth, c.clientHeight) + 90;
                    // 光圈半径按「圆心到矩形最远角」计算（像素），避免百分比半径在圆心偏离时覆盖不全；
                    // 动画结束由 ptSettleIn 写 clipPath:none 清除，不残留。
                    const r0 = ptSpotRadius(im, lx, ly);
                    const a = im.animate([
                        { clipPath: 'circle(' + r0.tiny + 'px at ' + Math.round(lx) + 'px ' + Math.round(ly) + 'px)', transform: ptTf(geom.dx * PT_AP_SHIFT, geom.dy * PT_AP_SHIFT, PT_AP_SCALE), opacity: PT_AP_OPACITY },
                        { clipPath: 'circle(' + r0.full + 'px at ' + Math.round(lx) + 'px ' + Math.round(ly) + 'px)', transform: 'none', opacity: 1 }
                    ], { duration: D, easing: PT_AP_EASE, fill: 'forwards' });
                    // ★ 外壳不随图滑行（光圈的重点在光，不在移动的框）—— 与 dock 明显区分
                    const hull = c.querySelector('.hv-hull');
                    if (hull) hull.animate([{ opacity: 0 }, { opacity: 1 }], { duration: Math.min(220, D), easing: PT_EASE, fill: 'forwards' });
                    ptAux(c, D, true);
                    ptFlare(c, lx, ly, flareSize, D, true);               // ★ 源点白光爆闪 = 炸开感
                    setTimeout(function () { if (ptToken === tk) ptSettleIn(inst, a, true); }, D + 90);   // true = 落位后清除裁剪
                }
            } catch (e) { return false; }
            return true;
        }
        // 收起动画：返回实际时长（0 = 未接管，调用方退回纯淡出）
        function ptLeave(container) {
            const mode = ptMode();
            const inst = container && container.__zoomInstance;
            if (mode === 'fade' || !inst) return 0;
            const geom = ptGeom(inst);
            if (!geom) return 0;
            const im = inst.imgEl, D = PT_DUR[mode], tk = ++ptToken;
            try {
                // ★ 先清掉上轮入场动画，从 settle 后的内联状态反向收起，
                //   避免反向动画叠在旧的 forward 动画上 → 残影。
                ptClearAnim(im);
                ptClearAnim(container.querySelector('.hv-hull'));
                ptClearAnim(container.querySelector('.hv-capbar'));
                im.style.clipPath = 'none';
                // 起点取「当前实际状态」：动画中途被反向接管也不跳变
                const cs = getComputedStyle(im);
                const startTf = (cs.transform && cs.transform !== 'none') ? cs.transform : 'none';
                const startOp = isNaN(parseFloat(cs.opacity)) ? 1 : parseFloat(cs.opacity);
                let a;
                if (mode === 'dock') {
                    a = im.animate([
                        { transform: startTf, opacity: startOp },
                        { transform: ptTf(geom.dx, geom.dy, geom.s), opacity: 0 }
                    ], { duration: D, easing: PT_EASE, fill: 'forwards' });
                    const hull = container.querySelector('.hv-hull');
                    if (hull) hull.animate([
                        { transform: 'none', opacity: 1 },
                        { transform: ptTf(geom.dx, geom.dy, (geom.src.w + 20) / (geom.dst.w + 20)), opacity: 0 }
                    ], { duration: D, easing: PT_EASE, fill: 'forwards' });
                    ptAux(container, D, false);
                } else { // spotlight：光圈收拢（clip-path full→tiny）+ 轻微缩回收回 + 白光收拢
                    const cr = container.getBoundingClientRect();
                    const lx = (geom.src.l + geom.src.w / 2) - cr.left, ly = (geom.src.t + geom.src.h / 2) - cr.top;
                    const flareSize = Math.hypot(container.clientWidth, container.clientHeight) + 90;
                    const r0 = ptSpotRadius(im, lx, ly);
                    // ★ 收起终点用「完整 FLIP 几何」(dx/dy/s)：图片缩回原图所在位置。
                    //   光圈(clip-path) + 源点白光 + 缓动(PT_AP_EASE) 全部保留 —— 只把落点
                    //   从「原地微移 6%/0.94 缩放」改成「回到原图」，与 dock 的收起语义一致。
                    a = im.animate([
                        { clipPath: 'circle(' + r0.full + 'px at ' + Math.round(lx) + 'px ' + Math.round(ly) + 'px)', transform: startTf, opacity: startOp },
                        { clipPath: 'circle(' + r0.tiny + 'px at ' + Math.round(lx) + 'px ' + Math.round(ly) + 'px)', transform: ptTf(geom.dx, geom.dy, geom.s), opacity: 0 }
                    ], { duration: D, easing: PT_AP_EASE, fill: 'forwards' });
                    const hull = container.querySelector('.hv-hull');
                    if (hull) hull.animate([{ opacity: 1 }, { opacity: 0 }], { duration: Math.min(220, D), easing: PT_EASE, fill: 'forwards' });
                    ptAux(container, D, false);
                    ptFlare(container, lx, ly, flareSize, D, false);       // ★ 源点白光闪一下再收拢
                }
                setTimeout(function () {
                    if (ptToken !== tk) return;
                    // ⚠ 不能只 cancel 动画（会回弹到内联值 → 闪一下）。
                    //   正确顺序：写内联终态（被动画 fill 压住、视觉无变化）→ 释放动画 → 立刻隐藏/清理。
                    //   这样缩放结束的瞬间就回到稳定终态，不会留下“缩小后还停留一小段”的残影。
                    try { im.style.transform = 'none'; im.style.opacity = '0'; } catch (e) { }
                    ptClearAnim(im);
                    container.querySelectorAll('.hv-hull, .hv-capbar').forEach(function (el) {
                        try { el.style.transform = 'none'; el.style.opacity = '0'; } catch (e) { }
                        ptClearAnim(el);
                    });
                    // 光效浮层与合成层痕迹一并清掉（will-change 残留会在移除后短暂留影）
                    container.querySelectorAll('.hv-flare').forEach(function (f) { try { f.parentNode.removeChild(f); } catch (e) { } });
                    container.style.willChange = 'auto';
                    container.style.opacity = '0';
                }, D + PT_CLEANUP);
            } catch (e) { return 0; }
            return D;
        }

        function fadeOutContainer(container) {
            if (!container || !container.parentNode) return;
            container.dataset.izFading = '1';
            const zImg = container.querySelector('img');
            const ptDur = ptLeave(container);          // ★ 收起动画（0 = 未接管 → 退回纯淡出）
            if (!ptDur) {
                container.style.opacity = '0';
                if (zImg) { zImg.style.transform = 'scale(.6)'; zImg.style.opacity = '0'; }
            }
            if (zImg && zImg.__zoomBlobUrl) {
                URL.revokeObjectURL(zImg.__zoomBlobUrl);
                zImg.__zoomBlobUrl = null;
            }
            setTimeout(() => {
                if (container.parentNode) container.parentNode.removeChild(container);
            // ptLeave 已在 D+PT_CLEANUP 复位并隐藏内容，这里再留一点余量即可移除节点
            }, ptDur ? (ptDur + PT_CLEANUP + 30) : FADE_MS);
        }

        // 按图片当前的天然比例，在容器内做一次 contain 适配（非滚轮模式专用）。
        // 算法与 cropBlackBars 的非滚轮分支保持一致，确保两条路径结果相同。
        function refitInstanceImage(inst) {
            if (!inst || !inst.container || !inst.imgEl) return;
            const box = inst.container, im = inst.imgEl;
            const nw0 = Number(im.naturalWidth) || 0, nh0 = Number(im.naturalHeight) || 0;
            const ratio = (nw0 > 0 && nh0 > 0) ? (nw0 / nh0)
                : (Number(inst.imageRatio) > 0 ? inst.imageRatio : 0);
            if (!(ratio > 0)) return;
            const bw = box.clientWidth, bh = box.clientHeight;
            if (!(bw > 0 && bh > 0)) return;
            let nw = bw, nh = Math.round(bw / ratio);
            if (nh > bh) { nh = bh; nw = Math.round(bh * ratio); }
            im.style.width = nw + 'px';
            im.style.height = nh + 'px';
            im.style.left = Math.round((bw - nw) / 2) + 'px';
            im.style.top = Math.round((bh - nh) / 2) + 'px';
        }

        // 信息栏（capbar）挂在容器下方不占高度：自适应尺寸须把它 + 12px 间距一并从「图片可用高度」里预留，保证整体不超视口。
        function capbarReserve() {
            try {
                if (!config.showImageInfo) return 0;
                const bar = document.querySelector('.image-zoom-container .hv-capbar');
                // 量不到时（建实例/换图早期信息栏尚未构建）按两行图说的兜底高度 56px 预留。
                const bh = (bar && bar.offsetHeight) ? bar.offsetHeight : 56;
                return bh + 12;                                                // 12 = 容器与信息栏的间距
            } catch (e) { return 0; }
        }
        // 窗口底边可能被 Dock/任务栏遮挡（innerHeight 仍含被遮挡部分）：用「窗口底边」与「屏幕可用区底边」之差扣除。
        function visualInnerH() {
            try {
                if (typeof screen === 'undefined' || typeof screen.availHeight !== 'number') return window.innerHeight;
                const vpBottom = window.screenY + window.outerHeight;                      // 窗口底边(屏幕坐标)
                const availTop = (typeof screen.availTop === 'number') ? screen.availTop : 0;
                const availBottom = availTop + screen.availHeight;                          // 可用区底边
                const occluded = Math.max(0, vpBottom - availBottom);
                return Math.max(160, window.innerHeight - occluded);
            } catch (e) { return window.innerHeight; }
        }
        // 档位 → 预览可用空间上限（computeAdaptiveSize/fixed/smallImg 共用）：跟随视口以页面高度为最大高度、
        // 只保留信息栏纵向空间；小/中/大按档位比例分档（见 STEP_VIEWPORT_SCALE）。
        function stepCaps() {
            const capRes = capbarReserve();
            if (sizeStepIndex() === 3) {
                return { w: Infinity, h: Math.max(160, visualInnerH() - capRes) };
            }
            const svs = stepViewportScale();
            return {
                w: Math.min((window.innerWidth - 60) * svs, config.maxWidth),
                h: Math.min(Math.max(160, (visualInnerH() - 60 - capRes) * svs), config.maxHeight)
            };
        }
        function computeAdaptiveSize(img, rect) {
            const caps = stepCaps();
            const availW = caps.w, availH = caps.h;
            const size = Math.sqrt(rect.width * rect.height);
            const availSize = Math.sqrt(availW * availH);
            const TARGET_MIN = Math.min(1200, availSize);
            let target = Math.min(Math.max(size * 5, TARGET_MIN), availSize);
            let scale = Math.min(Math.max(target / size, 1), 10);
            let w = Math.round(rect.width * scale), h = Math.round(rect.height * scale);
            const rawW = w, rawH = h;
            if (w > availW || h > availH) {
                const fit = Math.min(availW / w, availH / h);
                w = Math.round(w * fit);
                h = Math.round(h * fit);
            }
            return { w, h, rawW, rawH };
        }

        // 显示位置 placement：center=屏幕居中（默认）；around=原图周围（在缩略图剩余空间最大的一侧显示，放不下回退居中）。
        // 实现：容器保留 translate(-50%,-50%)，只把 left/top 锚点换成目标矩形中心像素。
        const PL_GAP = 24;   // 与缩略图/光标的间距
        const PL_EDGE = 8;   // 与视口边缘的最小间隙
        // 选「剩余空间最大」的一侧（不做能否放下的判断——放不下时是缩小尺寸，而不是回退覆盖）
        function pickAroundSide(rect) {
            const vw = window.innerWidth, vh = visualInnerH();
            const sp = {
                right: vw - rect.right,
                left: rect.left,
                bottom: vh - rect.bottom,
                top: rect.top
            };
            const side = Object.keys(sp).sort(function (a, b) { return sp[b] - sp[a]; })[0];
            return { side: side, space: sp[side] };
        }
        // 该侧可用于显示预览的尺寸上限：横向侧限宽、纵向侧限高，另一轴受视口限制
        function aroundLimits(side, space) {
            const vw = window.innerWidth, vh = window.innerHeight;
            const horizontal = (side === 'left' || side === 'right');
            const along = Math.max(0, space - PL_GAP - PL_EDGE);
            const capRes = capbarReserve();   // 信息栏挂在容器下方，要占掉这部分高度
            // ★ 纵向上限改用 stepCaps()（跟随档 = 页面高度 − 信息栏，即 738），
            //   否则跟随档会被这里的 PL_EDGE*2 再压小 16px → 哥哥反馈「跟随视口不够大」。
            //   caps.h 已含信息栏预留，保证【图 + 图说】整体不超页面。
            const caps = stepCaps();
            return horizontal
                ? { w: along, h: Math.max(0, Math.min(caps.h, vh)) }
                : { w: Math.max(0, vw - PL_EDGE * 2), h: Math.max(0, Math.min(caps.h, along - capRes)) };
        }
        // 锚点：贴在该侧（因为已按空间收缩，clamp 只是极端兜底，不会导致覆盖原图）
        function computeAroundAnchor(side, rect, boxW, boxH) {
            const vw = window.innerWidth, vh = visualInnerH();   // 用可视高度，避免窗口底被 Dock/任务栏遮挡时把盒子放到底部
            let cx, cy;
            if (side === 'right') { cx = rect.right + PL_GAP + boxW / 2; cy = rect.top + rect.height / 2; }
            else if (side === 'left') { cx = rect.left - PL_GAP - boxW / 2; cy = rect.top + rect.height / 2; }
            else if (side === 'bottom') { cx = rect.left + rect.width / 2; cy = rect.bottom + PL_GAP + boxH / 2; }
            else { cx = rect.left + rect.width / 2; cy = rect.top - PL_GAP - boxH / 2; }
            const capRes = capbarReserve();   // 信息栏在容器下方，下边界要为它留出空间
            let lo = boxH / 2 + PL_EDGE;
            let hi = vh - boxH / 2 - PL_EDGE - capRes;
            // 盒子比视口还高时上下界交叉（lo>hi）：改为把中心钉在视口纵向中部，保证中心点永远在页面内、两端溢出可平移。
            if (lo > hi) { lo = hi = Math.max(PL_EDGE * 2, (vh - capRes) / 2); }
            return {
                cx: Math.max(boxW / 2 + PL_EDGE, Math.min(cx, vw - boxW / 2 - PL_EDGE)),
                cy: Math.max(lo, Math.min(cy, hi))
            };
        }

        function computePlacementAnchor(mode, rect, boxW, boxH) {
            const GAP = 24;   // 与光标/缩略图的间距
            const EDGE = 8;   // 与视口边缘的最小间隙
            const vw = window.innerWidth, vh = visualInnerH();
            const capResN = capbarReserve();   // near 模式下方也要给信息栏留位置，否则信息栏会出视口
            const clampC = (cx, cy) => ({
                cx: Math.max(boxW / 2 + EDGE, Math.min(cx, vw - boxW / 2 - EDGE)),
                cy: Math.max(boxH / 2 + EDGE, Math.min(cy, vh - boxH / 2 - EDGE - capResN))
            });
            if (mode === 'near') {
                const mx = lastMouse.x >= 0 ? lastMouse.x : vw / 2;
                const my = lastMouse.y >= 0 ? lastMouse.y : vh / 2;
                const onLeft = mx < vw / 2;   // 光标在左半屏 → 预览优先在光标右侧弹出
                // ★ 避让缩略图：光标就悬在缩略图上，直接从光标侧弹会盖住原图。
                //   候选顺序：光标侧（锚点取「光标与缩略图边缘的更外侧」）→ 对侧 → 都避不开才容忍重叠。
                const trySide = (side) => {
                    const cx0 = side === 'right'
                        ? Math.max(mx, rect.right) + GAP + boxW / 2
                        : Math.min(mx, rect.left) - GAP - boxW / 2;
                    const c = clampC(cx0, my);
                    const bL = c.cx - boxW / 2, bR = c.cx + boxW / 2;
                    const bT = c.cy - boxH / 2, bB = c.cy + boxH / 2;
                    const overlapsThumb = bL < rect.right && bR > rect.left && bT < rect.bottom && bB > rect.top;
                    return overlapsThumb ? null : c;
                };
                const primary = onLeft ? 'right' : 'left';
                return trySide(primary) || trySide(primary === 'right' ? 'left' : 'right')
                    || clampC(primary === 'right' ? mx + GAP + boxW / 2 : mx - GAP - boxW / 2, my);
            }
            // around 不在这里处理：它要「先按周围可用空间收缩尺寸、再定位」，见 pickAroundSide/computeAroundAnchor

            return null;
        }

        // srcOpts（可选）：{ srcUrl } —— 给「没有 <img> 元素可读地址」的图片来源（CSS 背景图）使用。
        //   srcUrl 存在时：图片地址以它为准，且不参与图集（背景图没有「同组多图」概念）。
        //   不传 srcOpts 时行为与旧版一致 —— 元素本身是 <img>，照旧读 currentSrc。
        function createInstance(img, srcOpts) {
            try {
                const rect = img.getBoundingClientRect();
                if (rect.width === 0 || rect.height === 0) return null;
                const isSmallImg = rect.width < config.smallImgThreshold || rect.height < config.smallImgThreshold;
                let boxW, boxH, imgScale = 1;
                if (config.zoomMode === 'adaptive') {
                    const size = computeAdaptiveSize(img, rect);
                    boxW = size.w;
                    boxH = size.h;
                    imgScale = 1; // 容器已按图片原始比例校正，scale=1 → 完整显示不裁切
                } else if (isSmallImg) {
                    const effScale = Math.max(config.scale || 1, config.minScale || 1);
                    const targetW = Math.max(config.smallImgWidth, rect.width * effScale);
                    const targetH = Math.max(config.smallImgHeight, rect.height * effScale);
                    const fit = Math.min(targetW / rect.width, targetH / rect.height);
                    boxW = Math.round(rect.width * fit);
                    boxH = Math.round(rect.height * fit);
                } else {
                    const effScale = Math.max(config.scale || 1, config.minScale || 1);
                    boxW = Math.round(rect.width * effScale);
                    boxH = Math.round(rect.height * effScale);
                    // ★ 固定倍数：只按「用户设的倍数」出图，允许一次放大就超出屏幕（屏幕限制只管自适应模式）。
                    //   想看得更全，用滚轮缩小；这是产品语义，不要在这里加视口上限。
                }
                // wheel 缩放模式建立独立缩放坐标系：
                // zoom=1 的宽度等于原缩略图渲染宽度，高度严格按实际图片比例推导。
                // 这样不会把缩略图比例误当成原图比例，也不会生成透明的横向容器。
                const naturalW = Number(img.naturalWidth) || 0;
                const naturalH = Number(img.naturalHeight) || 0;
                const naturalRatio = naturalW > 0 && naturalH > 0
                    ? naturalW / naturalH
                    : (rect.width / Math.max(1, rect.height));
                if (naturalRatio > 0) {
                    const boxRatio = boxW / Math.max(1, boxH);
                    if (naturalRatio > boxRatio) boxH = Math.max(1, Math.round(boxW / naturalRatio));
                    else boxW = Math.max(1, Math.round(boxH * naturalRatio));
                }

                let wheelBaseW = Math.max(1, rect.width);
                let wheelBaseH = Math.max(1, Math.round(wheelBaseW / naturalRatio));
                let wheelInitialZoom = 1;
                if (config.wheelZoom) {
                    // 保留首次放大尺寸（自适应/固定倍数结果）反推倍率；zoom 基准 = 源缩略图渲染尺寸。
                    wheelInitialZoom = Math.max(1, boxW / wheelBaseW);
                    boxW = Math.max(1, Math.round(wheelBaseW * wheelInitialZoom));
                    boxH = Math.max(1, Math.round(wheelBaseH * wheelInitialZoom));
                }
                // 显示位置锚点：center → 50%/50%（默认）；around → 先按周围可用空间收缩预览尺寸、再贴到该侧（绝不覆盖原图）。
                let anchorX = '50%', anchorY = '50%';
                let placementMode = 'center';
                // 单次覆盖：刚关视频预览时的「避让」（见顶部 placeOnce）。读到即消耗，只影响这一次预览。
                let effPlacement = config.previewPlacement;
                if (placeOnce && (Date.now() - placeOnceAt) <= PLACE_ONCE_WINDOW) effPlacement = placeOnce;
                placeOnce = null;
                // ★ around 的「选侧 + 原图矩形」要留给 onload 重锚用（见下方「非 center 显示位置重锚」）
                let aroundSide = null, aroundRect = null;
                if (effPlacement === 'around') {
                    const pick = pickAroundSide(rect);
                    if (pick) {
                        const lim = aroundLimits(pick.side, pick.space);
                        const fit = Math.min(1, (lim.w || 1) / boxW, (lim.h || 1) / boxH);
                        // 至少保留 25% 尺寸才有显示意义；再小说明四周实在没空间 → 回退居中
                        if (fit >= 0.25) {
                            if (fit < 1) {
                                boxW = Math.max(1, Math.round(boxW * fit));
                                boxH = Math.max(1, Math.round(boxH * fit));
                                wheelBaseW = boxW;      // 同步滚轮缩放基准（zoom=1 即这个「贴合尺寸」）
                                wheelBaseH = boxH;
                                // ★ 基准换了，倍率必须一起重算：否则 currentZoom 仍按旧基准（源缩略图宽）
                                //   计算，onload 里 zoomBaseW * currentZoom 会把盒子重新撑回未收缩前的大
                                //   尺寸 → around 又盖住原图。收缩后 zoom=1 必须 ⇔ 这个「贴合尺寸」。
                                wheelInitialZoom = 1;
                            }
                            const anchor = computeAroundAnchor(pick.side, rect, boxW, boxH);
                            if (anchor) {
                                anchorX = Math.round(anchor.cx) + 'px';
                                anchorY = Math.round(anchor.cy) + 'px';
                                placementMode = 'around';
                                aroundSide = pick.side;
                                aroundRect = {
                                    left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
                                    width: rect.width, height: rect.height
                                };
                            }
                        }
                    }
                }
                // center 模式：让「图片 + 信息栏」整体在视口内居中——锚点上移 capRes/2 抵消信息栏高度。
                if (placementMode === 'center') {
                    const capResC = capbarReserve();
                    if (capResC > 0) anchorY = Math.round((visualInnerH() - capResC) / 2) + 'px';
                }
                const imgW = config.wheelZoom ? boxW : Math.round(boxW * imgScale);
                const imgH = config.wheelZoom ? boxH : Math.round(boxH * imgScale);
                const offX = Math.round((boxW - imgW) / 2);
                const offY = Math.round((boxH - imgH) / 2);
                const zi = img.__zoomHasClick ? config.zoomZIndex - 1 : config.zoomZIndex;
                const container = document.createElement('div');
                container.className = 'image-zoom-container';
                container.dataset.izOwner = 'fsm';
                container.style.cssText = `position:fixed;z-index:${zi};opacity:0;transition:opacity .3s ease;
                    pointer-events:none;left:${anchorX};top:${anchorY};transform:translate(-50%,-50%);
                    width:${boxW}px;height:${boxH}px;max-width:none;max-height:none;box-sizing:border-box;border-radius:10px;overflow:visible;`;
                // ★ 外壳（hull）：图片的背衬装饰层。绝对定位 inset 负值 → 不占容器尺寸、
                //   不参与任何几何计算（缩放/旋转/定位全部沿用既有逻辑），只负责视觉包裹。
                try {
                    const hull = document.createElement('div');
                    hull.className = 'hv-hull';
                    hull.setAttribute('aria-hidden', 'true');
                    container.appendChild(hull);
                } catch (e) { }
                const zoomedImg = document.createElement('img');
                zoomedImg.alt = '';
                zoomedImg.style.cssText = `position:absolute;left:${offX}px;top:${offY}px;width:${imgW}px;height:${imgH}px;
                    object-fit:fill;max-width:none;max-height:none;transition:opacity .2s ease;
                    image-rendering:auto;
                    box-shadow:0 6px 18px rgba(0,0,0,.22);
                    display:block;border-radius:10px;opacity:0;`;

                // 必须优先 currentSrc：带 srcset 时浏览器只加载 currentSrc，src 可能是从未请求、甚至不是图片的兜底地址。
                // 背景图等「无 <img> 可读」的来源由调用方显式传入 srcUrl —— 它的优先级最高。
                const rawSrc = (srcOpts && srcOpts.srcUrl) || img.currentSrc || img.src;
                // ★ 源图自身加载失败时 currentSrc 为空，会退回相对路径的 src；
                // 相对地址直连易受 referer 策略影响，且 GM_xmlhttpRequest 无法抓取相对地址
                // —— 防盗链绕过等场景会因此直接失败。统一解析为绝对地址兜底。
                let fallbackSrc = rawSrc;
                if (rawSrc && !/^(?:[a-z]+:)?\/\//i.test(rawSrc) && !/^(?:data:|blob:)/i.test(rawSrc)) {
                    try { fallbackSrc = new URL(rawSrc, location.href).href; } catch (e) { fallbackSrc = rawSrc; }
                }
                // ★ 京东排除已移除（收编遗留 bug）：原内联两步已收编进 HD_UPGRADE_RULES（sized-dir / avif），
                //   但排除行没删，导致京东域名 hover 完全不做高清升级（内置+规则包规则全部失效）
                let hiResSrc = (fallbackSrc && upgradeImgUrl(fallbackSrc)) || null;
                if (hiResSrc === fallbackSrc) hiResSrc = null;

                const initialZoom = config.wheelZoom
                    ? wheelInitialZoom
                    : Math.max(1, Math.min(5, Math.min(boxW / rect.width, boxH / rect.height)));
                const inst = {
                    container, imgEl: zoomedImg, sourceImg: img,
                    // 'bg' = 来源是 CSS 背景图（无 <img> 元素）；'img' = 普通图片元素。
                    // 仅用于「只收起背景预览、别误伤普通预览」这类归属判断，不参与功能分支。
                    srcKind: (srcOpts && srcOpts.srcUrl) ? 'bg' : 'img',
                    generation,   // 创建时代际；异步回调据此判断是否过期
                    // 信息浮层专用的“展示用 URL”：黑边裁剪会把 imgEl.src 换成 blob:，
                    // 届时域名/格式都取不到，所以这里单独记一份真实来源地址。
                    fallbackSrc, infoSrc: fallbackSrc, usingHiRes: false, revealed: false,
                    sourceW: rect.width, sourceH: rect.height,
                    currentZoom: initialZoom,
                    // ★ 进入预览时的倍率（注意：它是相对「源缩略图尺寸」的倍数，通常远大于 1）。
                    // 「重置缩放」要还原到这里，而不是硬写成 1（那样会退化成缩略图大小）。
                    initialZoom: initialZoom,
                    // ★ 旋转/翻转状态（R / Shift+R 修改；applyZoom 据此换算显示比例）
                    rotation: 0, flipH: false, flipV: false,
                    // ★ 显示位置模式（center/near/around）：滚轮缩放/高清换图后据此重新收拢锚点
                    placementMode: placementMode,
                    // ★ around 重锚所需的选侧与原图矩形快照（near/center 为 null）
                    aroundSide: aroundSide,
                    aroundRect: aroundRect,
                    wheelZoom: !!config.wheelZoom,
                    // 动图不参与黑边裁剪与高清候选替换：canvas/静态候选都会把 GIF 变成一张静止图。
                    // animState 是裁剪/高清替换的三态闸门：animated / static / unknown（未知按不裁处理）。
                    isGif: isGifLikeUrl(rawSrc) || isGifLikeUrl(fallbackSrc),
                    animState: (isGifLikeUrl(rawSrc) || isGifLikeUrl(fallbackSrc)) ? 'animated' : '',
                    zoomBaseW: config.wheelZoom ? wheelBaseW : rect.width,
                    zoomBaseH: config.wheelZoom ? wheelBaseH : rect.height,
                    imageRatio: naturalRatio
                };
                container.__zoomInstance = inst;
                // ★ 图集：记录同容器内的图片列表与当前位置（← / → 翻页 + 预览框内「3/9」指示）
                if (inst.srcKind === 'bg') {
                    // 背景图没有「同组多图」概念。也必须跳过 collectGalleryImages：
                    // 它会把「不在候选里的源元素」unshift 进列表，而背景图宿主是 <div>，混进列表会污染翻页。
                    inst.galleryList = [];
                    inst.galleryIndex = -1;
                } else {
                    try {
                        inst.galleryList = collectGalleryImages(img);
                        inst.galleryIndex = Math.max(0, inst.galleryList.indexOf(img));
                    } catch (e) { inst.galleryList = [img]; inst.galleryIndex = 0; }
                }

                zoomedImg.onload = () => {
                    if (inst.generation !== generation || instance !== inst) return; // 过期代际/实例回调直接丢弃
                    // 「软 404」防护：服务器对不存在路径返回 200 + 空/非图响应时 naturalWidth=0，按加载失败处理；
                    // 同判据也覆盖真实像素 ≤1×1 的占位/跟踪像素。
                    if (!(zoomedImg.naturalWidth > 0 && zoomedImg.naturalHeight > 0) ||
                        (zoomedImg.naturalWidth <= 1 && zoomedImg.naturalHeight <= 1)) {
                        FSM.dispatch('ERROR', inst);
                        return;
                    }
                    if (inst.wheelZoom && zoomedImg.naturalWidth > 0 && zoomedImg.naturalHeight > 0) {
                        const nextRatio = zoomedImg.naturalWidth / zoomedImg.naturalHeight;
                        // ★ w/h 提升到外层作用域：下方「非 center 显示位置重锚」(placement near/around) 也要用。
                        //   原来只在内层 if（宽高比变化才进入）里 const 声明 → 宽高比未变时下方引用 w 会
                        //   ReferenceError: w is not defined（around/near + wheelZoom + 高清图与原图同比例必现）。
                        let w = Math.max(1, Math.round(inst.zoomBaseW * inst.currentZoom));
                        let h = Math.max(1, Math.round(inst.zoomBaseH * inst.currentZoom));
                        if (nextRatio > 0 && Math.abs(nextRatio - inst.imageRatio) > 0.0001) {
                            inst.imageRatio = nextRatio;
                            inst.zoomBaseH = Math.max(1, inst.zoomBaseW / nextRatio);
                            w = Math.max(1, Math.round(inst.zoomBaseW * inst.currentZoom));
                            h = Math.max(1, Math.round(inst.zoomBaseH * inst.currentZoom));
                            inst.container.style.setProperty('width', w + 'px', 'important');
                            inst.container.style.setProperty('height', h + 'px', 'important');
                            zoomedImg.style.setProperty('width', w + 'px', 'important');
                            zoomedImg.style.setProperty('height', h + 'px', 'important');
                        }
                        // ★ 兜底：滚轮模式下高清图/大比例图加载后，仍须遵守「自适应初始放大不超视口」语义。
                        //   无黑边竖图不会触发 cropBlackBars 的 kFit，这里统一把初始盒收进可用空间（含 capbar 预留）。
                        //   固定倍数不走这一步：那个模式就是允许一次放大就超出屏幕（要看全用滚轮缩小）。
                        if (config.zoomMode !== 'fixed') {
                            const capRes = capbarReserve();
                            const follow = (sizeStepIndex() === 3);
                            // ★ 跟随视口档：宽度基本不设限（仅在极端横图超过视口宽时兜底），纵向用「页面高度 − 信息栏」；
                            //   小/中/大档保留 60px 边距（与 computeAdaptiveSize 的档位框一致）。
                            const availW = Math.max(160, window.innerWidth - (follow ? 0 : 60));
                            const availH = Math.max(160, visualInnerH() - (follow ? capRes : (60 + capRes)));
                            const kFit = Math.min(1, availW / w, availH / h);
                            if (kFit < 1) {
                                w = Math.max(1, Math.round(w * kFit));
                                h = Math.max(1, Math.round(h * kFit));
                                inst.container.style.setProperty('width', w + 'px', 'important');
                                inst.container.style.setProperty('height', h + 'px', 'important');
                                zoomedImg.style.setProperty('width', w + 'px', 'important');
                                zoomedImg.style.setProperty('height', h + 'px', 'important');
                                // ★ 同步滚轮缩放基准：kFit 改变了显示尺寸，若不更新 zoomBaseW/H，
                                //   首次滚轮会按旧基准重算（zoomBaseW × newZoom）→ 尺寸跳变
                                //   （竖图"首次滚轮先变很大"bug，与 cropBlackBars 滚轮分支同款处理）。
                                const cz = Number(inst.currentZoom) > 0 ? inst.currentZoom : 1;
                                inst.zoomBaseW = Math.max(1, w / cz);
                                inst.zoomBaseH = Math.max(1, h / cz);
                            }
                        }
                        // 重采样分级：缩小 / ≈1:1 → auto（平滑）；放大超原图且 ≤3 倍 → crisp-edges（锐利）；>3 倍 → auto（防马赛克）。
                        try {
                            const dispW = parseFloat(zoomedImg.style.width) || 0;
                            const natW = zoomedImg.naturalWidth || 0;
                            if (dispW > 0 && natW > 0) {
                                zoomedImg.style.imageRendering = (dispW > natW + 1 && dispW / natW <= 3) ? 'crisp-edges' : 'auto';
                            }
                        } catch (e) { }
                        // ★ 非 center 显示位置：高清换图重算尺寸后收拢锚点（仍按当前倍率的盒子算，
                        //   不干预用户此后的滚轮放大/平移自由）
                        if (inst.placementMode === 'near') {
                            const c = inst.container;
                            const fitAxis = (cur, half, total) =>
                                (half * 2 + 16 > total) ? total / 2
                                    : Math.max(half + 8, Math.min(cur, total - half - 8));
                            c.style.left = fitAxis(parseFloat(c.style.left) || window.innerWidth / 2, w / 2, window.innerWidth) + 'px';
                            c.style.top = fitAxis(parseFloat(c.style.top) || window.innerHeight / 2, h / 2, window.innerHeight) + 'px';
                        } else if (inst.placementMode === 'around' && inst.aroundSide && inst.aroundRect) {
                            // around 不能走上面的视口 clamp（会把 createInstance 算好的锚点抹掉 → 退化为居中盖住原图）；
                            // 这里按当时的选侧与原图矩形重算锚点。
                            const c = inst.container;
                            const curW = c.offsetWidth || w;
                            const curH = c.offsetHeight || h;
                            const a = computeAroundAnchor(inst.aroundSide, inst.aroundRect, curW, curH);
                            if (a) {
                                c.style.left = Math.round(a.cx) + 'px';
                                c.style.top = Math.round(a.cy) + 'px';
                            }
                        }
                    }
                    // 加载成功的图未必是建实例时的图（如后台探活替换的高清图），比例不同时需按新比例重做 contain 适配，
                    // 否则内联 object-fit:fill 会把图片拉伸变形。
                    if (!inst.wheelZoom && zoomedImg.naturalWidth > 0 && zoomedImg.naturalHeight > 0) {
                        refitInstanceImage(inst);
                    }
                    // 黑边裁剪对「滚轮缩放模式」同样启用（否则换高清图后带黑边会撑大预览超页）；
                    // cropBlackBars 内部已有滚轮保护分支。
                    cropBlackBars(zoomedImg, inst);
                    updateImageInfo(inst);
                    // 信息栏构建完成后再校正一次尺寸：用实际信息栏高度重算可用高度并等比校正；仅「初始未缩放」时生效，不干扰滚轮。
                    // 固定倍数不参与校正：它的尺寸只认倍数，超出屏幕是预期行为。
                    try {
                        if (config.zoomMode !== 'fixed' && inst.wheelZoom && Math.abs(Number(inst.currentZoom) - Number(inst.initialZoom)) < 0.001) {
                            // ★ 必须用 stepCaps() 按档位取框（此时 capbarReserve() 已能拿到实际信息栏高度）；
                            //   若对所有档统一用「视口−边距−信息栏」，小/中/大三档会被一起放大到同一上限 → 档位被抹平。
                            const caps2 = stepCaps();
                            const availW2 = caps2.w, availH2 = caps2.h;
                            const curW = inst.container.offsetWidth, curH = inst.container.offsetHeight;
                            if (curW > 0 && curH > 0) {
                                // ★ 只许「收缩」，不许「放大」：这一步的职责是信息栏撑高后把超出可用区的初始盒收回来。
                                //   早先无条件按 caps 等比缩放（k2 可 > 1），会把固定倍数的盒子撑到档位上限 ——
                                //   真实站点（默认开滚轮）上固定 2× 因此与智能自适应得到一模一样的尺寸，
                                //   表现为「切到固定倍数没生效」（issue #8）。
                                const k2 = Math.min(1, availW2 / curW, availH2 / curH);
                                if (k2 < 0.99) {
                                    const nw = Math.max(1, Math.round(curW * k2));
                                    const nh = Math.max(1, Math.round(curH * k2));
                                    inst.container.style.setProperty('width', nw + 'px', 'important');
                                    inst.container.style.setProperty('height', nh + 'px', 'important');
                                    inst.imgEl.style.setProperty('width', nw + 'px', 'important');
                                    inst.imgEl.style.setProperty('height', nh + 'px', 'important');
                                    const cz = Number(inst.currentZoom) > 0 ? inst.currentZoom : 1;
                                    inst.zoomBaseW = Math.max(1, nw / cz);
                                    inst.zoomBaseH = Math.max(1, nh / cz);
                                    if (inst.placementMode === 'around' && inst.aroundSide && inst.aroundRect) {
                                        const a = computeAroundAnchor(inst.aroundSide, inst.aroundRect, nw, nh);
                                        if (a) { inst.container.style.left = Math.round(a.cx) + 'px'; inst.container.style.top = Math.round(a.cy) + 'px'; }
                                    } else if (inst.placementMode === 'near') {
                                        const c = inst.container;
                                        const fitAxis = (cur, half, total) => (half * 2 + 16 > total) ? total / 2 : Math.max(half + 8, Math.min(cur, total - half - 8));
                                        c.style.left = fitAxis(parseFloat(c.style.left) || window.innerWidth / 2, nw / 2, window.innerWidth) + 'px';
                                        c.style.top = fitAxis(parseFloat(c.style.top) || window.innerHeight / 2, nh / 2, window.innerHeight) + 'px';
                                    }
                                }
                            }
                        }
                    } catch (e) { }
                    if (!inst.revealed) {
                        inst.revealed = true;
                        FSM.dispatch('LOADED', inst);
                    }
                };
                zoomedImg.onerror = () => {
                    if (inst.generation !== generation || instance !== inst) return;
                    // ★ 防盗链绕过兜底：URL 无尺寸指令（无升级候选）且尚未用脚本身份抓取过时，
                    //   原图直连失败就直接用 GM 身份重新抓取（带 referer 被 403 的典型防盗链场景）。
                    if (hdCandidates.length === 0 && !zoomedImg.__zoomBlobUrl) {
                        // ★ 源图已经明确加载失败（complete 且 0×0）时，GM 抓取只给 4 秒机会：
                        //   正常防盗链救图通常 1 秒内就有结果；万一脚本管理器迟迟不回调，
                        //   也不要把空白预览壳挂到 15 秒超时，4 秒后直接按失败收起重试。
                        const alreadyBroken = !!(inst.sourceImg && inst.sourceImg.complete &&
                            !(inst.sourceImg.naturalWidth > 0 && inst.sourceImg.naturalHeight > 0));
                        let gmTimer = null;
                        if (alreadyBroken) {
                            gmTimer = setTimeout(() => {
                                if (inst.generation !== generation || instance !== inst) return;
                                FSM.dispatch('ERROR', inst);
                            }, 4000);
                        }
                        gmFetchBlobUrl(fallbackSrc)
                            .then((blobUrl) => {
                                if (gmTimer) clearTimeout(gmTimer);
                                applyHiRes(fallbackSrc, blobUrl);
                            })
                            .catch(() => {
                                if (gmTimer) clearTimeout(gmTimer);
                                FSM.dispatch('ERROR', inst);
                            });
                        return;
                    }
                    FSM.dispatch('ERROR', inst);
                };

                zoomedImg.src = fallbackSrc;

                // ★ 智能高清升级器：两段式探测 —— 先探「规则链结果」（够用就停，不浪费流量），
                //   不够用/不可用再探「尺寸档位变体」；全失败再走防盗链抓取；都失败保持源图。
                const hd = (function () {
                    try { return buildHdCandidates(fallbackSrc); } catch (e) { return { primary: [], variants: [] }; }
                })();
                const hdPrimary = (function () {
                    const arr = [];
                    if (hiResSrc) arr.push(hiResSrc);            // 只先探「规则链的最终结果」
                    return arr;
                })();
                // 站点自声明的大图（srcset / <picture> / data-* 原图）排在备选池最前：比盲猜尺寸变体可信
                const elSources = (function () {
                    try { return collectElementSources(img, HD_MAX_CANDIDATES); } catch (e) { return []; }
                })();
                const hdExtra = elSources.concat(hd.primary, hd.variants)
                    .filter(function (u, i, a) { return u && a.indexOf(u) === i && hdPrimary.indexOf(u) < 0; })
                    .slice(0, HD_MAX_CANDIDATES);
                // GIF：保留原来的 URL 过滤；其他格式不再按源图动画一刀切，
                // 由 applyHiRes 对最终候选读头确认“候选本身也是动画”，确认后才允许替换。
                const hdCandidates = inst.isGif
                    ? hdPrimary.concat(hdExtra).filter(function (u) { return isGifLikeUrl(u); })
                    : hdPrimary.concat(hdExtra);
                const ac = currentAbort;
                const applyHiRes = (finalUrl, blobUrl, candidateAnimPromise) => {
                    if (ac && ac.signal.aborted) return;
                    if (inst.generation !== generation) return;
                    if (!zoomedImg.isConnected) { if (blobUrl) releaseBlobUrl(blobUrl); return; }
                    if (!blobUrl && zoomedImg.src === finalUrl) return;
                    // 候选 blob 已经是当前图时不要再走替换；否则失败分支 release 会误撤销正在显示的 blob。
                    if (blobUrl && zoomedImg.src === blobUrl) return;
                    // GIF 在候选阶段已限于 GIF，直接放行；其他格式先看源图：
                    // 源图是动画时，候选也必须确认是动画才换；静态源保持原有升级行为。
                    const hdToken = (inst.__hdToken = (inst.__hdToken || 0) + 1);
                    const srcAtStart = String(inst.infoSrc || '');
                    // 候选 blob 可能被多个预览共用；只有它已经不是当前图时才能撤销，
                    // 否则并发的旧 apply 回调会把刚换上的图 revoke 成裂图。
                    const dropCandidate = function () {
                        if (blobUrl && zoomedImg.src !== blobUrl) releaseBlobUrl(blobUrl);
                    };
                    const gate = (function () {
                        if (inst.isGif) return Promise.resolve(true);
                        return ensureAnimationState(inst, zoomedImg).then(function (sourceState) {
                            if (sourceState !== 'animated') return sourceState === 'static';
                            const candidateAnim = candidateAnimPromise || ensureCandidateAnimationState(finalUrl, blobUrl);
                            return candidateAnim.then(function (candidateState) {
                                return candidateState === 'animated';
                            });
                        });
                    })();
                    gate.then(function (allow) {
                        if (!allow) { inst.hdPending = false; updateImageInfo(inst); dropCandidate(); return; }
                        if (ac && ac.signal.aborted) { dropCandidate(); return; }
                        if (inst.generation !== generation || inst.__hdToken !== hdToken) { dropCandidate(); return; }
                        if (!zoomedImg.isConnected) { dropCandidate(); return; }
                        if (!blobUrl && zoomedImg.src === finalUrl) return;
                        if (String(inst.infoSrc || '') !== srcAtStart) { dropCandidate(); return; }
                        if (zoomedImg.__zoomBlobUrl) releaseBlobUrl(zoomedImg.__zoomBlobUrl);
                        zoomedImg.__zoomBlobUrl = blobUrl || null;
                        delete zoomedImg.dataset.zoomCropped;
                        // 作废所有还在路上的旧裁图：它们晚到时不能覆盖高清结果。
                        inst.__cropToken = (inst.__cropToken || 0) + 1;
                        inst.usingHiRes = true;
                        inst.hdPending = false;
                        inst.hdWaitShown = false;
                        if (inst.hdWaitTimer) { clearTimeout(inst.hdWaitTimer); inst.hdWaitTimer = null; }
                        inst.infoSrc = finalUrl;
                        zoomedImg.src = blobUrl || finalUrl;
                        updateImageInfo(inst);
                    }).catch(function () { inst.hdPending = false; updateImageInfo(inst); dropCandidate(); });
                };
                if (hdCandidates.length) {
                    // ★ 5.11.0：换图要等网络，等待期间必须让人看见「在换」，否则容易被当成换不了。
                    inst.hdPending = true;
                    inst.hdWaitShown = false;
                    inst.hdStartAt = Date.now();
                    // 120ms 内就换完的（本地缓存命中）不闪一下提示
                    if (inst.hdWaitTimer) clearTimeout(inst.hdWaitTimer);
                    inst.hdWaitTimer = setTimeout(function () {
                        inst.hdWaitTimer = null;
                        if (inst.hdPending && !inst.usingHiRes) { inst.hdWaitShown = true; updateImageInfo(inst); }
                    }, 120);
                    // 源图动画判定与候选探测并行跑：原来要等候选探完才开始读头，白白多等 1~3 秒。
                    try { ensureAnimationState(inst, zoomedImg); } catch (e) { }
                    if (HV_DEBUG) { inst.hdDiag = '最终结果' + hdPrimary.length + '·备选' + hdExtra.length; }
                    updateImageInfo(inst);
                    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
                    const availNow = Math.min(
                        Math.min(window.innerWidth - 60, config.maxWidth),
                        Math.min(window.innerHeight - 60, config.maxHeight)
                    );
                    // 够用标准 = 预览可能的最大显示尺寸 × 设备像素比（不加余量：宁可取小一档，也别为了清晰抓巨图）
                    const needMax = Math.max(600, Math.min(2400, Math.round(availNow * dpr)));
                    // 源图较长边 = 负升级闸门下界。取法有二，按图片元素形态二选一：
                    //   ① 元素是 <img>：currentSourcePixelWidth 给文件像素宽（srcset 场景已按 w 描述符换算），
                    //      再按自然比例推长边（密度校正对宽高同比例，故比例可信）。
                    //   ② 元素不是 <img>（背景图宿主 div）：只能靠预览里那张图的真实文件尺寸。
                    //   都取不到 → 0，闸门失效（fail-open，与本改动前行为一致）。
                    const sourceLongSide = (function () {
                        try {
                            const base = (img.ownerDocument && img.ownerDocument.baseURI) || location.href;
                            const w = currentSourcePixelWidth(img, base);
                            const nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
                            if (w > 0) return (nw > 0 && nh > 0) ? Math.max(w, Math.round(w * nh / nw)) : w;
                            const zw = zoomedImg.naturalWidth || 0, zh = zoomedImg.naturalHeight || 0;
                            return (zw > 0 && zh > 0) ? Math.max(zw, zh) : 0;
                        } catch (e) { return 0; }
                    })();
                    const finishWith = (loaded, extra) => {
                        if (ac && ac.signal.aborted) return;
                        const best = pickBestCandidate(loaded, needMax, sourceLongSide);
                        if (HV_DEBUG) { inst.hdDiag = hdCandidates.length + '候选·探成' + loaded.length + '·选' + (best ? Math.max(best.w, best.h) + 'px' : '无') + '·需' + needMax + '·源' + sourceLongSide + (extra || '') + '·' + (Date.now() - (inst.hdStartAt || Date.now())) + 'ms'; }
                        if (best) {
                            // 源图已确认是动画时，选完候选就开始读头（与 apply 里的源图闸门并行）；
                            // 源图状态尚未确定则不预探测，避免给静态图白跑一次。
                            const candidateAnim = (!inst.isGif && inst.animState === 'animated' && best.url !== zoomedImg.src)
                                ? ensureCandidateAnimationState(best.url, null)
                                : null;
                            applyHiRes(best.url, null, candidateAnim);
                            return;
                        }
                        // 全部直连失败（一个都没加载成功）→ 防盗链绕过（以脚本身份抓第一候选）
                        // 注意：候选「加载成功但都比源图小」不算失败，此时保持源图预览，不做负升级。
                        if (!loaded.length) {
                            gmFetchBlobUrl(hdCandidates[0])
                                .then((blobUrl) => applyHiRes(hdCandidates[0], blobUrl))
                                .catch(() => {
                                    inst.hdPending = false;   // 抓不到就撤掉「正在取原图」，静默回退到源图
                                    updateImageInfo(inst);
                                });
                            return;
                        }
                        inst.hdPending = false;
                        updateImageInfo(inst);
                    };
                    if (hdPrimary.length) {
                        probeCandidates(hdPrimary, 2500).then((loaded1) => {
                            if (ac && ac.signal.aborted) return;
                            const enough = loaded1.filter((c) => Math.max(c.w, c.h) >= needMax);
                            if (enough.length || !hdExtra.length) { finishWith(loaded1, enough.length ? '·够用即停' : ''); return; }
                            // 规则结果不够用/不可用 → 再探备选（中间态 + 尺寸变体）
                            probeCandidates(hdExtra, 2500).then((loaded2) => finishWith(loaded1.concat(loaded2), '·含备选'));
                        });
                    } else {
                        probeCandidates(hdExtra, 2500).then((loaded) => finishWith(loaded, '·仅备选'));
                    }
                }

                if (zoomedImg.complete && zoomedImg.naturalWidth > 0 && !inst.revealed) {
                    inst.revealed = true;
                    setTimeout(() => {
                        if (inst.generation === generation && instance === inst) FSM.dispatch('LOADED', inst);
                    }, 10);
                }

                container.appendChild(zoomedImg);
                document.body.appendChild(container);
                return inst;
            } catch (error) {
                console.warn('[FSM] 创建放大实例失败:', error);
                return null;
            }
        }

        // 锁定是否真的在生效：必须仍显示着、且还是锁定的那一个实例
        function lockActive() {
            return !!(lockOn && instance && instance === lockInst && (state === S.SHOWING || state === S.ACTIVE));
        }
        function clearLock() {
            if (!lockOn && !lockInst) return;
            lockOn = false;
            if (lockInst) paintLockChip(lockInst, false);
            lockInst = null;
        }

        const actions = {
            startPending(img) {
                clearPending();
                pendingImg = img;
                pendingImageForIndicator = img;
                scheduleHoverWaitIndicator(img);
                pendingTimer = setTimeout(() => FSM.dispatch('TIMER_FIRE', img), config.delay);
                state = S.PENDING;
            },
            cancel() {
                clearPending();
                generation++;                       // ★ 作废在途异步任务
                if (currentAbort) { currentAbort.abort(); currentAbort = null; }
                state = S.IDLE;
                holdSettleSession();                // ★ 等待被放弃：若本次许可已显示过预览，视为「这次看结束」
            },
            show(payload) {
                // payload 两种形态：① 裸元素（<img>，既有调用方）② { el, srcOpts }（背景图等「无 <img> 可读地址」的来源）
                const el = (payload && payload.el) || payload;
                const srcOpts = (payload && payload.srcOpts) || null;
                if (!el) { hideHoverWaitIndicator(); state = S.IDLE; holdSettleSession(); wheelManager.sync(); return; }
                // ★ 等待动画保持显示，直到该实例真正 LOADED/ACTIVE。
                // 新目标：作废上一代在途任务并开启新代（ADR-002）
                if (currentAbort) currentAbort.abort();
                currentAbort = new AbortController();
                generation++;
                const inst = createInstance(el, srcOpts);
                if (!inst) {
                    hideHoverWaitIndicator();
                    state = S.IDLE;
                    holdSettleSession();
                    wheelManager.sync();
                    return;
                }
                instance = inst;
                state = S.SHOWING;
                // 全屏看图时翻页：新实例也要按屏幕适配、钉在正中，否则会缩回页面里
                if (document.fullscreenElement) {
                    try { FSM.dispatch('FULLSCREEN_LAYOUT', { on: true }); } catch (e) { }
                }
                wheelManager.sync();
            },
            activate(inst) {
                if (inst.generation !== generation || inst !== instance) return;
                hideHoverWaitIndicator();
                // ★ 入场动画（动画模式由 ptEnter 接管显示观感；返回 false 时退回纯淡入）
                if (!ptEnter(inst)) {
                    inst.container.style.opacity = '1';
                    inst.imgEl.style.opacity = '1';
                }
                // 容器已完全显示，此刻刷新信息浮层并亮出（加载阶段先不显）
                updateImageInfo(inst);
                // ★ 历史记录：预览真正显示出来才记（图集翻页每张各记一条）
                recordHistory(inst);
                // ★ 反馈截图：只记住预览图引用，等用户点「反馈问题」时再编码（不阻塞入场动画）
                rememberPreviewShot(inst);
                // 图片超出视口时提示当前滚轮操作（自动消失，避免遮挡）
                // ★ 固定倍数按倍率出图、允许超出屏幕，必须把「为什么这么大 + 怎么看全」说清楚；
                //   否则用户会以为又没生效或者样式坏了。
                const overW = inst.container.offsetWidth > window.innerWidth + 1;
                const overH = inst.container.offsetHeight > window.innerHeight + 1;
                if ((overW || overH) && !inst.toastShown) {
                    inst.toastShown = true;
                    const fixedMode = config.zoomMode === 'fixed';
                    // 固定倍数用户多半是有意设的倍率：详细说明每次开页只说一遍，不逐图打扰。
                    if (!fixedMode || !oversizeHintShown) {
                        if (fixedMode) oversizeHintShown = true;
                        let msg;
                        if (fixedMode) {
                            msg = config.wheelZoom
                                ? '固定倍数已超出屏幕，滚轮缩小可看全图'
                                : '固定倍数已超出屏幕：滚轮上下移动，Shift + 滚轮左右移动';
                        } else if (config.wheelZoom) {
                            msg = '滚动滚轮缩放图片';
                        } else {
                            msg = overH ? '图片超出屏幕，滚动滚轮查看其余部分' : '图片超出屏幕，Shift + 滚轮左右移动';
                        }
                        showToast(msg, 1100);
                    }
                }
                state = S.ACTIVE;
                // ★ 预览真正显示 = 这次许可**当场用掉**（闸门重新关上）：一次按键只放行「一次显示」，
                //   此后移到别的图不再弹（想再看要再按一下）。holdShownSession 只用于标记「这个会话开始过」，
                //   供会话结束时的 holdSettleSession() 收尾（幂等）。
                if (holdArmed) { holdShownSession = true; holdArmed = false; }
                // ★ 邻图预加载：图集里把前后张的高清地址预热进缓存，翻页零等待（实例已换/已收起则自动放弃）
                scheduleGalleryPrefetch(inst, function () { return instance === inst && state === S.ACTIVE; });
                // ★ 通知其他 frame：本 frame 已有 ACTIVE 预览
                arbiterStartRenew();
                // ★ P1 竞态修复：准入检查与占位是两次独立读写，两帧可能同时通过。
                //   这里在复核窗口后再确认归属，输的一方主动让出，保证屏幕上只有一个预览。
                (function verifyArbiter() {
                    const gen = generation, instRef = inst;
                    setTimeout(() => {
                        // 期间已切图 / 已收起 → 不属于本次仲裁范围，不动
                        if (instance !== instRef || generation !== gen) return;
                        if (!arbiterElectionLost()) return;      // 赢得选举 → 正常保留
                        arbiterCooldownUntil = Date.now() + ARBITER_COOLDOWN;
                        arbiterStopRenew();
                        // 回退：HOVER_NONE(force) 会走 beginFade，一并释放仲裁
                        FSM.dispatch('HOVER_NONE', { x: lastMouse.x, y: lastMouse.y, force: true });
                    }, ARBITER_SETTLE);
                })();
            },
            onError(inst) {
                if (inst.generation !== generation || inst !== instance) return;
                if (inst.usingHiRes) {
                    inst.usingHiRes = false;
                    inst.imgEl.src = inst.fallbackSrc;
                    return;
                }
                if (currentAbort) { currentAbort.abort(); currentAbort = null; }
                fadeOutContainer(inst.container);
                instance = null;
                state = S.IDLE;
                holdSettleSession();
                wheelManager.sync();
                // 源图直连、高清候选、GM 兜底抓取全部失败：给出明确提示，避免用户「悬停后空白框一闪 / 无反应」却不知为何。
                try { showToast('图片加载失败，已跳过'); } catch (e) { }
            },
            beginFade(force) {
                // ★ 图片全屏期间，自动收起一律不生效：真浏览器进全屏会连着派 resize / mouseout /
                //   blur / 站点重排等一串事件，任何一条都不该把用户正在看的图收掉。
                //   只有明确动作（再按 Esc / 点空白 / 锁定后点鼠标）才带 force 真正收起。
                if (!force && instance && (instance.fullscreen || (fsPendingUntil > 0 && Date.now() < fsPendingUntil))) return;
                clearPending();
                clearLock();                        // ★ 一次性语义：图一收起，锁定立即作废
                generation++;                       // ★ 离开/切换：立即作废在途任务（ADR-003）
                if (currentAbort) { currentAbort.abort(); currentAbort = null; }
                if (instance) {
                    fadeOutContainer(instance.container);
                    instance = null;
                }
                state = S.FADING;
                arbiterStopRenew();                 // ★ 预览开始淡出即释放仲裁
                // ★ 许可在这里结束：淡出**完成**且没有被 startPending 接续（图集翻页 / 切图会接续 → 本次看还没结束）
                setTimeout(() => {
                    if (state === S.FADING) {
                        state = S.IDLE;
                        holdSettleSession();
                        // 图已经收干净：浏览器全屏也要退掉，别把页面留在全屏状态
                        try {
                            if (document.fullscreenElement) {
                                const ex = document.exitFullscreen || document.webkitExitFullscreen;
                                if (ex) { const pr = ex.call(document); if (pr && pr.catch) pr.catch(function () { }); }
                            }
                        } catch (e) { }
                    }
                }, FADE_MS);
                wheelManager.sync();
            },
            // 最大倍率：按原图分辨率动态放宽，但不生成失控的超大 DOM（拿不到原图尺寸时用保守上限）
            maxZoomFor(inst) {
                const naturalW = Number(inst && inst.sourceImg && inst.sourceImg.naturalWidth) || 0;
                const naturalH = Number(inst && inst.sourceImg && inst.sourceImg.naturalHeight) || 0;
                const basePixels = naturalW > 0 && naturalH > 0 ? naturalW * naturalH : 0;
                const resolutionZoom = basePixels > 0
                    ? Math.sqrt((12000000) / basePixels) * Math.max(1, Math.min(4, Math.max(naturalW, naturalH) / 1200))
                    : 24;
                return Math.max(20, Math.min(50, resolutionZoom));
            },
            // 把某个倍率真正落到容器/图片上。★ 滚轮与键盘走同一条路径，避免两套缩放逻辑跑偏。
            // force=true 时即使倍率没变也重新应用（旋转/翻转只改朝向，倍率不变）。
            applyZoom(inst, wantZoom, force) {
                if (!inst) return false;
                const c = inst.container, im = inst.imgEl;
                if (!c || !im) return false;
                const sourceW = Number(inst.sourceW) || (inst.sourceImg ? inst.sourceImg.getBoundingClientRect().width : 0);
                const sourceH = Number(inst.sourceH) || (inst.sourceImg ? inst.sourceImg.getBoundingClientRect().height : 0);
                if (!(sourceW > 0 && sourceH > 0)) return false;

                // 始终以 1× 为下限；上限按原图分辨率动态计算。
                const current = Number.isFinite(inst.currentZoom) ? inst.currentZoom : 1;
                const nextZoom = Math.max(1, Math.min(actions.maxZoomFor(inst), Number(wantZoom) || 1));
                if (!force && Math.abs(nextZoom - current) < 0.0001) return false;
                inst.currentZoom = nextZoom;

                // 宽高始终由同一个缩放倍率计算，绝不分别缩放，保证横竖图比例恒定。
                // 缩放基准固定为实例当前的 zoom=1 尺寸。
                // 裁剪、高清图替换等异步过程不会再把这个基准重置成容器尺寸。
                const baseW = Number(inst.zoomBaseW) > 0 ? inst.zoomBaseW : sourceW;
                const ratio = Number(inst.imageRatio) > 0 ? inst.imageRatio : (sourceW / Math.max(1, sourceH));
                const baseH = Number(inst.zoomBaseH) > 0 ? inst.zoomBaseH : (baseW / ratio);

                // ★ 旋转/翻转：旋转 90/270 时「显示比例」要交换，旋转施加在容器上
                //   （图片只负责填满容器，容器整体旋转 → 比例天然正确，也不干扰图片自身的平移逻辑）。
                const rot = ((Number(inst.rotation) || 0) % 360 + 360) % 360;
                const swapped = (rot % 180) !== 0;
                // 容器盒子：旋转后要占的位（90/270 时与图片自身宽高互换）
                const visW = swapped ? baseH : baseW;
                const visH = swapped ? baseW : baseH;
                const w = Math.max(1, Math.round(visW * nextZoom));
                const h = Math.max(1, Math.round(visH * nextZoom));
                // 图片自身尺寸：★ 始终按自身比例，绝不跟着容器交换 ——
                // 否则图片会被拉伸变形（旋转是靠容器转，图片只要居中即可）。
                const iw = Math.max(1, Math.round(baseW * nextZoom));
                const ih = Math.max(1, Math.round(baseH * nextZoom));

                const tf = ['translate(-50%, -50%)'];
                if (rot) tf.push('rotate(' + rot + 'deg)');
                if (inst.flipH) tf.push('scaleX(-1)');
                if (inst.flipV) tf.push('scaleY(-1)');

                c.style.setProperty('width', w + 'px', 'important');
                c.style.setProperty('height', h + 'px', 'important');
                c.style.setProperty('max-width', 'none', 'important');
                c.style.setProperty('max-height', 'none', 'important');
                c.style.setProperty('overflow', 'visible', 'important');
                c.style.transform = tf.join(' ');
                // 旋转/翻转时隐藏信息栏（外壳保留）：文字跟着倒转或镜像会很难读。
                // 同时改 class 与内联 opacity —— 内联样式才能稳定压过后面的 setOpacity 同步。
                try {
                    const hideCap = !!(rot || inst.flipH || inst.flipV);
                    c.classList.toggle('hv-nocap', hideCap);
                    const bar = c.querySelector('.hv-capbar');
                    if (bar) bar.style.opacity = hideCap ? '0' : '1';
                } catch (e) { }
                // 不在这里 clamp 锚点：滚轮放大后允许超出视口 + 平移查看；收拢只发生在 createInstance 与高清换图重算尺寸后。
                inst.panX = 0;
                inst.panY = 0;

                im.style.setProperty('width', iw + 'px', 'important');
                im.style.setProperty('height', ih + 'px', 'important');
                im.style.setProperty('max-width', 'none', 'important');
                im.style.setProperty('max-height', 'none', 'important');
                im.style.setProperty('min-width', '0', 'important');
                im.style.setProperty('min-height', '0', 'important');
                im.style.setProperty('object-fit', 'contain', 'important');
                // 重采样分级：缩小 / ≈1:1 → auto（平滑）；放大超原图时 ≤3 倍用 crisp-edges（锐利）、>3 倍用 auto（防马赛克）。
                try {
                    const nw2 = im.naturalWidth || 0, nh2 = im.naturalHeight || 0;
                    if (nw2 > 0 && nh2 > 0) {
                        const up = (iw > nw2 + 1) || (ih > nh2 + 1);
                        const k = Math.max(iw / nw2, ih / nh2);
                        im.style.imageRendering = (up && k <= 3) ? 'crisp-edges' : 'auto';
                    }
                } catch (e) { }

                if (swapped) {
                    // 旋转 90/270：容器盒子与图片宽高互换，图片必须居中才不会被转偏
                    im.style.setProperty('left', '50%', 'important');
                    im.style.setProperty('top', '50%', 'important');
                    im.style.setProperty('transform', 'translate(-50%, -50%)', 'important');
                } else {
                    // 未旋转：保持既有定位（平移逻辑依赖 left/top 为 0）
                    im.style.setProperty('left', '0px', 'important');
                    im.style.setProperty('top', '0px', 'important');
                    im.style.setProperty('transform', 'none', 'important');
                }
                // 外壳 hull 必须跟「图片」定盒而非容器盒（旋转 90/270 时容器盒与图片宽高互换，按容器定盒会导致框不跟转）。
                try {
                    const hull = c.querySelector('.hv-hull');
                    if (hull) {
                        const hw = iw + 20, hh = ih + 20;
                        hull.style.setProperty('width', hw + 'px', 'important');
                        hull.style.setProperty('height', hh + 'px', 'important');
                        hull.style.setProperty('left', Math.round((w - hw) / 2) + 'px', 'important');
                        hull.style.setProperty('top', Math.round((h - hh) / 2) + 'px', 'important');
                        hull.style.setProperty('right', 'auto', 'important');
                        hull.style.setProperty('bottom', 'auto', 'important');
                    }
                } catch (e) { }
                // 尺寸变了，信息栏可能要改钉到屏幕底部（超出屏幕时仍可见）
                syncCapbarPin(inst);
                // ★ 倍数标注要跟着缩放走：原来只在创建与高清换图后刷新，
                //   滚轮从 2 倍放到 3 倍，信息栏还写着 2 倍。
                scheduleUpscaleBadge(inst);
                return true;
            },
            // 乘法步进缩放（键盘 +/- 与滚轮共用同一条路径）
            zoomBy(factor) {
                if (!instance) return false;
                const current = Number.isFinite(instance.currentZoom) ? instance.currentZoom : 1;
                return actions.applyZoom(instance, current * factor);
            },
            // 回到「进入预览时的尺寸」（撤销所有缩放）：不能写成 applyZoom(instance, 1)——currentZoom 是相对缩略图尺寸的倍数。
            resetZoom() {
                if (!instance) return false;
                const base = Number.isFinite(instance.initialZoom) && instance.initialZoom > 0
                    ? instance.initialZoom
                    : (Number.isFinite(instance.currentZoom) ? instance.currentZoom : 1);
                return actions.applyZoom(instance, base);
            },
            // ★ 保存图片：优先存「高清原图」地址。
            // inst.infoSrc 始终是真实来源地址（高清升级成功时已换成升级后的），
            // 而 imgEl.src 在黑边裁剪后可能是 blob:，不能拿来下载。
            saveImage() {
                if (!instance) return false;
                const inst = instance;
                const url = String(inst.infoSrc || inst.fallbackSrc || '').trim();
                if (!url) { showToast('没有可保存的图片地址', 1600); return true; }
                const name = buildDownloadName(inst, url);

                // 1) 首选 GM_download：能正确处理跨域 / 防盗链，也不会把页面导航走
                try {
                    if (typeof GM_download === 'function') {
                        GM_download({
                            url: url,
                            name: name,
                            saveAs: false,
                            onload: function () { showToast('已保存：' + name, 1800); },
                            onerror: function () { downloadViaAnchor(url, name); }
                        });
                        return true;
                    }
                } catch (e) { }

                // 2) 降级：<a download>
                downloadViaAnchor(url, name);
                return true;
            },
            // 图集打包下载（z）：把当前图集整组抓下来打成一个 ZIP
            async downloadGalleryZip() {
                return await downloadGalleryZipFor(instance);
            },
            // 复制图片地址（c）
            copyLink() {
                if (!instance) return false;
                const url = String(instance.infoSrc || instance.fallbackSrc || '').trim();
                if (!url) { showToast('没有可复制的地址', 1600); return true; }
                copyText(url).then(function (ok) {
                    showToast(ok ? '已复制图片地址' : '复制失败（浏览器限制）', 1600);
                });
                return true;
            },
            // 复制图片本体（Shift+C）
            copyImage() {
                if (!instance) return false;
                copyImageBody(instance).then(function (r) {
                    if (r === 'ok') showToast('已复制图片', 1500);
                    else if (r === 'unsupported') showToast('此浏览器不支持复制图片', 1800);
                    else if (r === 'tainted') showToast('该图片受跨域限制，无法复制', 2000);
                    else showToast('复制图片失败', 1600);
                });
                return true;
            },
            // 顺时针旋转 90°（r）
            rotateBy() {
                if (!instance) return false;
                instance.rotation = (((Number(instance.rotation) || 0) + 90) % 360);
                actions.applyZoom(instance, instance.currentZoom, true);
                showToast('已旋转 ' + instance.rotation + '°', 900);
                return true;
            },
            // 水平翻转（Shift+R）
            flipHorizontal() {
                if (!instance) return false;
                instance.flipH = !instance.flipH;
                actions.applyZoom(instance, instance.currentZoom, true);
                showToast(instance.flipH ? '已水平翻转' : '已还原水平方向', 900);
                return true;
            },
            // 图集翻页（← / →）。复用 beginFade + startPending，绕过"光标下必须是这张图"的检查。
            switchGallery(dir) {
                const inst = instance;
                if (!inst) return false;
                const list = inst.galleryList || [];
                if (list.length < 2) { showToast('当前不是图集', 1000); return true; }
                let i = list.indexOf(inst.sourceImg);
                if (i < 0) i = inst.galleryIndex || 0;
                const next = (i + dir + list.length) % list.length;
                const target = list[next];
                if (!target || !target.isConnected || target === inst.sourceImg) {
                    showToast('第 ' + (next + 1) + ' 张不可用', 1000);
                    return true;
                }
                actions.beginFade(true);       // 图集翻页是明确动作，全屏里也要能切
                // ★ 记住翻页时的光标位置：本次预览显示的是"不在光标下"的另一张图，
                // 需要让心跳的几何校验放行，否则新图一显示就被判为无效而取消。
                galleryHoldAt = { x: lastMouse.x, y: lastMouse.y };
                actions.startPending(target);
                showToast((next + 1) + '/' + list.length, 800);
                return true;
            },
            // 全屏（f）。对 documentElement 全屏：预览本来就是覆盖全页居中的，无需改动布局，
            // 只需在进出时按屏幕重算一次缩放基准。
            toggleFullscreen() {
                try {
                    const isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
                    if (isFs) {
                        const exit = document.exitFullscreen || document.webkitExitFullscreen;
                        if (exit) exit.call(document);
                    } else {
                        const el = document.documentElement;
                        const req = el.requestFullscreen || el.webkitRequestFullscreen;
                        if (!req) { showToast('此环境不支持全屏', 1500); return true; }
                        fsPendingUntil = Date.now() + 2500;
                        const p = req.call(el);
                        if (p && p.catch) p.catch(function () { fsPendingUntil = 0; showToast('全屏被拒绝', 1500); });
                    }
                } catch (e) { showToast('全屏失败', 1500); }
                return true;
            },
            // ★ 图片全屏：不是「浏览器整页全屏」，而是把预览铺成沉浸式灯箱——
            //   底板铺满屏幕挡住页面内容，图片按屏幕适配居中，信息栏贴在下面；
            //   退出时把位置、基准、倍率原样还回去。浏览器全屏 API 仍会调（能盖住任务栏），
            //   但画面里只看得到这一张图。
            applyFullscreenLayout(on) {
                const inst = instance;
                if (!inst) return;
                const c = inst.container;
                if (!c) return;
                fsPendingUntil = 0;
                if (on) {
                    if (inst.fsSaved) return;
                    inst.fsSaved = {
                        baseW: inst.zoomBaseW, baseH: inst.zoomBaseH, zoom: inst.currentZoom, ratio: inst.imageRatio,
                        left: c.style.getPropertyValue('left'), top: c.style.getPropertyValue('top'),
                        z: c.style.getPropertyValue('z-index')
                    };
                    const zImg = inst.imgEl;
                    const natW = (zImg && zImg.naturalWidth) || inst.zoomBaseW || 1;
                    const natH = (zImg && zImg.naturalHeight) || inst.zoomBaseH || 1;
                    const ratio = (natW > 0 && natH > 0) ? (natW / natH) : (inst.imageRatio || 1.5);
                    // 上下留白给信息栏：图片占满屏幕但不跟信息栏打架
                    const vw = Math.max(120, window.innerWidth - 48);
                    const vh = Math.max(120, window.innerHeight - 190);
                    let fw = vw, fh = vw / ratio;
                    if (fh > vh) { fh = vh; fw = fh * ratio; }
                    inst.zoomBaseW = Math.max(1, Math.round(fw));
                    inst.zoomBaseH = Math.max(1, Math.round(fh));
                    inst.imageRatio = ratio;
                    inst.currentZoom = 1;
                    inst.fullscreen = true;
                    // 钉到屏幕正中：容器 left/top 原本是相对页面的锚点，滚动后会跑到屏幕外
                    c.classList.add('hv-fs');
                    c.style.setProperty('left', '50%', 'important');
                    c.style.setProperty('top', '50%', 'important');
                    // 全屏是「独占画面」：层级抬到页面浮层之上，否则站点的固定导航/弹窗会压在图上面
                    c.style.setProperty('z-index', '2147483600', 'important');
                    try {
                        const bd = fsBackdrop();
                        bd.style.zIndex = '2147483599';
                        bd.classList.add('on');
                    } catch (e) { }
                } else {
                    if (!inst.fsSaved) return;
                    inst.zoomBaseW = inst.fsSaved.baseW;
                    inst.zoomBaseH = inst.fsSaved.baseH;
                    inst.imageRatio = inst.fsSaved.ratio;
                    inst.currentZoom = inst.fsSaved.zoom;
                    try {
                        if (inst.fsSaved.left) c.style.setProperty('left', inst.fsSaved.left, 'important');
                        if (inst.fsSaved.top) c.style.setProperty('top', inst.fsSaved.top, 'important');
                        if (inst.fsSaved.z) c.style.setProperty('z-index', inst.fsSaved.z, 'important');
                    } catch (e) { }
                    inst.fsSaved = null;
                    inst.fullscreen = false;
                    // 退出全屏后预览回到缩略图处，光标可能已经不在那儿（全屏时挪过鼠标）：
                    // 记一个保持点，等指针真的移动再恢复正常裁决。
                    fsExitHoldAt = { x: lastMouse.x, y: lastMouse.y, at: Date.now() };
                    try { c.classList.remove('hv-fs'); } catch (e) { }
                    try { const bd = document.getElementById('hvFsBackdrop'); if (bd) bd.classList.remove('on'); } catch (e) { }
                }
                actions.applyZoom(inst, inst.currentZoom, true);
            },
            zoomByWheel(e) {
                // 缩放使用乘法倍率，避免不同基础倍率下出现“滚轮一下反而缩小一点”的视觉抖动。
                // 向上放大约 8%，向下缩小约 7.4%。
                actions.zoomBy(e.deltaY < 0 ? 1.08 : (1 / 1.08));
            },
            pan(e) {
                if (!instance) return;
                const c = instance.container, im = instance.imgEl;
                const horizontal = !!e.shiftKey;
                const move = e.deltaY > 0 ? -config.scrollSpeed : config.scrollSpeed;
                // ★ Shift + 滚轮：左右移动。固定倍数常把超宽图顶出屏幕左右边界，
                //   关掉「滚轮缩放」后原来的滚轮只能上下，超宽部分永远看不到。
                if (horizontal) {
                    const overX = c.offsetWidth - window.innerWidth;
                    if (overX > 0) {
                        const limit = overX / 2; // 居中定位下，左右各溢出 overX/2
                        let x = (instance.panX || 0) + move;
                        x = Math.max(-limit, Math.min(limit, x));
                        instance.panX = x;
                        c.style.transform = buildPanTransform(instance, x, instance.panY || 0);
                        syncCapbarPin(instance);
                    }
                    return;
                }
                // 情况1：img 超出容器 → 容器内平移 img
                const imgOverflow = im.offsetHeight - c.clientHeight;
                if (imgOverflow > 0) {
                    const minTop = Math.min(0, -imgOverflow);
                    const cur = parseFloat(im.style.top) || 0;
                    im.style.top = Math.max(minTop, Math.min(0, cur + move)) + 'px';
                    syncCapbarPin(instance);
                    return;
                }
                // 情况2：容器超出视口 → 整体平移容器，查看溢出部分
                const overY = c.offsetHeight - window.innerHeight;
                if (overY > 0) {
                    const limit = overY / 2; // 居中定位下，上下各溢出 overY/2
                    let cur = (instance.panY || 0) + move;
                    cur = Math.max(-limit, Math.min(limit, cur));
                    instance.panY = cur;
                    c.style.transform = buildPanTransform(instance, instance.panX || 0, cur);
                    syncCapbarPin(instance);
                }
            }
        };

        // 平移时保留旋转/翻转，避免一滚轮就把用户转好的方向打回原样。
        function buildPanTransform(inst, x, y) {
            const rot = ((Number(inst.rotation) || 0) % 360 + 360) % 360;
            const tf = ['translate(calc(-50% + ' + (x || 0) + 'px), calc(-50% + ' + (y || 0) + 'px))'];
            if (rot) tf.push('rotate(' + rot + 'deg)');
            if (inst.flipH) tf.push('scaleX(-1)');
            if (inst.flipV) tf.push('scaleY(-1)');
            return tf.join(' ');
        }

        const FSM = {
            get state() { return state; },
            hasActiveZoom() { return state === S.SHOWING || state === S.ACTIVE; },
            // 图片全屏（沉浸灯箱）是否开着：外面（指针裁决等）据此停掉几何判定
            isFsActive() {
                if (!instance) return false;
                if (instance.fullscreen) return true;
                return fsPendingUntil > 0 && Date.now() < fsPendingUntil;
            },
            isLocked() { return lockActive(); },
            // 锁定 / 解锁都走这里：没有预览可锁时返回 false（不消费按键）
            toggleLock() {
                if (!(state === S.SHOWING || state === S.ACTIVE) || !instance) return false;
                // ★ 再按一次只解锁，不收起预览：锁定是「别动这张」的开关，不是「关闭」。
                //   解锁瞬间光标可能已不在原图上（锁定期间挪开过），记一个保持位置，
                //   等指针移动超过 4px 再交回普通规则；收起仍归 Esc / 鼠标点击。
                if (lockActive()) {
                    clearLock();
                    unlockHoldAt = { x: lastMouse.x, y: lastMouse.y };
                    return true;
                }
                lockOn = true;
                lockInst = instance;
                paintLockChip(instance, true);
                return true;
            },
            // 鼠标任意键按下 → 解除锁定并收起（事件照常传给页面，不吞）
            unlockByPointer() {
                if (!lockActive()) return false;
                FSM.dispatch('LOCK_OFF');
                return true;
            },
            // 当前显示的是否为「背景图来源」的预览。仅供背景图触发层判断「该不该由我来收」，
            // 避免它无条件收起时误伤用户正常的 <img> 预览。
            isBgActive() { return !!instance && instance.srcKind === 'bg' && (state === S.SHOWING || state === S.ACTIVE); },
            getSourceRect() { return instance && instance.sourceImg && instance.sourceImg.isConnected ? instance.sourceImg.getBoundingClientRect() : null; },

            heartbeat() {
                if (!isEnabled || isHomepageZoomDisabled()) { FSM.dispatch('RESET'); return; }

                // ★ 窗口切换后的恢复保护：必须等用户真实移动鼠标后才恢复 hover 裁决。
                // 防止 Alt+Tab / 原生窗口切换时浏览器仅收到 focus/mouseover 等事件，
                // 使用旧的 lastMouse 坐标再次触发放大，造成“先收起、再自动放大”。
                if (resumeBlockedUntilMouseMove) return;

                // ★ 窗口失焦且关闭了“失焦时收起”：保留当前预览，等待切回。
                // 文件管理器等原生窗口覆盖浏览器时，浏览器可能收到 mouseout + blur；
                // 此时不能把“窗口失焦”误判成“鼠标离开原图”。
                if (!pointerInWindow) {
                    if (this.isFsActive()) return;   // ★ 全屏中指针出窗口也保持
                    if (fsExitHoldAt) return;        // ★ 刚退出全屏：等指针真的动了再判
                    if (lockActive()) return;       // ★ 锁定时切走应用/光标出窗口都保持
                    if (!browserWindowFocused && !config.blurDismiss) return;
                    if (state === S.PENDING) actions.cancel();
                    else if ((state === S.SHOWING || state === S.ACTIVE) && instance) actions.beginFade();
                    return;
                }

                const x = lastMouse.x, y = lastMouse.y;
                if (x < 0) return;

                if (state === S.PENDING && pendingImg) {
                    if (galleryHoldAt || canTriggerNow(pendingImg, x, y)) {
                        pendingFails = 0;
                        return;
                    }
                    pendingFails++;
                    if (pendingFails >= 2) actions.cancel();
                    return;
                }

                if (state === S.SHOWING || state === S.ACTIVE) {
                    if (!instance) { state = S.IDLE; holdSettleSession(); return; }
                    // 只要在原图区域内就保持；离开原图（即使在放大图上方）→ 淡出
                    // ★ 锁定时即使离开原图（含滚动导致原图移走）也保持
                    if (lockActive()) return;
                    // ★ 图片全屏：光标移开原图/视口重排都不收，只能主动退出
                    if (this.isFsActive()) return;
                    // ★ 刚解锁：先保持，等指针真的动了再按普通规则判定（否则「一解锁就收」）
                    if (unlockHoldAt) return;
                    // ★ 刚退出全屏：预览已还原到缩略图处，等指针真的动了再判定
                    if (fsExitHoldAt) return;
                    const sRect = instance.sourceImg.isConnected ? instance.sourceImg.getBoundingClientRect() : null;
                    if (!galleryHoldAt && !inRect(x, y, sRect)) actions.beginFade();
                    return;
                }
            },

            orphanCheck() {
                if (instance && instance.sourceImg && !instance.sourceImg.isConnected) actions.beginFade();
            },

            dispatch(event, payload) {
                switch (event) {
                    case 'HOVER': {
                        const img = payload.img, x = payload.x, y = payload.y;
                        if (!isEnabled || isHomepageZoomDisabled()) break;
                        if (config.avoidClickConflict && isImageInLightboxMode()) break;
                        if (!img || !img.isConnected) break;
                        const anchor = canTriggerNow(img, x, y);
                        if (!anchor) {
                            if (state === S.PENDING && pendingImg === img) actions.cancel();
                            break;
                        }
                        if (state === S.SHOWING || state === S.ACTIVE) {
                            if (!instance) break;
                            if (lockActive()) break;   // ★ 锁定期间移到别的缩略图：维持当前这张
                            if (img === instance.sourceImg) break; // 还是当前这张 → 保持不动
                            const zr = instance.container.getBoundingClientRect();
                            if (inRect(x, y, zr)) {
                                if (Date.now() - lastMouse.t < 300) {
                                    actions.beginFade();
                                    actions.startPending(img);
                                }
                                break;
                            }
                            actions.beginFade();
                            actions.startPending(img);
                            break;
                        }
                        if (state === S.PENDING) {
                            if (pendingImg !== img) actions.startPending(img);
                        } else {
                            actions.startPending(img); // IDLE / FADING
                        }
                        break;
                    }
                    case 'HOVER_NONE': {
                        if (lockActive()) break;      // ★ 锁定期间「光标离开原图」一律不收起
                        // ★ 图片全屏中指针裁决一律不作数（含 mouseout/blur 的 force 派发；
                        //   点空白会直接走 DISMISS，不经过这里）
                        if (this.isFsActive()) break;
                        if (fsExitHoldAt && !(payload && payload.force)) break;
                        const x = payload.x, y = payload.y;
                        // force=true 时跳过"lastMouse 在原图矩形内"的保活检查：
                        // 鼠标离开浏览器/窗口失焦时 lastMouse 是陈旧坐标，光标实际已不在图上
                        if (!(payload && payload.force) && (state === S.SHOWING || state === S.ACTIVE) && instance) {
                            const sr = instance.sourceImg.isConnected ? instance.sourceImg.getBoundingClientRect() : null;
                            if (inRect(x, y, sr)) break;
                        }
                        if (state === S.PENDING) actions.cancel();
                        else if (state === S.SHOWING || state === S.ACTIVE) actions.beginFade();
                        break;
                    }
                    case 'SHOW': {
                        // 显式请求直接显示（不走 PENDING 等待）：背景图触发层已经自己等过 config.delay
                        actions.show(payload);
                        break;
                    }
                    case 'TIMER_FIRE': {
                        if (state === S.PENDING && pendingImg === payload) {
                            // ★ 图集翻页保持：翻页时目标图不在光标下，canTriggerNow 必为 false。
                            //   必须与心跳分支（3673 处 galleryHoldAt 放行）保持一致，此处也认可 galleryHoldAt，
                            //   否则定时器一到就落入 cancel()，导致「按 ←/→ 预览直接消失」。
                            if (galleryHoldAt || canTriggerNow(payload, lastMouse.x, lastMouse.y)) {
                                actions.show(payload);
                                break;
                            }
                            const img = payload;
                            const r = img.isConnected ? img.getBoundingClientRect() : null;
                            const stillOk = r && isImgVisibleNow(img) && !isImgClippedAway(img) &&
                                lastMouse.x >= r.left - 120 && lastMouse.x <= r.right + 120 &&
                                lastMouse.y >= r.top - 120 && lastMouse.y <= r.bottom + 120;
                            if (stillOk && !pendingGraceUsed) {
                                pendingGraceUsed = true;
                                pendingFails = 0;
                                if (pendingTimer) clearTimeout(pendingTimer);
                                pendingTimer = setTimeout(() => FSM.dispatch('TIMER_FIRE', img), Math.max(300, config.delay));
                            } else {
                                actions.cancel();
                            }
                        }
                        break;
                    }
                    case 'LOADED':
                        actions.activate(payload);
                        break;
                    case 'ERROR':
                        actions.onError(payload);
                        break;
                    case 'WHEEL': {
                        if (state === S.ACTIVE && instance && isEnabled) {
                            payload.preventDefault && payload.preventDefault();
                            payload.stopPropagation && payload.stopPropagation();
                            lastWheelEvent = payload;
                            if (!wheelTicking) {
                                wheelTicking = true;
                                requestAnimationFrame(() => {
                                    wheelTicking = false;
                                    if (!lastWheelEvent || state !== S.ACTIVE || !instance) return;
                                    if (config.wheelZoom) actions.zoomByWheel(lastWheelEvent);
                                    else actions.pan(lastWheelEvent);
                                });
                            }
                            return true;
                        }
                        return false;
                    }
                    // ★ 键盘动作入口（键位系统调用）。缩放与滚轮共用 applyZoom，行为完全一致。
                    case 'ZOOM_IN':
                    case 'ZOOM_OUT':
                    case 'ZOOM_RESET': {
                        if (state === S.ACTIVE && instance && isEnabled) {
                            if (event === 'ZOOM_IN') actions.zoomBy(1.08);
                            else if (event === 'ZOOM_OUT') actions.zoomBy(1 / 1.08);
                            else actions.resetZoom();
                            return true;
                        }
                        return false;
                    }
                    // 保存当前预览的图片（S 键）
                    case 'SAVE_IMAGE': {
                        if (state === S.ACTIVE && instance && isEnabled) { actions.saveImage(); return true; }
                        return false;
                    }
                    // 复制地址 / 复制图片 / 旋转 / 翻转
                    case 'COPY_LINK': {
                        if (state === S.ACTIVE && instance && isEnabled) { actions.copyLink(); return true; }
                        return false;
                    }
                    case 'COPY_IMAGE': {
                        if (state === S.ACTIVE && instance && isEnabled) { actions.copyImage(); return true; }
                        return false;
                    }
                    case 'ROTATE': {
                        if (state === S.ACTIVE && instance && isEnabled) { actions.rotateBy(); return true; }
                        return false;
                    }
                    case 'FLIP': {
                        if (state === S.ACTIVE && instance && isEnabled) { actions.flipHorizontal(); return true; }
                        return false;
                    }
                    // 图集翻页 / 全屏
                    // ★ 翻页不受「按一下才触发」限制：预览已经显示着，←/→ 只是在这组图里换下一张，
                    //   既不检查许可、也不消耗许可 —— 否则连翻几张就得反复按键，「一路翻到底」就断了。
                    // ★ 但锁定期间一律不翻：「锁定」的语义就是「这张别动」，翻页等于把它换走。
                    //   按键吞掉并给一条轻提示，避免「按了没反应」被当成坏了。
                    case 'GALLERY_PREV': {
                        if ((state === S.ACTIVE || state === S.SHOWING) && instance && isEnabled) {
                            if (lockActive()) { notifyLockedGallery(); return true; }
                            actions.switchGallery(-1);
                            return true;
                        }
                        return false;
                    }
                    case 'GALLERY_NEXT': {
                        if ((state === S.ACTIVE || state === S.SHOWING) && instance && isEnabled) {
                            if (lockActive()) { notifyLockedGallery(); return true; }
                            actions.switchGallery(1);
                            return true;
                        }
                        return false;
                    }
                    case 'GALLERY_ZIP': {
                        if ((state === S.ACTIVE || state === S.SHOWING) && instance && isEnabled) { actions.downloadGalleryZip(); return true; }
                        return false;
                    }
                    case 'TOGGLE_FULLSCREEN': {
                        if ((state === S.ACTIVE || state === S.SHOWING) && instance && isEnabled) { actions.toggleFullscreen(); return true; }
                        return false;
                    }
                    case 'FULLSCREEN_LAYOUT': {
                        if (instance) { actions.applyFullscreenLayout(!!(payload && payload.on)); return true; }
                        return false;
                    }
                    // 解除锁定并直接收起（鼠标任意键按下 / 需要强制清场的路径）。
                    // 注意：锁定键本身走 toggleLock → clearLock，只解锁、不收图。
                    // 不走 CLOSE：全屏下 CLOSE 会先退全屏，这里要的是「确实把图收起来」。
                    case 'LOCK_OFF': {
                        if (state === S.PENDING) { actions.cancel(); return true; }
                        if (state === S.SHOWING || state === S.ACTIVE) { clearLock(); actions.beginFade(true); return true; }
                        clearLock();
                        return false;
                    }
                    // 主动关闭预览（Esc / 自定义键）
                    // 全屏状态下不拦截 Esc —— 交给浏览器先退出全屏，再按一次才关闭预览
                    case 'CLOSE': {
                        // 浏览器自己的 Esc 会先退全屏、再把同一个 Esc 派给页面：那一下只算「退全屏」。
                        if (Date.now() - lastFsExitAt < 400) { return true; }
                        // 全屏下 Esc 只退出全屏、不关预览。
                        // 某些环境（无窗口装饰/自动化）不会自动响应 Esc 退全屏，需显式退出。
                        if (document.fullscreenElement || document.webkitFullscreenElement) {
                            try {
                                const exit = document.exitFullscreen || document.webkitExitFullscreen;
                                if (exit) exit.call(document);
                            } catch (e) { }
                            return true;
                        }
                        if (state === S.PENDING) { actions.cancel(); return true; }
                        if (state === S.SHOWING || state === S.ACTIVE) { actions.beginFade(true); return true; }
                        return false;
                    }
                    case 'DISMISS': {
                        if (state === S.PENDING) actions.cancel();
                        else if (state === S.SHOWING || state === S.ACTIVE) actions.beginFade(!!(payload && payload.force));
                        break;
                    }
                    case 'RESET': {
                        clearLock();
                        generation++;
                        if (currentAbort) { currentAbort.abort(); currentAbort = null; }
                        clearPending();
                        if (instance) {
                            const c = instance.container;
                            const zImg = c.querySelector('img');
                            if (zImg && zImg.__zoomBlobUrl) {
                                URL.revokeObjectURL(zImg.__zoomBlobUrl);
                                zImg.__zoomBlobUrl = null;
                            }
                            if (c.parentNode) c.parentNode.removeChild(c);
                            instance = null;
                        }
                        document.querySelectorAll('.image-zoom-container[data-iz-owner="fsm"]').forEach(c => {
                            const zImg = c.querySelector('img');
                            if (zImg && zImg.__zoomBlobUrl) {
                                URL.revokeObjectURL(zImg.__zoomBlobUrl);
                                zImg.__zoomBlobUrl = null;
                            }
                            c.remove();
                        });
                        state = S.IDLE;
                        holdConsumeArmed();                 // ★ 预览被强制拆除 → 这次看结束
                        wheelManager.sync();
                        break;
                    }
                }
                return false;
            }
        };

        return FSM;
    })();


    const wheelManager = (function() {
        let attached = false;
        function handler(e) {
            if (zoomFSM.dispatch('WHEEL', e)) return;
            bilibiliVolumeModule.onWheel(e);
        }
        function sync() {
            const need = zoomFSM.hasActiveZoom() || bilibiliVolumeModule.isFullscreenActive();
            if (need && !attached) {
                // 必须挂 window（不能挂 document）：部分站点在 window 级 capture 就 stopPropagation，挂 document 收不到滚轮。
                window.addEventListener('wheel', handler, { capture: true, passive: false });
                attached = true;
            } else if (!need && attached) {
                window.removeEventListener('wheel', handler, { capture: true });
                attached = false;
            }
        }
        document.addEventListener('fullscreenchange', sync);
        document.addEventListener('webkitfullscreenchange', sync);
        return { sync };
    })();

    // 键位系统：默认键表见 KEYMAP_DEFAULTS，可在配置里覆盖；新增动作 = ACTIONS 注册实现 + KEYMAP_DEFAULTS 给默认键。
    // 接管原则：① 只在预览显示时接管；② 输入框/可编辑区不接管；③ 带 Ctrl/Cmd/Alt 的组合键不接管；
    // ④ 只有动作确实消费了该键才 preventDefault。
    const keymapModule = (function () {
        // 动作注册表：返回 true 表示已消费该按键
        const ACTIONS = {
            close:     function () {
                // ★ 视频预览优先关闭：开着视频预览时 Esc 先收视频，再收图片预览
                if (videoPreviewModule.hide()) return true;
                return zoomFSM.dispatch('CLOSE');
            },
            // ★ 锁定放大图：锁定 / 解锁都走这一个动作（状态机里判定当前是否锁着）
            lock:      function () { return zoomFSM.toggleLock(); },
            zoomIn:    function () { return zoomFSM.dispatch('ZOOM_IN'); },
            zoomOut:   function () { return zoomFSM.dispatch('ZOOM_OUT'); },
            resetZoom: function () { return zoomFSM.dispatch('ZOOM_RESET'); },
            saveImage: function () { return zoomFSM.dispatch('SAVE_IMAGE'); },
            copyLink:  function () { return zoomFSM.dispatch('COPY_LINK'); },
            copyImage: function () { return zoomFSM.dispatch('COPY_IMAGE'); },
            rotate:    function () { return zoomFSM.dispatch('ROTATE'); },
            flip:      function () { return zoomFSM.dispatch('FLIP'); },
            prevImage: function () { return zoomFSM.dispatch('GALLERY_PREV'); },
            nextImage: function () { return zoomFSM.dispatch('GALLERY_NEXT'); },
            galleryZip: function () { return zoomFSM.dispatch('GALLERY_ZIP'); },
            fullscreen: function () { return zoomFSM.dispatch('TOGGLE_FULLSCREEN'); }
        };

        // 归一化：**字母保留大小写** —— 这样 Shift 组合（C 复制图片、R 翻转）
        // 才能与小写（c 复制地址、r 旋转）区分开；其余键名（+ - _ Escape ArrowLeft…）原样。
        function normalizeKey(k) {
            return (typeof k === 'string') ? k : '';
        }

        function isTypingTarget(el) {
            if (!el) return false;
            const tag = (el.tagName || '').toLowerCase();
            return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
        }

        // 按键 → 动作名
        function resolveAction(key) {
            if (!key) return null;
            const table = (config && config.keymap) || KEYMAP_DEFAULTS;
            const actions = Object.keys(ACTIONS);
            for (let i = 0; i < actions.length; i++) {
                const name = actions[i];
                const list = (Array.isArray(table[name]) && table[name].length) ? table[name] : (KEYMAP_DEFAULTS[name] || []);
                for (let j = 0; j < list.length; j++) {
                    if (normalizeKey(list[j]) === key) return name;
                }
            }
            return null;
        }

        function handler(e) {
            if (!isEnabled) return;
            if (e.defaultPrevented) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (isTypingTarget(deepTarget(e)) || isTypingTarget(document.activeElement)) return;
            // ★「按住键才触发」的触发键是闸门、不是动作：按住它时不参与动作快捷键解析
            //   （否则把触发键设成字母后，长按会自动重复触发同名动作）
            if (holdTrigger.enabled && holdKeyMatches(e)) return;
            // ★ 总开关快捷键同样是「开关」而不是动作：不让它参与动作键解析
            if (masterHotkeyMatches(e)) return;
            const imageActive = zoomFSM.hasActiveZoom();
            const videoActive = videoPreviewModule.isActive();
            if (!imageActive && !videoActive) return;      // 预览（图片/视频）没显示就不掺和
            const action = resolveAction(normalizeKey(e.key));
            if (!imageActive && videoActive) {
                // ★ 视频预览独占键盘：Esc 关闭；←/→ 控制播放进度（±5s）。
                //   方向键按原生语义直取（不参与图片图集的 prev/next 键位映射），
                //   iframe（YouTube/B站 embed）无法控制进度时放行、不拦按键。
                if (e.key === 'ArrowLeft') {
                    if (videoPreviewModule.seek(-5)) { e.preventDefault(); e.stopPropagation(); }
                    return;
                }
                if (e.key === 'ArrowRight') {
                    if (videoPreviewModule.seek(5)) { e.preventDefault(); e.stopPropagation(); }
                    return;
                }
                if (action === 'close') {
                    const closeFn = ACTIONS[action];
                    if (closeFn && closeFn() === true) { e.preventDefault(); e.stopPropagation(); }
                }
                return;
            }
            if (!action) return;
            const fn = ACTIONS[action];
            if (fn && fn() === true) {
                e.preventDefault();
                e.stopPropagation();
            }
        }

        let attached = false;
        function init() {
            if (attached) return;
            window.addEventListener('keydown', handler, { capture: true });
            attached = true;
        }

        return { init: init, resolveAction: resolveAction };
    })();

    // 视频悬停预览：① 悬停页面内 <video> → 浮出放大播放器（克隆地址、静音，不动原视频）；
    // ② 悬停视频卡片（YouTube/B站）→ 优先借用卡片内站点自备的真实 <video>，没有才退回站点 iframe 嵌入。
    // 守卫：悬停意图延迟 450ms → 卡片矩形离开 220ms 宽限 → Esc/失焦/滚动立即关闭。
    // 交互：预览期间拦截滚轮（防页面滚动带走光标误关）；←/→ 控播放进度（对 <video> 生效）。
    // 借用路径：站点 MediaSource 的 blob: 地址无法克隆 → 临时把真节点移进预览容器，关闭时原位归还。
    const VIDEO_SITES = [
        { name: 'YouTube', test: /^https?:\/\/(?:www\.)?youtube\.com\/watch\?[^#]*v=([\w-]{6,})/i, embed: (m) => 'https://www.youtube.com/embed/' + m[1] + '?autoplay=1&mute=1&playsinline=1&rel=0&modestbranding=1' },
        { name: 'YouTube', test: /^https?:\/\/youtu\.be\/([\w-]{6,})/i, embed: (m) => 'https://www.youtube.com/embed/' + m[1] + '?autoplay=1&mute=1&playsinline=1&rel=0' },
        { name: 'B站', test: /^https?:\/\/(?:www\.|m\.)?bilibili\.com\/video\/(BV[\w]{8,})/i, embed: (m) => 'https://player.bilibili.com/player.html?bvid=' + m[1] + '&autoplay=1&muted=1&danmaku=0&high_quality=1' }
    ];

    const videoPreviewModule = (function () {
        const HOVER_DELAY = 450;      // 悬停意图：停稳这么久才弹
        const LEAVE_GRACE = 220;      // 离开卡片后的宽限（避免边缘抖动反复开关）
        const SMALL_VIDEO_MAX_W = 640; // 只预览「小尺寸内嵌视频」，站点主播放器（大）不碰

        let hoverTimer = null, leaveTimer = null, cur = null;

        function cardKey(card) {
            return card.kind === 'video' ? ('v:' + card.src) : ('f:' + card.url);
        }

        function videoSrc(v) {
            return v.currentSrc || v.src || (v.querySelector('source') || {}).src || '';
        }

        // 卡片范围内找站点自备的真实 <video>：只在该卡片子树内找（含「同样包含 anchor 的包裹层」），不越卡片以免抓到隔壁卡片的 video。
        function pickUsableVideo(root) {
            const vs = root.querySelectorAll ? root.querySelectorAll('video') : [];
            for (let j = 0; j < vs.length; j++) {
                const v = vs[j];
                if (v.closest && v.closest('.hv-video-preview')) continue;          // 我们自己的容器
                if ((v.clientWidth || v.getBoundingClientRect().width) > SMALL_VIDEO_MAX_W) continue;  // 站点主播放器不碰（按内容宽度，别被 1px 边框误伤）
                if (!v.paused && !v.muted && v.volume > 0) continue;                // 用户正在有声观看：不打扰
                if (!videoSrc(v)) continue;
                const d = Number(v.duration);
                if (!(d > 0) && !(v.seekable && v.seekable.length)) continue;       // 还没就绪
                return v;
            }
            return null;
        }

        function findCardVideo(anchor) {
            let v = pickUsableVideo(anchor);
            if (v) return v;
            const wrap = anchor.parentElement;
            if (!wrap) return null;
            const kids = wrap.children;
            for (let i = 0; i < kids.length; i++) {
                if (kids[i] === anchor || !kids[i].contains(anchor)) continue;      // 只认「和 anchor 同一个卡片块」
                v = pickUsableVideo(kids[i]);
                if (v) return v;
            }
            return null;
        }

        // 找出光标下的可预览视频目标
        function pickCard(el) {
            if (!el) return null;
            // ★ 借用中短路：卡片的 <video> 已被我们借走，重跑查找只会退化成 iframe（键变了 → 预览被换掉）
            if (cur && cur.borrowedFrom && cur.originCard && cur.originCard.isConnected &&
                (cur.originCard === el || cur.originCard.contains(el))) return cur;
            const v = el.tagName === 'VIDEO' ? el : (el.closest ? el.closest('video') : null);
            if (v) {
                const r = v.getBoundingClientRect();
                if (r.width < 120 || r.height < 80) return null;
                if ((v.clientWidth || r.width) > SMALL_VIDEO_MAX_W) return null;     // 站点主播放器：不接管（按内容宽度）
                if (!v.paused && !v.muted && v.volume > 0) return null;              // 用户正在有声观看：不打扰
                const src = videoSrc(v);
                if (!src) return null;
                const isBlob = /^blob:/i.test(src);                                  // MediaSource：克隆无效 → 借真节点
                // 借用路径必须记住「原悬停位置」：节点被借走后该处不再有 <video>，再走 pickCard 会返回 null → 预览被自己关掉。
                return { kind: 'video', src: src, clone: !isBlob, el: isBlob ? v : undefined,
                         originCard: isBlob ? v.parentElement : undefined,
                         title: (v.getAttribute('title') || '').trim().slice(0, 80), rect: r };
            }
            const a = el.closest ? el.closest('a[href]') : null;
            if (!a) return null;
            const r = a.getBoundingClientRect();
            if (r.width < 140 || r.height < 90) return null;
            const href = a.href || '';
            for (let i = 0; i < VIDEO_SITES.length; i++) {
                const s = VIDEO_SITES[i];
                const m = href.match(s.test);
                if (!m) continue;
                const title = (a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim();
                const cardTitle = (title || (s.name + ' 视频')).slice(0, 80);
                const bv = findCardVideo(a);
                if (bv) {                                   // ★ 有真节点 → 借用（可 seek / 调音量）
                    return { kind: 'video', src: videoSrc(bv), clone: false, el: bv, originCard: a,
                             url: s.embed(m), site: s.name, title: cardTitle, rect: r };
                }
                return { kind: 'iframe', url: s.embed(m), site: s.name, title: cardTitle, rect: r };
            }
            return null;
        }

        // 原位留占位：视频是「在流内」时，移走它可能让原容器失去唯一撑高元素而塌陷 →
        // 光标下的命中测试漂移到外层 → 预览被自己判成「已离开」而反复自动关闭（振荡）。
        // 故按实测盒尺寸插一个不可见的等尺寸占位，保持原布局不变。
        function makeHolder(v, parent, next) {
            if (!parent || !v.getBoundingClientRect) return null;
            const cs = window.getComputedStyle(v);
            if (cs.position === 'absolute' || cs.position === 'fixed') return null;  // 脱离文档流：移走不影响父级布局
            const r = v.getBoundingClientRect();
            if (!(r.width > 0) || !(r.height > 0)) return null;
            const h = document.createElement('span');
            h.className = 'hv-video-holder';
            h.setAttribute('aria-hidden', 'true');
            h.style.cssText = 'display:' + (cs.display === 'inline' ? 'inline-block' : cs.display) +
                ';width:' + Math.round(r.width) + 'px;height:' + Math.round(r.height) + 'px' +
                ';margin:' + cs.margin + ';padding:0;border:0;background:transparent' +
                ';visibility:hidden;pointer-events:none;';
            try { parent.insertBefore(h, next); } catch (e) { return null; }
            return h;
        }

        function dropHolder(h) {
            try { if (h && h.parentElement) h.parentElement.removeChild(h); } catch (e) { }
        }

        // 借用节点：把站点自备的 <video> 临时移进预览容器（记住原位 + 原 inline style + 原位占位，关闭时归还）
        function borrowNode(container, v) {
            const from = { parent: v.parentElement, next: v.nextSibling, css: v.getAttribute('style'), holder: null };
            try {
                try { from.holder = makeHolder(v, from.parent, from.next); } catch (e) { from.holder = null; }
                v.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;background:#000';
                container.appendChild(v);
                try { v.muted = true; } catch (e) { }
                const p = v.play();
                if (p && p.catch) p.catch(function () { });
            } catch (e) { restoreNode(v, from); return null; }
            return from;
        }

        function restoreNode(v, from) {
            if (!from) return;
            try {
                if (v && from.parent && from.parent.isConnected) {
                    // 有占位就以占位为锚点，保证归位顺序与原来一致
                    const nx = (from.holder && from.holder.parentElement === from.parent) ? from.holder : from.next;
                    from.parent.insertBefore(v, (nx && nx.parentElement === from.parent) ? nx : null);
                }
                if (v) { if (from.css) v.setAttribute('style', from.css); else v.removeAttribute('style'); }
            } catch (e) { }
            dropHolder(from.holder);
            from.holder = null;
        }

        // 看门狗：站点播放器可能自己把借走的视频暂停（兜底）。一旦节点被站点抢回（parentElement 变了）→ 关闭预览，不硬抢。
        let watchdog = null;
        function stopWatchdog() { if (watchdog) { clearInterval(watchdog); watchdog = null; } }
        function startWatchdog() {
            stopWatchdog();
            watchdog = setInterval(function () {
                if (!cur || !cur.container || !cur.borrowedFrom) { stopWatchdog(); return; }
                const v = cur.container.querySelector('video');
                if (!v) { stopWatchdog(); return; }
                if (v.parentElement !== cur.container) { hide(); return; }
                if (v.paused && !v.ended) { try { const p = v.play(); if (p && p.catch) p.catch(function () { }); } catch (e) { } }
            }, 500);
        }

        function destroy() {
            stopWatchdog();
            if (cur && cur.container) {
                const c = cur.container;
                if (cur.borrowedFrom) {
                    restoreNode(c.querySelector('video'), cur.borrowedFrom);     // ★ 原件归还站点卡片
                } else {
                    const im = c.querySelector('iframe, video');
                    if (im) { try { im.src = 'about:blank'; } catch (e) { } try { im.removeAttribute('src'); } catch (e) { } }
                }
                c.style.opacity = '0';
                setTimeout(function () { try { c.remove(); } catch (e) { } }, 260);
            }
            cur = null;
        }

        function hide() {
            clearTimeout(hoverTimer); hoverTimer = null;
            clearTimeout(leaveTimer); leaveTimer = null;
            if (!cur) return false;
            holdConsumeArmed();               // ★「按一下才触发」的许可到此结束（视频预览关闭）
            destroy();
            // 单次避让：刚关掉视频预览后，若用户设「屏幕居中」，把下一次图片预览临时改成「原图周围」（避免挡住站点自带视频预览）。
            if (config.previewPlacement === 'center') { placeOnce = 'around'; placeOnceAt = Date.now(); }
            return true;
        }

        // ★ 播放进度控制（←/→ 快退/快进）。仅对 <video> 有效；
        //   iframe（YouTube/B站 embed）跨域无法控制进度 → 返回 false 让调用方不拦按键。
        function seek(delta) {
            if (!cur || !cur.container) return false;
            const v = cur.container.querySelector('video');
            if (!v) return false;
            try {
                const d = Number(v.duration);
                const t = Number(v.currentTime) || 0;
                v.currentTime = (isFinite(d) && d > 0)
                    ? Math.min(d - 0.05, Math.max(0, t + delta))
                    : Math.max(0, t + delta);
            } catch (e) { return false; }
            return true;
        }


        function show(card) {
            if (cur && cardKey(cur) === cardKey(card)) return;
            destroy();
            const availW = Math.min(window.innerWidth - 80, config.maxWidth);
            const availH = Math.min(window.innerHeight - 120, config.maxHeight);
            let w = Math.min(availW, 900, Math.max(360, Math.round(card.rect.width * 2.2)));
            let h = Math.round(w * 9 / 16);
            if (h > availH) { h = availH; w = Math.round(h * 16 / 9); }

            const c = document.createElement('div');
            c.className = 'image-zoom-container hv-video-preview';
            c.dataset.izOwner = 'video';
            c.style.cssText = 'position:fixed;z-index:' + (config.zoomZIndex - 2) + ';left:50%;top:50%;' +
                'transform:translate(-50%,-50%);opacity:0;transition:opacity .25s ease;pointer-events:none;' +
                'background:#000;border-radius:12px;overflow:hidden;' +
                'box-shadow:0 10px 34px rgba(0,0,0,.45),0 0 0 1px rgba(255,255,255,.12);' +
                'width:' + w + 'px;height:' + h + 'px;';

            // 内容装配：优先「可控」路径 —— 借用站点卡片播放器 > 克隆同源视频 > 跨域 iframe 嵌入
            let borrowedFrom = null, content = null;
            if (card.el && card.el.parentElement) {
                borrowedFrom = borrowNode(c, card.el);
                if (borrowedFrom) content = 'borrow';
            }
            if (!content && card.kind === 'video' && card.src && card.clone !== false) {
                const v = document.createElement('video');
                v.src = card.src;
                v.muted = true; v.autoplay = true; v.loop = true; v.playsInline = true;
                v.setAttribute('playsinline', '');
                v.style.cssText = 'width:100%;height:100%;object-fit:contain;display:block;background:#000;';
                try { v.play().catch(function () { }); } catch (e) { }
                c.appendChild(v);
                content = 'clone';
            }
            if (!content && card.url) {
                const f = document.createElement('iframe');
                f.src = card.url;
                f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture');
                f.setAttribute('allowfullscreen', 'true');
                f.setAttribute('frameborder', '0');
                f.style.cssText = 'width:100%;height:100%;border:0;display:block;background:#000;';
                c.appendChild(f);
                content = 'iframe';
            }
            if (!content) { try { c.remove(); } catch (e) { } return; }   // 三条路都装配不上：放弃，不留空框

            const bar = document.createElement('div');
            bar.className = 'hv-vp-bar';
            bar.style.cssText = 'position:absolute;left:0;right:0;bottom:0;padding:6px 10px;font:12px/1.5 Arial,sans-serif;' +
                'color:#fff;background:linear-gradient(transparent,rgba(0,0,0,.72));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
            bar.textContent = '🔇 静音预览 · ' + (card.site ? card.site + ' · ' : '')
                + (card.title || '视频')
                + (card.kind === 'video' ? ' · ←/→ 快退/快进' : '')
                + ' · Esc 关闭';
            c.appendChild(bar);

            document.body.appendChild(c);
            cur = card;
            cur.container = c;
            cur.borrowedFrom = borrowedFrom;
            cur.content = content;
            // ★ 视频预览真正显示 = 这次许可当场用掉（与图片/背景图同一条规矩：一次按键只放行一次显示）
            if (holdArmed) { holdShownSession = true; holdArmed = false; }
            if (borrowedFrom) startWatchdog();
            requestAnimationFrame(function () { c.style.opacity = '1'; });
        }

        // 返回 true 表示「这次悬停由视频预览接管」→ 图片悬停逻辑让位
        function handleHover(x, y, t) {
            if (!config.videoHoverPreview) {
                if (cur) hide();
                // 单次避让（补）：视频预览开关关闭时，悬停卡片落到「图片放大」上；用户设为居中时同样会挡住站点自带视频预览。
                // 这里用同一套 placeOnce 机制（读一次即消耗，不写回设置）。
                if (config.previewPlacement === 'center' && pickCard(t)) {
                    placeOnce = 'around';
                    placeOnceAt = Date.now();
                }
                return false;
            }
            const card = pickCard(t);
            if (!card) {
                if (cur) {                       // 已显示：给一点宽限再关
                    clearTimeout(leaveTimer);
                    leaveTimer = setTimeout(function () { hide(); }, LEAVE_GRACE);
                } else { clearTimeout(hoverTimer); hoverTimer = null; }
                return false;
            }
            clearTimeout(leaveTimer); leaveTimer = null;
            const key = cardKey(card);
            if (cur && cur.container && cur.container.isConnected && cur.key === key) return true;   // 已经在播这张
            if (cur && cur.key === key) return true;
            // ★「按住键才触发」闸门（只拦新建）：未按住触发键时不新开、也不切换视频预览。
            //   「换到别的卡片」按「离开原卡片」处理（宽限后收起），与「移开鼠标才收回」一致；
            //   若光标仍在原来那张卡片上，上面两行已 return true ⇒ 预览保留（松手不收回）。
            if (holdTriggerBlocksNew()) {
                clearTimeout(hoverTimer); hoverTimer = null;
                if (cur) { clearTimeout(leaveTimer); leaveTimer = setTimeout(function () { hide(); }, LEAVE_GRACE); }
                return true;
            }
            clearTimeout(hoverTimer);
            hoverTimer = setTimeout(function () {
                if (!config.videoHoverPreview) return;
                if (resumeBlockedUntilMouseMove || !pointerInWindow) return;
                card.key = key;
                show(card);
            }, HOVER_DELAY);
            return true;                          // 立刻接管，避免同一张缩略图被图片预览顶出来
        }

        function init() {
            // 视频预览激活时拦截滚轮：容器 pointer-events:none，滚轮会穿透作用于页面 → 触发滚动 → 误关预览。
            // 必须 capture + passive:false 才能阻止默认滚动。
            window.addEventListener('wheel', function (e) {
                if (!cur) return;
                try { e.preventDefault(); e.stopPropagation(); } catch (err) { }
            }, { capture: true, passive: false });
            window.addEventListener('scroll', function () { if (cur) hide(); }, { capture: true, passive: true });
            window.addEventListener('blur', function () { if (cur && config.blurDismiss) hide(); });
            window.addEventListener('resize', function () { if (cur) hide(); });
        }

        return { handleHover, hide, seek, isActive: function () { return !!cur; }, init };
    })();

    function setupGlobalHoverStream() {
        // 流1：mouseover（前沿节流 + 事件自带坐标）—— 快速、跟随移动
        document.addEventListener('mouseover', throttleLeading((e) => {
            if (lastMouse.x < 0) {
                lastMouse.x = e.clientX;
                lastMouse.y = e.clientY;
            }
            if (resumeBlockedUntilMouseMove) return;
            resolveCursorTarget(e.clientX, e.clientY, deepTarget(e));
        }, 60), true);

        // 流2：★ 停稳裁决器 —— 鼠标停止移动 ~120ms 后主动裁决一次。
        // 兜底 mouseover 被节流丢弃 / 未派发 / target 不含 img 的所有情况。
        const stopResolve = debounce(() => {
            if (document.hidden) return;
            if (resumeBlockedUntilMouseMove) return;
            if (!pointerInWindow) return;   // ★ 光标已被其他窗口覆盖，不裁决
            const x = lastMouse.x, y = lastMouse.y;
            if (x < 0) return;
            resolveCursorTarget(x, y, deepElementFromPoint(x, y));
        }, 120);
        document.addEventListener('mousemove', () => { stopResolve(); }, { passive: true });

        // 鼠标真正离开浏览器窗口：原生窗口(文件管理器等)覆盖时 mouseout 可能与 blur 同时出现，
        // 关闭「失焦收起」后先等 blur 完成，确认已失焦则视为窗口切换、保留预览。
        document.addEventListener('mouseout', (e) => {
            if (!e.relatedTarget) {
                pointerInWindow = false;
                resumeBlockedUntilMouseMove = true;

                // 关闭「失焦收起」后 mouseout 不能单独收起：窗口切换时 mouseout 与 blur 顺序不定，
                // 立即 HOVER_NONE 会把「切换应用」误判为「离开原图」。此模式只记录窗口外状态。
                if (!config.blurDismiss) return;
                try { if (zoomFSM.isFsActive()) return; } catch (e) { }

                zoomFSM.dispatch('HOVER_NONE', { x: lastMouse.x, y: lastMouse.y, force: true });
            }
        }, true);

        // 窗口失焦：开启 → 失焦时收起预览；关闭 → 仅记录不收起（Alt+Tab / 切应用 / 文件管理器覆盖后仍保留预览）。
        window.addEventListener('blur', () => {
            browserWindowFocused = false;
            resumeBlockedUntilMouseMove = true;
            if (config.blurDismiss) {
                try { if (zoomFSM.isFsActive()) return; } catch (e) { }
                zoomFSM.dispatch('HOVER_NONE', { x: lastMouse.x, y: lastMouse.y, force: true });
            }
        });

        window.addEventListener('focus', () => {
            browserWindowFocused = true;
            // 不在 focus 时恢复 pointerInWindow；必须等真实 mousemove。
            // 否则 lastMouse 仍是切换应用前的旧坐标，会立即再次命中原图。
            pointerInWindow = false;
            resumeBlockedUntilMouseMove = true;

            // 失焦期间没有主动收起时，切回浏览器后重新核对光标位置。
            // 如果光标仍在原图区域，继续保留；如果已经离开，则立即收起。
            if (!config.blurDismiss && zoomFSM.hasActiveZoom()) {
                try { if (zoomFSM.isFsActive() || fsExitHoldAt) return; } catch (e) { }
                const x = lastMouse.x, y = lastMouse.y;
                if (x >= 0) {
                    const rect = zoomFSM.getSourceRect ? zoomFSM.getSourceRect() : null;
                    if (!rect || !inRect(x, y, rect)) {
                        zoomFSM.dispatch('HOVER_NONE', { x, y, force: true });
                    }
                }
            }
        });
    }

    // ★「按一下键才触发预览」：**短按**触发键 = 切换闸门（进入 / 退出预览模式）。
    //   是「切换」而不是「按住」：一次物理按压切换一次状态，松手与切走窗口都不改变它。
    //   监听常驻（与开关状态无关），内部按 holdTrigger.enabled 判定，避免开关切换还要重挂监听。
    function setupHoldTrigger() {
        function isTyping(el) {
            if (!el) return false;
            const tag = (el.tagName || '').toLowerCase();
            return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
        }
        window.addEventListener('keydown', (e) => {
            if (!holdTrigger.enabled || !holdKeyMatches(e)) return;
            if (masterHotkeyMatches(e)) return;                                  // 与总开关快捷键撞键时让总开关优先
            if (isTyping(deepTarget(e)) || isTyping(document.activeElement)) return;   // 输入框里按键不算触发
            if (e.repeat) return;                                                // 忽略键盘自动重复：一次物理按压只给一次许可
            holdArmed = true;                                                    // ★ 只「给许可」；没有取消方向，也不弹提示
            // 光标已在图上时「按键即刻生效」：立刻在当前光标处复裁一次，省去再动一下鼠标。
            // （若此刻光标不在图上，许可会挂着，等移到图上时由悬停流用掉。）
            if (pointerInWindow && lastMouse.x >= 0) {
                resolveCursorTarget(lastMouse.x, lastMouse.y, deepElementFromPoint(lastMouse.x, lastMouse.y));
                // ★ 背景图自动识别是 mouseover 驱动的：光标不动就不会重跑 → 这里显式唤醒一次
                try { if (typeof pokeAutoBgHover === 'function') pokeAutoBgHover(); } catch (err) { }
            }
        }, { capture: true });
        // 注：不再监听 keyup / blur —— 状态由「按键切换」得出，松手与切走窗口都不该改变它。
    }

    // ★ 锁定解除：任意鼠标键（左/中/右）按下 → 解除锁定并收起预览。
    //   capture 阶段只听不拦：事件照常传给页面，点击行为不受影响。
    function setupLockPointerDismiss() {
        window.addEventListener('mousedown', function (e) {
            if (e.button !== 0 && e.button !== 1 && e.button !== 2) return;
            if (!zoomFSM.isLocked()) return;
            zoomFSM.unlockByPointer();
        }, true);
    }

    // ★ 图片全屏下点空白 = 收起预览。
    //   全屏时指针裁决被冻结（移动鼠标不算「离开原图」），所以必须给鼠标留一个明确的退出方式；
    //   否则点了空白只会像「什么都没发生」。点图内的按钮/信息栏不算。
    function setupFullscreenBlankDismiss() {
        document.addEventListener('pointerdown', function (e) {
            let active = false;
            try { active = zoomFSM.isFsActive(); } catch (err) { }
            if (!active) return;
            const t = deepTarget(e);
            if (t && t.closest && (t.closest('.image-zoom-container') ||
                t.closest('#zoomDockZone, #izModalOverlay, #izIntroOverlay, #izUpdateNotice, #izHelpModal'))) return;
            zoomFSM.dispatch('DISMISS', { force: true });
        }, true);
    }

    // ★「悬浮预览总开关」快捷键：按一下 = 切换本站总开关（等价点面板总开关 / 右下角控制球）。
    //   不是许可、不碰 h 的许可状态；监听常驻 —— 总开关关着时更要能按它开回来。
    //   切换后不主动弹预览（交给下一次悬停）。
    function setupMasterHotkey() {
        function isTyping(el) {
            if (!el) return false;
            const tag = (el.tagName || '').toLowerCase();
            return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
        }
        window.addEventListener('keydown', (e) => {
            if (!masterHotkeyMatches(e)) return;
            if (isTyping(deepTarget(e)) || isTyping(document.activeElement)) return;   // 输入框里按键不算触发
            if (e.repeat) return;                                                // 忽略键盘自动重复：一次物理按压切一次
            toggleEnabled();            // ★ 复用总开关的正式链路：持久化 + 控制球状态 + 面板同步 + 关闭时 RESET
            showSaveToast(isEnabled ? '已启用本网站图片放大' : '已停用本网站图片放大');
        }, { capture: true });
    }

    function setupHeartbeat() {
        // 后台标签页跳过心跳：heartbeat/orphanCheck 每次都 getBoundingClientRect（强制 layout），后台空转耗电且可能触发错误决策。
        setInterval(() => {
            if (!document.hidden) zoomFSM.heartbeat();
        }, HEARTBEAT_MS);
        setInterval(() => {
            if (!document.hidden) zoomFSM.orphanCheck();
        }, 1500);
    }


    // 6. ★ 全局事件流 + 停稳裁决器

    // 7/8. ★ 背景图悬停模块

    // 9. 动态图片观察器（不改观察/MutationObserver 行为）

    // 9. 动态图片观察器
    let lazyImageObserver = null;

    function observeImage(img) {
        if (!lazyImageObserver) {
            lazyImageObserver = new IntersectionObserver((entries) => {
                entries.forEach(entry => {
                    if (entry.isIntersecting) {
                        lazyImageObserver.unobserve(entry.target);
                        processImage(entry.target);
                    }
                });
            }, { rootMargin: '300px 0px' });
        }
        lazyImageObserver.observe(img);
    }

    // ===== Shadow DOM 发现：open root 才扫得到，closed 由浏览器封死 =====
    // 每个 root 单独挂一个 MutationObserver（document 的观察器不跨 shadow 边界），
    // 宿主断开后回收。root 数量设上限，避免「每个卡片一个组件」的页面把观察器堆到几千个。
    const HV_SHADOW_MAX_ROOTS = 200;
    const hvShadowRoots = [];                 // [{ root, host, observers: [] }]
    const hvShadowSeen = (typeof WeakSet === 'function') ? new WeakSet() : null;

    function hvShadowHostsIn(scope) {
        const found = [];
        if (!scope || !scope.querySelectorAll) return found;
        let all = [];
        try { all = scope.querySelectorAll('*'); } catch (e) { return found; }
        for (let i = 0; i < all.length; i++) {
            if (all[i].shadowRoot) found.push(all[i]);
        }
        return found;
    }

    function hvRegisterShadowRoot(host) {
        if (!host || !host.shadowRoot) return;
        const root = host.shadowRoot;
        if (hvShadowSeen && hvShadowSeen.has(root)) return;
        if (!hvShadowSeen && hvShadowRoots.some(r => r.root === root)) return;
        if (hvShadowRoots.length >= HV_SHADOW_MAX_ROOTS) return;
        if (hvShadowSeen) hvShadowSeen.add(root);
        const rec = { root: root, host: host, observers: [] };
        hvShadowRoots.push(rec);
        hvScanImages(root);
        hvObserveImages(root, rec);
    }

    function hvRegisterShadowUnder(node) {
        if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
        if (node.shadowRoot) hvRegisterShadowRoot(node);
        // 无子元素时不必再遍历：减少「页面逐个 append 节点」场景下的重复扫描
        if (!node.firstElementChild) return;
        for (const host of hvShadowHostsIn(node)) hvRegisterShadowRoot(host);
    }

    function hvScanImages(scope) {
        if (!scope || !scope.querySelectorAll) return;
        let imgs = [];
        try { imgs = scope.querySelectorAll('img:not(.image-zoom-processed)'); } catch (e) { return; }
        for (let i = 0; i < imgs.length; i++) observeImage(imgs[i]);
        for (const host of hvShadowHostsIn(scope)) hvRegisterShadowRoot(host);
    }

    function hvPruneShadowRoots() {
        for (let i = hvShadowRoots.length - 1; i >= 0; i--) {
            const rec = hvShadowRoots[i];
            if (rec.host && rec.host.isConnected) continue;
            for (const ob of rec.observers) { try { ob.disconnect(); } catch (e) { } }
            if (hvShadowSeen) { try { hvShadowSeen.delete(rec.root); } catch (e) { } }
            hvShadowRoots.splice(i, 1);
        }
    }

    function initImages() {
        if (isHomepageZoomDisabled()) return;
        hvScanImages(document);
    }

    function hvObserveImages(scope, rec) {
        let processingQueue = false;
        let pendingMutations = null;
        const observer = new MutationObserver(mutations => {
            if (!isEnabled || isHomepageZoomDisabled()) return;
            //处理期间到达的 mutation 不再丢弃。
            if (processingQueue) {
                if (!pendingMutations) pendingMutations = [];
                for (const m of mutations) pendingMutations.push(m); // ★ 避免大数组 spread 的 RangeError
                return;
            }
            processingQueue = true;
            const processBatch = (batch) => {
                hvPruneShadowRoots();   // 宿主被移除的 root 及时摘掉观察器
                const nodes = new Set();
                // ★ 自有 UI 隔离：放大层容器及其内部节点不作为页面图片登记对象
                const isOwnUI = (el) => !!(el.closest && el.closest('.image-zoom-container'));
                batch.forEach(mutation => {
                    if (mutation.type === 'attributes' && mutation.target.tagName === 'IMG' &&
                        !mutation.target.classList.contains('image-zoom-processed') &&
                        !isOwnUI(mutation.target)) {
                        nodes.add(mutation.target);
                    } else if (mutation.type === 'childList') {
                        mutation.addedNodes.forEach(node => {
                            if (node.nodeType !== Node.ELEMENT_NODE) return;
                            if (isOwnUI(node)) return;
                            if (node.tagName === 'IMG' && !node.classList.contains('image-zoom-processed')) {
                                nodes.add(node);
                            } else if (node.querySelectorAll) {
                                node.querySelectorAll('img:not(.image-zoom-processed)').forEach(i => {
                                    if (!isOwnUI(i)) nodes.add(i);
                                });
                                hvRegisterShadowUnder(node);   // shadow 里新增的宿主也要接管
                            }
                        });
                    }
                });
                nodes.forEach(img => observeImage(img));
            };
            const run = (batch) => {
                let flushed = false;
                const flush = () => {
                    if (flushed) return;
                    flushed = true;
                    processBatch(batch);
                    processingQueue = false;
                    if (pendingMutations && pendingMutations.length) {
                        const nextBatch = pendingMutations;
                        pendingMutations = null;
                        processingQueue = true;
                        run(nextBatch);
                    }
                };
                // 可见页仍走 rAF（保持原有帧对齐时序）。后台标签页不执行 rAF，
                // 若只依赖它，processingQueue 会一直停在 true，后续 MutationRecord
                // 只能不断堆进 pendingMutations（无上限，且会长期持有已删除节点的引用）。
                if (document.hidden) {
                    setTimeout(flush, 16);
                } else {
                    requestAnimationFrame(flush);
                    setTimeout(() => { if (document.hidden) flush(); }, 250);
                }
            };
            run(mutations);
        });
        observer.observe(scope, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-src', 'srcset'] });
        if (rec) rec.observers.push(observer);
        return observer;
    }

    function startObserver() {
        return hvObserveImages(document.body || document.documentElement, null);
    }



    // Lightbox observer：灯箱打开时收起已有实例、灯箱内图片不再触发 hover、
    // 兼容「仅插入灯箱 DOM 不改 body class」及通用全屏图片浮层。

    const LIGHTBOX_CLASSES = ['lightbox-open', 'fancybox-open', 'modal-open', 'zoom-overlay-open'];
    // 某些站点的灯箱结构为 #imgzoom > #imgzoom_zoomlayer > #imgzoom_zoom。
    const LIGHTBOX_SELECTORS = [
        '.fancybox-container', '.fancybox-overlay', '.fancybox-bg', '.fancybox__container',
        '.pswp', '.pswp__bg', '.lg-backdrop', '.lg-outer',
        '.viewer-container', '.viewer-backdrop', '[data-fancybox-container]',
        '#imgzoom', '#imgzoom_zoomlayer', '#imgzoom_zoom'
    ];
    // 预拼一次即可：isElementInsideLightbox / isRelevantMutation 每次调用都会用到，
    // 而 isRelevantMutation 对每条 mutation 最多要用 4 次，现场 join 属于纯浪费。
    const LIGHTBOX_SELECTOR_STR = LIGHTBOX_SELECTORS.join(',');

    function isVisibleLightboxElement(el) {
        if (!el || !el.isConnected) return false;
        try {
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') return false;
            if (parseFloat(cs.opacity) < 0.05) return false;
            const r = el.getBoundingClientRect();
            return r.width >= 120 && r.height >= 120;
        } catch (e) { return false; }
    }

    function hasLightboxKeyword(el) {
        if (!el || !el.getAttribute) return false;
        const cls = typeof el.className === 'string' ? el.className : (el.getAttribute('class') || '');
        const id = el.id || '';
        const text = `${cls} ${id}`.toLowerCase();
        return /lightbox|fancybox|photoswipe|photo[-_ ]?viewer|image[-_ ]?(viewer|preview)|gallery[-_ ]?(modal|viewer)|preview[-_ ]?modal/.test(text);
    }

    function isElementInsideLightbox(target) {
        if (!target || !target.closest) return false;
        try {
            // 明确的 Lightbox / 图片查看器结构优先。
            if (target.closest(LIGHTBOX_SELECTOR_STR)) return true;

            // aria-modal / role=dialog 本身不能证明是图片灯箱。
            // 只有对话框具备明确的图片查看器语义，或内部存在可见的大尺寸媒体，
            // 才把它视为 Lightbox，避免误伤普通网站弹窗。
            const dialog = target.closest('[role="dialog"],[aria-modal="true"]');
            if (dialog) {
                if (hasLightboxKeyword(dialog)) return true;
                // 仅「覆盖式」对话框（position:fixed/absolute）+ 可见大图才算灯箱；role=dialog/aria-modal 常被 SPA 当普通包裹层。
                // 遍历全部媒体，避免只看到第一个（可能是隐藏小图标）。
                let overlayLike = false;
                try {
                    const dcs = getComputedStyle(dialog);
                    overlayLike = dcs.position === 'fixed' || dcs.position === 'absolute';
                } catch (e) { }
                if (overlayLike && dialog.querySelectorAll) {
                    for (const m of dialog.querySelectorAll('img,video,canvas')) {
                        if (isVisibleLightboxElement(m)) return true;
                    }
                }
            }
        } catch (e) { }
        return false;
    }

    // ★ Lightbox 全局状态缓存：鼠标移动是高频路径，不再每次都全页面
    // querySelectorAll + getComputedStyle。缓存只保存“全局是否存在可见灯箱”，
    // target 是否位于灯箱内部仍由 isElementInsideLightbox() 实时判断。
    let lightboxGlobalOpen = null;

    function scanGlobalLightboxState() {
        if (LIGHTBOX_CLASSES.some(c =>
            document.body.classList.contains(c) ||
            document.documentElement.classList.contains(c)
        )) return true;

        for (const selector of LIGHTBOX_SELECTORS) {
            try {
                const nodes = document.querySelectorAll(selector);
                for (const el of nodes) {
                    if (isVisibleLightboxElement(el)) return true;
                }
            } catch (e) { }
        }

        try {
            const nodes = document.querySelectorAll(
                '[class*="lightbox"][class*="open" i],' +
                '[class*="lightbox"][class*="active" i],' +
                '[class*="fancybox"][class*="open" i],' +
                '[class*="viewer"][class*="open" i]'
            );
            for (const el of nodes) {
                if (isVisibleLightboxElement(el)) return true;
            }
        } catch (e) { }

        return false;
    }

    function invalidateLightboxState() {
        lightboxGlobalOpen = null;
    }

    function isImageInLightboxMode(target) {
        if (target && isElementInsideLightbox(target)) return true;
        if (lightboxGlobalOpen === null) lightboxGlobalOpen = scanGlobalLightboxState();
        return lightboxGlobalOpen;
    }

    function setupLightboxObserver() {
        let checkScheduled = false;
        let observer = null;

        const dismissIfOpen = () => {
            checkScheduled = false;
            // 图片全屏中站点常因 :fullscreen 改变可见性，别把这种变化当成「站点灯箱开了」
            try { if (zoomFSM.isFsActive() || fsExitHoldAt) return; } catch (e) { }
            if (isImageInLightboxMode()) zoomFSM.dispatch('DISMISS');
        };

        const scheduleCheck = () => {
            if (checkScheduled) return;
            checkScheduled = true;
            requestAnimationFrame(dismissIfOpen);
        };

        const isRelevantMutation = (mutation) => {
            if (mutation.type === 'attributes') {
                const target = mutation.target;
                if (!target || target.nodeType !== Node.ELEMENT_NODE) return false;
                // Lightbox 状态只可能通过这些属性发生可见变化。
                return target === document.body ||
                       target === document.documentElement ||
                       !!target.closest(LIGHTBOX_SELECTOR_STR) ||
                       !!target.closest('[role="dialog"],[aria-modal="true"]') ||
                       target.matches?.('[data-fancybox],[data-lightbox],.lightbox,.fancybox,.pswp,.viewer-container');
            }

            if (mutation.type === 'childList') {
                // 新增和移除都可能改变灯箱状态，两处都要检查（只查 addedNodes 会在灯箱移除后保留旧状态）。
                const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
                for (const node of nodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;
                    if (node.matches?.(LIGHTBOX_SELECTOR_STR)) return true;
                    if (node.matches?.('[role="dialog"],[aria-modal="true"],img,[data-fancybox],[data-lightbox],.lightbox,.fancybox,.pswp,.viewer-container')) return true;
                    if (node.querySelector?.(LIGHTBOX_SELECTOR_STR)) return true;
                    if (node.querySelector?.('[role="dialog"],[aria-modal="true"],[data-fancybox],[data-lightbox],.lightbox,.fancybox,.pswp,.viewer-container')) return true;
                }
                return false;
            }

            return false;
        };

        observer = new MutationObserver(mutations => {
            // Observer 仍监听页面结构，但真正的 Lightbox 检测只在
            // 可能影响 Lightbox 状态的 mutation 上触发，并且每帧最多检测一次。
            for (const mutation of mutations) {
                if (isRelevantMutation(mutation)) {
                    invalidateLightboxState();
                    scheduleCheck();
                    break;
                }
            }
        });

        // body 理论上已经存在（@run-at document-end），但脚本被别的方式提前注入时可能还没有：
        // observe(null) 会抛 TypeError 并让 mainInit 后半段（事件流、心跳）全部装不上。
        // documentElement 一定存在，挂在它上面监听的覆盖面与 body 一致。
        const lbRoot = document.body || document.documentElement;
        if (lbRoot) {
            observer.observe(lbRoot, {
                subtree: true,
                childList: true,
                attributes: true,
                attributeFilter: ['class', 'style', 'aria-hidden', 'aria-modal']
            });
        }

        // ★ 测试修复：点击图片打开帖子前，先立即结束当前放大状态。
        // 某些站点在 click 之前就会执行导航/新标签页逻辑，单靠 click 可能来不及。
        // 这里只处理当前放大源图片或其链接，不改变普通页面点击行为。
        const dismissZoomBeforeOpen = (e) => {
            if (!zoomFSM.hasActiveZoom()) return;

            // 已有预览时，只要按下位置仍在「原图区域」内就视为点击原图/其链接（不依赖 event.target 必须是 img）。
            const t = deepTarget(e);
            if (t && t.closest && t.closest('.image-zoom-container')) return;

            const sourceRect = zoomFSM.getSourceRect ? zoomFSM.getSourceRect() : null;
            if (!sourceRect) return;

            const x = Number(e.clientX);
            const y = Number(e.clientY);
            if (!Number.isFinite(x) || !Number.isFinite(y)) return;
            if (!inRect(x, y, sourceRect)) return;

            // pointerdown / mousedown 在导航、新标签、站点 click 代理之前执行，
            // 因此无论 blurDismiss 开关状态如何，都先清掉旧放大实例。
            zoomFSM.dispatch('DISMISS');
        };

        // pointerdown 优先于 click：用户点击图片准备打开帖子时先销毁预览。
        // 现代浏览器使用 Pointer Events，因此不再同时监听 mousedown，避免一次点击
        // 连续进入两次 DISMISS；仅在极少数不支持 PointerEvent 的环境回退到 mousedown。
        if ('PointerEvent' in window) {
            document.addEventListener('pointerdown', dismissZoomBeforeOpen, true);
        } else {
            document.addEventListener('mousedown', dismissZoomBeforeOpen, true);
        }

        document.addEventListener('click', (e) => {
            const t = deepTarget(e);
            if (!t || !t.closest) return;
            const trigger = t.closest(
                'img,[data-fancybox],[data-lightbox],.zoomable,.lightbox,.gallery-item,.fancybox,' +
                '[onclick*="zoom"],[onclick*="lightbox"],[onclick*="gallery"],[onclick*="preview"]'
            );
            if (!trigger) return;
            zoomFSM.dispatch('DISMISS');
            setTimeout(dismissIfOpen, 0);
        }, true);

        dismissIfOpen();
    }

    // setupLightboxObserver（灯箱观察）

    // 10. 滚轮管理器
    // Bilibili player helper：仅负责全屏滚轮音量辅助与音量提示。
const bilibiliVolumeModule = (function() {
        let enabled = storageGet('bilibili_volume_enabled', true);
        let toast = null;

        function isInFullscreenMode() {
            if (document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement) return true;
            if (document.body.classList.contains('player-mode-webfullscreen')) return true;
            const player = document.querySelector('.bpx-player-container');
            return !!(player && player.classList.contains('state-fullscreen'));
        }

        function findVideoElement() {
            const fe = document.fullscreenElement || document.webkitFullscreenElement || document.mozFullScreenElement;
            if (fe) {
                const v = fe.querySelector('video');
                if (v) return v;
            }
            return document.querySelector('.bpx-player-container video, video');
        }

        function applyVolume(video, v) {
            const c = Math.max(0, Math.min(1, v));
            try {
                const p = window.player;
                if (p && typeof p.setVolume === 'function') {
                    p.setVolume(Math.round(c * 100));
                    if (c > 0) { typeof p.setMute === 'function' ? p.setMute(false) : (video.muted = false); }
                    return;
                }
            } catch (e) { }
            video.volume = c;
            video.muted = false;
        }

        function getVolume(video) {
            try {
                const p = window.player;
                if (p && typeof p.getVolume === 'function') return p.getVolume() / 100;
            } catch (e) { }
            return video.volume;
        }

        function volIcon(volume) {
            if (volume === 0) return `<svg width="28" height="28" viewBox="0 0 1024 1024"><path d="M64 362.67v298.66h198.33L512 911V113L262.33 362.67H64zM736 512c0-43.56-11.28-83.22-33.83-119-22.56-35.78-52.5-63-89.83-81.67v399c37.33-17.11 67.28-43.55 89.83-79.33C724.72 595.22 736 555.56 736 512z" fill="currentColor"></path><path d="M704.5 320.5l-384 384M320.5 320.5l384 384" stroke="currentColor" stroke-width="56" stroke-linecap="round" fill="none"></path></svg>`;
            return `<svg width="28" height="28" viewBox="0 0 1024 1024"><path d="M64 362.67v298.66h198.33L512 911V113L262.33 362.67H64zM736 512c0-43.56-11.28-83.22-33.83-119-22.56-35.78-52.5-63-89.83-81.67v399c37.33-17.11 67.28-43.55 89.83-79.33C724.72 595.22 736 555.56 736 512zM612.33 75.67v102.67c71.56 21.78 130.67 63.39 177.33 124.83 46.67 61.44 70 131.06 70 208.83 0 77.78-23.33 147.39-70 208.83C743 782.28 683.89 823.89 612.33 845.66v102.67C677.67 932.78 736.78 904 789.67 862s94.5-93.33 124.83-154S960 582 960 512s-15.17-135.33-45.5-196c-30.34-60.67-71.94-112-124.83-154s-112-70.78-177.34-86.33z" fill="currentColor"></path></svg>`;
        }

        function showVolumeToast(volume) {
            if (!toast) {
                toast = document.createElement('div');
                toast.id = 'bilibili-volume-toast';
                toast.style.cssText = `position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);
                    background:rgba(255,255,255,.9);color:#333;padding:8px 16px;border-radius:8px;z-index:2147483647;
                    font-size:26px;font-weight:300;opacity:0;transition:opacity .3s;pointer-events:none;
                    box-shadow:0 4px 20px rgba(0,0,0,.2);min-width:90px;text-align:center;backdrop-filter:blur(10px);
                    display:flex;align-items:center;justify-content:center;gap:8px;`;
            }
            const parent = document.fullscreenElement || document.body;
            if (!toast.parentNode || toast.parentNode !== parent) {
                if (toast.parentNode) toast.parentNode.removeChild(toast);
                parent.appendChild(toast);
            }
            toast.innerHTML = volIcon(volume) + `<span>${volume === 0 ? '静音' : Math.round(volume * 100) + '%'}</span>`;
            toast.style.opacity = '1';
            if (toast.timeoutId) clearTimeout(toast.timeoutId);
            toast.timeoutId = setTimeout(() => {
                toast.style.opacity = '0';
                setTimeout(() => { if (toast && toast.parentNode) toast.parentNode.removeChild(toast); }, 300);
            }, 2000);
        }

        function isBilibiliHost() {
            return window.location.hostname.includes('bilibili.com');
        }

        function onWheel(e) {
            // ★ 必须带域名判断：onWheel 是滚轮事件链的末端（wheelManager → onWheel），
            // 少了这道门槛，任何站点只要进入全屏且页面里存在 <video>，
            // 滚轮都会被拿去做音量调节，而不是页面原本的滚动/缩放行为。
            if (!enabled || !isBilibiliHost() || !isInFullscreenMode()) return false;
            const video = findVideoElement();
            if (!video) return false;
            e.stopPropagation();
            e.preventDefault();
            const target = Math.max(0, Math.min(1, getVolume(video) + (e.deltaY > 0 ? -0.02 : 0.02)));
            applyVolume(video, target);
            showVolumeToast(target);
            return true;
        }

        function init() {
            if (!isBilibiliHost()) return;
            // 不接管方向键（交给 B 站原生播放器）；本模块仅负责全屏滚轮音量辅助与音量提示。
        }

        return {
            init, onWheel,
            // 供 wheelManager 判断是否需要挂滚轮监听：同样必须限定站点，
            // 否则非 B 站页面一进全屏就会被挂上滚轮拦截。
            isFullscreenActive: () => isBilibiliHost() && isInFullscreenMode(),
            get isEnabled() { return enabled; },
            setEnabled(v) { enabled = v; storageSet('bilibili_volume_enabled', v); }
        };
    })();


    // 10. Bilibili 播放器辅助

    // wheelManager（滚轮调度）


    // 11. 样式 / 悬浮按钮 / 配置面板 / 自定义规则
    let styleElement = null, dockStyleElement = null;

    function injectStyles() {
        if (!dockStyleElement) {
            const s = document.createElement('style');
            s.textContent = `
                #zoomDockZone{position:fixed;right:0;top:50%;transform:translateY(-50%);width:110px;height:120px;z-index:100000;pointer-events:none}
                #zoomDockZone.iz-dock-suppressed{opacity:0!important;visibility:hidden!important;pointer-events:none!important}
                /* 整块 110×120 的悬浮区永远是「透明」的：pointer-events 只给球和齿轮，
                   否则展开时右边缘这一条会变成 110px 宽的死区——点击全部被 zone 吞掉。 */
                #zoomDock{position:absolute;right:-20px;top:10px;width:44px;height:44px;border-radius:22px 0 0 22px;background:rgba(52,211,153,.20)!important;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(52,211,153,.32)!important;border-right:none;box-shadow:0 2px 8px rgba(0,0,0,.18)!important;display:flex;align-items:center;justify-content:center;padding-left:2px;transition:right .35s cubic-bezier(.34,1.56,.64,1),opacity .3s ease,background .3s ease;opacity:.6;pointer-events:auto;cursor:pointer;z-index:100001}
                #zoomDockZone.open #zoomDock{right:0;opacity:1}
                #zoomDock.off{background:rgba(239,68,68,.20)!important;border-color:rgba(239,68,68,.32)!important}
                #zoomDock.off .icon-svg{opacity:.7}
                #zoomDock.hp{background:rgba(255,152,0,.22)!important;border-color:rgba(255,152,0,.35)!important}
                #zoomDockZone.open #zoomDock:hover{filter:brightness(1.25)}
                .icon-svg{width:20px;height:20px;fill:none;stroke:rgba(255,255,255,.92);stroke-width:2;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 2px 4px rgba(0,0,0,.2));pointer-events:none;transition:transform .35s cubic-bezier(.34,1.56,.64,1);transform:translateX(-8px)}
                #zoomDockZone.open .icon-svg{transform:translateX(0)}
                #statusDot{position:absolute;right:6px;top:50%;transform:translateY(-50%);width:6px;height:6px;border-radius:50%;background:#34d399;box-shadow:0 0 12px rgba(52,211,153,.5);transition:background .3s,box-shadow .3s;opacity:.7;pointer-events:none}
                #zoomDock.off #statusDot{background:#f87171;box-shadow:0 0 12px rgba(248,113,113,.5)}
                #zoomDock.hp #statusDot{background:#ffb74d;box-shadow:0 0 12px rgba(255,152,0,.5)}
                #zoomDockZone.open #statusDot{opacity:1}
                #zoomSettings{position:absolute;right:0;top:62px;width:32px;height:32px;border-radius:16px 0 0 16px;background:rgba(20,24,44,.75)!important;backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid rgba(255,255,255,.14)!important;border-right:none;box-shadow:0 4px 20px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;cursor:pointer;opacity:0;transform:translateX(18px) scale(.9);pointer-events:none;transition:all .35s cubic-bezier(.34,1.56,.64,1) .06s;z-index:100002}
                #zoomDockZone.open #zoomSettings{opacity:1;transform:translateX(0) scale(1);pointer-events:auto}
                #zoomSettings:hover{background:rgba(30,36,64,.85)!important;border-color:rgba(251,191,36,.35)!important;box-shadow:0 4px 28px rgba(251,191,36,.18)}
                #zoomSettings .icon-svg--gear{width:16px;height:16px;stroke:rgba(255,255,255,.9);stroke-width:2;fill:none;transition:stroke .3s,transform .6s ease;pointer-events:none}
                #zoomSettings:hover .icon-svg--gear{stroke:#fbbf24;transform:rotate(60deg)}
                /* 规则包有新版本时的未读小点：柔粉渐变 + 呼吸光圈，打开面板即熄 */
                #zoomSettings #izPackNewDot{position:absolute;top:-3px;right:3px;width:9px;height:9px;border-radius:50%;
                  background:linear-gradient(135deg,#fda4af,#f472b6);border:1.5px solid rgba(20,24,44,.92);
                  opacity:0;transform:scale(.4);pointer-events:none;
                  transition:opacity .2s ease,transform .26s cubic-bezier(.34,1.56,.64,1)}
                #zoomSettings #izPackNewDot.on{opacity:1;transform:scale(1);animation:izPackDotPulse 2.4s ease-in-out infinite}
                @keyframes izPackDotPulse{0%,100%{box-shadow:0 0 0 0 rgba(244,114,182,.4)}50%{box-shadow:0 0 0 4px rgba(244,114,182,0)}}
                @media (prefers-reduced-motion: reduce){#zoomSettings #izPackNewDot.on{animation:none}}
                .zoom-bubble-tip{position:fixed;background:rgba(20,20,40,.80);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);border:1px solid rgba(255,255,255,.08);color:rgba(255,255,255,.90);padding:6px 16px;border-radius:10px;font-size:12px;font-weight:450;letter-spacing:.3px;font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;white-space:nowrap;opacity:0;pointer-events:none;transition:opacity .16s ease;z-index:100003;box-shadow:0 8px 30px rgba(0,0,0,.4)}
                .zoom-bubble-tip::after{content:'';position:absolute;right:-6px;top:50%;transform:translateY(-50%);border:6px solid transparent;border-left-color:rgba(20,20,40,.80);border-right:0}
                .zoom-bubble-tip.visible{opacity:1;transition-delay:.16s}
                body.zoom-dock-dragging,body.zoom-dock-dragging *{transition:none!important;cursor:grabbing!important;user-select:none!important}
                body.zoom-dock-dragging #zoomDock{cursor:grabbing!important}
                /* ===== 放大图外壳（hull）与信息栏（capbar）===== */
                /* 图片全屏底板：铺满屏幕的纯色底，把页面其他内容挡在外面（F 键）。 */
                #hvFsBackdrop{position:fixed;inset:0;background:#0a0b10;opacity:0;pointer-events:none;
                  transition:opacity .22s ease;z-index:9998}
                #hvFsBackdrop.on{opacity:1}
                /* 全屏态：外壳在白底页面上负责托住图片，黑底上没有意义，反而像相框 */
                .image-zoom-container.hv-fs .hv-hull{display:none!important}
                .image-zoom-container.hv-fs .hv-capbar{left:50%!important;right:auto!important;top:auto!important;
                  bottom:-52px!important;transform:translateX(-50%)!important;
                  max-width:min(720px,calc(100vw - 80px))!important;white-space:normal!important}
                .image-zoom-container .hv-hull{position:absolute;inset:-10px;border-radius:18px;z-index:0;pointer-events:none;
                  /* 外壳不做 backdrop-filter：它跟着 FLIP 逐帧缩放，模糊会强制每帧重算背景，是入场卡顿的主因。
                     底色略加实，静态观感与原来的雾面几乎一致。 */
                  background:linear-gradient(160deg,rgba(255,255,255,.88),rgba(255,255,255,.72));
                  border:1px solid rgba(255,255,255,.85);
                  box-shadow:0 24px 60px -22px rgba(12,14,20,.55),0 2px 10px rgba(12,14,20,.14)}
                .image-zoom-container .hv-capbar{position:absolute;left:-10px;right:-10px;top:calc(100% + 12px);z-index:3;
                  display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 10px;padding:7px 12px 8px;border-radius:12px;
                  background:linear-gradient(160deg,rgba(255,255,255,.96),rgba(255,255,255,.88));
                  border:1px solid rgba(255,255,255,.92);
                  box-shadow:0 14px 34px -18px rgba(12,14,20,.5),0 1px 4px rgba(12,14,20,.10);
                  color:#1a1c24;font:500 11.5px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;
                  pointer-events:none;opacity:0;transition:opacity .22s ease;white-space:nowrap;overflow:hidden}
                .image-zoom-container .hv-capbar .hv-capname{font-weight:650;font-size:12px;color:#14161d;max-width:52%;
                  overflow:hidden;text-overflow:ellipsis;flex:0 1 auto}
                .image-zoom-container .hv-capbar #izImageInfo{flex:1 1 auto;min-width:0;color:rgba(26,28,36,.62);
                  overflow:hidden;text-overflow:ellipsis;opacity:1!important}
                .image-zoom-container .hv-capbar #izImageCaption{flex:1 1 100%;color:rgba(26,28,36,.55);
                  overflow:hidden;text-overflow:ellipsis;line-height:1.45;opacity:1!important}
                .image-zoom-container.hv-nocap .hv-capbar{opacity:0!important}
                /* ★ 换图等待角标：左上角独立浮层，转圈 + 扫光，与右上角锁定标对称 */
                .image-zoom-container .hv-hdwait{position:absolute;left:12px;top:12px;z-index:4;pointer-events:none;
                  display:inline-flex;align-items:center;gap:7px;padding:6px 12px 6px 10px;border-radius:13px;
                  background:linear-gradient(168deg,rgba(255,255,255,.96),rgba(243,247,255,.9));
                  border:1px solid rgba(37,99,235,.16);color:#1d3163;
                  box-shadow:0 10px 24px -14px rgba(12,14,20,.5),0 1px 4px rgba(12,14,20,.08);
                  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);
                  font:600 11.5px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif;
                  white-space:nowrap;overflow:hidden;animation:hvHdChipIn .2s ease-out both}
                .image-zoom-container .hv-hdwait::after{content:'';position:absolute;inset:0;pointer-events:none;
                  background:linear-gradient(100deg,transparent 22%,rgba(59,130,246,.18) 50%,transparent 78%);
                  transform:translateX(-130%);animation:hvHdSweep 1.7s ease-in-out .1s infinite}
                .image-zoom-container .hv-hdwait-spin{width:11px;height:11px;border-radius:50%;flex:0 0 auto;
                  border:1.6px solid rgba(59,130,246,.22);border-top-color:#3b82f6;animation:hvHdSpin .78s linear infinite}
                .image-zoom-container .hv-hdwait-txt{font-style:normal}
                @keyframes hvHdSpin{to{transform:rotate(360deg)}}
                @keyframes hvHdSweep{0%{transform:translateX(-130%)}55%,100%{transform:translateX(130%)}}
                @keyframes hvHdChipIn{from{opacity:0;transform:translateY(-3px) scale(.97)}to{opacity:1;transform:none}}
                /* ★ 锁定标签：放大图右上角的常显小卡；品牌蓝点缀，细描边挂锁，不挡画面、不吃点击 */
                .image-zoom-container .hv-lock-chip{position:absolute;top:12px;right:12px;z-index:4;pointer-events:none;
                  display:inline-flex;align-items:center;gap:7px;padding:6px 12px 6px 7px;border-radius:13px;
                  background:linear-gradient(168deg,rgba(255,255,255,.95),rgba(245,248,255,.88));
                  border:1px solid rgba(37,99,235,.14);color:#16224a;white-space:nowrap;
                  font:600 11.5px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
                  box-shadow:0 8px 22px -14px rgba(22,34,74,.5),0 1px 2px rgba(22,34,74,.06),
                             inset 0 1px 0 rgba(255,255,255,.92);
                  -webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);
                  opacity:0;transform:translateY(-5px) scale(.98);
                  transition:opacity .2s cubic-bezier(.16,1,.3,1),transform .28s cubic-bezier(.16,1,.3,1)}
                .image-zoom-container .hv-lock-chip .hv-lock-ic{width:19px;height:19px;flex:0 0 auto;
                  display:grid;place-items:center;border-radius:6px;color:#2563eb;
                  background:linear-gradient(150deg,rgba(37,99,235,.14),rgba(61,123,247,.06));
                  box-shadow:inset 0 0 0 1px rgba(37,99,235,.12)}
                .image-zoom-container .hv-lock-chip .hv-lock-ic svg{width:11.5px;height:11.5px;display:block}
                .image-zoom-container .hv-lock-chip .hv-lock-main{font-weight:650;letter-spacing:.01em}
                .image-zoom-container .hv-lock-chip .hv-lock-sep{width:1px;height:10px;margin:0 1px;
                  background:rgba(22,34,74,.14)}
                .image-zoom-container .hv-lock-chip .hv-lock-hint{display:inline-flex;align-items:center;gap:4px;
                  font-weight:500;font-size:11px;color:rgba(22,34,74,.55)}
                .image-zoom-container .hv-lock-chip .hv-lock-key{display:inline-grid;place-items:center;
                  min-width:15px;height:15px;padding:0 4px;border-radius:4.5px;color:#2a3a63;
                  background:rgba(255,255,255,.92);
                  box-shadow:inset 0 0 0 1px rgba(22,34,74,.16),0 1px 0 rgba(22,34,74,.08);
                  font:650 10px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
                .image-zoom-container .hv-lock-chip.on{opacity:1;transform:none}
                .image-zoom-container .hv-lock-chip.on .hv-lock-ic svg{animation:hvLockPop .36s cubic-bezier(.16,1,.3,1) both}
                @keyframes hvLockPop{0%{transform:scale(.78)}62%{transform:scale(1.07)}100%{transform:scale(1)}}
                @media (prefers-reduced-motion:reduce){
                  .image-zoom-container .hv-lock-chip.on .hv-lock-ic svg{animation:none}
                }
                @media (prefers-color-scheme: dark){
                  .image-zoom-container .hv-hull{background:linear-gradient(160deg,rgba(28,30,40,.84),rgba(20,22,30,.70));
                    border-color:rgba(255,255,255,.12);
                    box-shadow:0 24px 60px -22px rgba(0,0,0,.8),0 2px 10px rgba(0,0,0,.4)}
                  .image-zoom-container .hv-capbar{background:linear-gradient(160deg,rgba(30,32,42,.94),rgba(22,24,32,.86));
                    border-color:rgba(255,255,255,.10);
                    box-shadow:0 14px 34px -18px rgba(0,0,0,.75),0 1px 4px rgba(0,0,0,.35);color:#eceef4}
                  .image-zoom-container .hv-capbar .hv-capname{color:#f6f7fb}
                  .image-zoom-container .hv-capbar #izImageInfo{color:rgba(236,238,244,.62)}
                  .image-zoom-container .hv-capbar #izImageCaption{color:rgba(236,238,244,.55)}
                  .image-zoom-container .hv-lock-chip{background:linear-gradient(168deg,rgba(31,35,47,.95),rgba(24,27,37,.88));
                    border-color:rgba(255,255,255,.10);color:#eef2fb;
                    box-shadow:0 10px 26px -14px rgba(0,0,0,.82),inset 0 1px 0 rgba(255,255,255,.06)}
                  .image-zoom-container .hv-lock-chip .hv-lock-ic{color:#9cb6ff;
                    background:linear-gradient(150deg,rgba(96,140,255,.16),rgba(96,140,255,.06));
                    box-shadow:inset 0 0 0 1px rgba(120,160,255,.18)}
                  .image-zoom-container .hv-lock-chip .hv-lock-sep{background:rgba(255,255,255,.14)}
                  .image-zoom-container .hv-lock-chip .hv-lock-hint{color:rgba(238,242,251,.60)}
                  .image-zoom-container .hv-lock-chip .hv-lock-key{background:rgba(255,255,255,.10);color:#dfe7f8;
                    box-shadow:inset 0 0 0 1px rgba(255,255,255,.18),0 1px 0 rgba(0,0,0,.25)}
                }
                /* ===== 统一提示组件（hvToast）：白底/深底 + 品牌蓝图标 + 缩放淡入 ===== */
                .hv-toast{position:fixed;z-index:1000001;display:flex;align-items:center;gap:10px;
                  padding:11px 17px;border-radius:14px;font-size:13px;font-weight:600;line-height:1.5;
                  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
                  background:rgba(255,255,255,.96);color:#0b1220;border:1px solid rgba(203,213,225,.9);
                  box-shadow:0 12px 32px -10px rgba(15,23,42,.28),0 2px 6px rgba(15,23,42,.08);
                  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
                  opacity:0;pointer-events:none;max-width:min(440px,86vw);
                  transition:opacity .26s cubic-bezier(.16,1,.3,1),transform .3s cubic-bezier(.16,1,.3,1)}
                .hv-toast .hv-t-ic{width:20px;height:20px;border-radius:50%;flex:0 0 auto;display:grid;place-items:center;
                  font-size:11px;font-weight:800;color:#fff;background:linear-gradient(135deg,#2563eb,#3d7bf7);
                  box-shadow:0 2px 8px -2px rgba(37,99,235,.55)}
                .hv-toast .hv-t-tx{min-width:0}
                .hv-toast .hv-t-act{margin-left:4px;padding:4px 10px;border-radius:999px;border:1px solid rgba(37,99,235,.35);
                  background:rgba(37,99,235,.08);color:#1d4ed8;font:inherit;font-size:12px;font-weight:700;
                  cursor:pointer;pointer-events:auto;transition:background .18s ease,transform .18s ease}
                .hv-toast .hv-t-act:hover{background:rgba(37,99,235,.16);transform:translateY(-1px)}
                .hv-toast.err .hv-t-ic{background:linear-gradient(135deg,#dc2626,#f87171);box-shadow:0 2px 8px -2px rgba(220,38,38,.5)}
                .hv-toast.warn .hv-t-ic{background:linear-gradient(135deg,#b45309,#f59e0b);box-shadow:0 2px 8px -2px rgba(180,83,9,.5)}
                .hv-toast.mid{left:50%;top:50%;transform:translate(-50%,-50%) translateY(10px) scale(.95)}
                .hv-toast.mid.on{opacity:1;transform:translate(-50%,-50%) translateY(0) scale(1)}
                .hv-toast.center{left:50%;top:50%;transform:translate(-50%,-50%) translateY(10px) scale(.95)}
                .hv-toast.center.on{opacity:1;transform:translate(-50%,-50%) translateY(0) scale(1)}
                .hv-toast.bottom{left:50%;bottom:30px;transform:translateX(-50%) translateY(14px) scale(.96)}
                .hv-toast.bottom.on{opacity:1;transform:translateX(-50%) translateY(0) scale(1)}
                @media (prefers-color-scheme: dark){
                  .hv-toast{background:rgba(26,32,48,.96);color:#f1f5f9;border-color:rgba(255,255,255,.14);
                    box-shadow:0 12px 32px -10px rgba(0,0,0,.7),0 2px 6px rgba(0,0,0,.4)}
                }
                @media (prefers-reduced-motion: reduce){.hv-toast{transition:opacity .12s linear}}
                                /* ===== 设计 token（浅色）===== */
                #izModalOverlay,#izIntroOverlay,#izConfigPanel,#izIntroPanel,#izUpdateNotice,#izHelpModal{
                  --iz-bg-1:rgba(255,255,255,.92);--iz-bg-2:rgba(255,255,255,.55);--iz-bg-3:#ffffff;--iz-bg-4:rgba(248,250,252,.8);--iz-bg-5:#f1f5f9;
                  --iz-bd-1:rgba(203,213,225,.75);--iz-bd-2:#dbe3ec;
                  /* ★ 次级/三级文字整体加深一档：原来 muted(#64748b)/faint(#94a3b8) 在浅底上对比度不足，
                        小字（分区提示、滑杆刻度、折叠说明）几乎看不清，用户容易整块忽略。 */
                  --iz-tx-1:#0b1220;--iz-tx-2:#1e293b;--iz-tx-muted:#44506b;--iz-tx-faint:#64748b;
                  --iz-accent:#2563eb;--iz-accent-solid:#2563eb;--iz-accent-soft:rgba(37,99,235,.13);
                  --iz-grad:linear-gradient(135deg,#2563eb,#3d7bf7);
                  /* ★ 蓝色主调扩展 token：面板整体走蓝，不再中性灰 */
                  --iz-accent-deep:#1d4ed8;
                  --iz-accent-line:rgba(37,99,235,.3);
                  --iz-blue-tint:rgba(37,99,235,.055);
                  --iz-blue-tint-2:rgba(37,99,235,.1);
                  --iz-hover-bg:rgba(255,255,255,.9);--iz-scroll:#bfcbd9;
                  --iz-shadow:0 25px 60px -12px rgba(15,23,42,.35);--iz-inset-ring:rgba(255,255,255,.6);--iz-overlay:rgba(15,23,42,.45);
                  --iz-danger:#dc2626;--iz-danger-soft:rgba(220,38,38,.09);
                  --iz-ok:#047857;--iz-ok-soft:rgba(4,120,87,.1);
                  --iz-warn:#b45309;--iz-warn-bg:#fdf6e9;--iz-warn-tx:#7c3a06;--iz-warn-bd:#e8bf7d;
                  --iz-lead-bg:linear-gradient(135deg,rgba(37,99,235,.08),rgba(61,123,247,.06));--iz-lead-bd:rgba(37,99,235,.16);
                  --iz-r-sm:10px;--iz-r-md:12px;--iz-r-lg:16px;--iz-r-xl:24px;
                }
                /* ===== 设计 token（暗色，跟随系统）===== */
                @media (prefers-color-scheme: dark){
                  #izModalOverlay,#izIntroOverlay,#izConfigPanel,#izIntroPanel,#izUpdateNotice,#izHelpModal{
                    --iz-bg-1:rgba(20,25,40,.94);--iz-bg-2:rgba(255,255,255,.05);--iz-bg-3:rgba(255,255,255,.075);--iz-bg-4:rgba(255,255,255,.055);--iz-bg-5:rgba(255,255,255,.1);
                    --iz-bd-1:rgba(255,255,255,.13);--iz-bd-2:rgba(255,255,255,.17);
                    --iz-tx-1:#f8fafc;--iz-tx-2:#e8edf5;--iz-tx-muted:#c3cbd8;--iz-tx-faint:#9aa5b6;
                    --iz-accent:#6ba3ff;--iz-accent-solid:#3d7bf7;--iz-accent-soft:rgba(107,163,255,.26);
                    --iz-grad:linear-gradient(135deg,#2563eb,#4d8bf9);
                    --iz-accent-deep:#8ab8ff;
                    --iz-accent-line:rgba(107,163,255,.34);
                    --iz-blue-tint:rgba(107,163,255,.09);
                    --iz-blue-tint-2:rgba(107,163,255,.15);
                    --iz-hover-bg:rgba(255,255,255,.10);--iz-scroll:rgba(255,255,255,.24);
                    --iz-shadow:0 25px 60px -12px rgba(0,0,0,.72);--iz-inset-ring:rgba(255,255,255,.08);--iz-overlay:rgba(0,0,0,.62);
                    --iz-danger:#f87171;--iz-danger-soft:rgba(248,113,113,.15);
                    --iz-ok:#34d399;--iz-ok-soft:rgba(52,211,153,.14);
                    --iz-warn:#fbbf24;--iz-warn-bg:rgba(245,158,11,.16);--iz-warn-tx:#fcd34d;--iz-warn-bd:rgba(245,158,11,.35);
                    --iz-lead-bg:linear-gradient(135deg,rgba(107,163,255,.14),rgba(61,123,247,.10));--iz-lead-bd:rgba(107,163,255,.24);
                  }
                }
                #izModalOverlay{position:fixed;inset:0;z-index:99999;display:none;align-items:center;justify-content:center;padding:24px;background:var(--iz-overlay);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px)}
                #izModalOverlay.anim-in{animation:izOverlayFade .24s ease}
                #izModalOverlay.anim-out{animation:izOverlayFadeOut .3s ease forwards}
                @keyframes izOverlayFade{from{opacity:0}to{opacity:1}}
                @keyframes izOverlayFadeOut{from{opacity:1}to{opacity:0}}
                #izConfigPanel{width:100%;max-width:780px;height:min(92vh,800px);max-height:92vh;background:var(--iz-bg-1);border-radius:var(--iz-r-xl);box-shadow:var(--iz-shadow),0 0 0 1px var(--iz-inset-ring) inset;overflow:hidden;animation:izPanelSlide .40s cubic-bezier(.16,1,.3,1);display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;box-sizing:border-box;color:var(--iz-tx-1)}
                @keyframes izPanelSlide{from{opacity:0;transform:translateY(28px) scale(.96)}to{opacity:1;transform:translateY(0) scale(1)}}
                .iz-panel-scroll{flex:1;overflow-y:auto;padding:0 28px 12px 28px;scroll-behavior:smooth}.iz-top-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px;align-items:stretch}.iz-top-grid>.iz-section{margin-top:12px;min-width:0;display:flex;flex-direction:column}.iz-switch-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;flex:1;align-items:stretch}.iz-switch-card{display:grid;grid-template-columns:24px minmax(0,1fr);grid-template-rows:auto auto;align-items:start;column-gap:12px;row-gap:3px;min-height:72px;padding:9px 10px;background:var(--iz-bg-4);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-md);cursor:pointer;user-select:none;transition:background .2s,border-color .2s,transform .2s}.iz-switch-card:hover{background:var(--iz-hover-bg);border-color:var(--iz-accent-soft);transform:translateY(-1px)}.iz-switch-card:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px}.iz-switch-card .iz-toggle{grid-column:1;grid-row:1;margin:1px 0 0 0;transform:scale(.64);transform-origin:top left;flex-shrink:0}.iz-switch-text{display:contents}.iz-switch-title{grid-column:2;grid-row:1;font-size:13px;font-weight:600;color:var(--iz-tx-2);line-height:1.35}.iz-switch-sub{grid-column:1 / -1;grid-row:2;font-size:12px;font-weight:400;color:var(--iz-tx-muted);line-height:1.5;margin-top:2px}.iz-bili-note{display:none}
                .iz-panel-scroll::-webkit-scrollbar{width:4px}
                .iz-panel-scroll::-webkit-scrollbar-track{background:transparent}
                .iz-panel-scroll::-webkit-scrollbar-thumb{background:var(--iz-scroll);border-radius:8px}
                /* ===== 新版面板布局（izn：左导航 + 分区视图）===== */
                #izConfigPanel{max-width:1000px}
                .izn-top{display:flex;align-items:center;gap:12px;padding:13px 20px;border-bottom:1px solid var(--iz-accent-line);flex-shrink:0;background:linear-gradient(180deg,var(--iz-blue-tint-2),var(--iz-blue-tint) 65%,transparent)}
                .izn-brand{display:flex;align-items:center;gap:9px;min-width:0}
                .izn-mark{width:28px;height:28px;border-radius:9px;background:var(--iz-grad);color:#fff;display:grid;place-items:center;font-size:13px;flex-shrink:0;box-shadow:0 4px 12px -4px var(--iz-accent-line)}
                .izn-name{font-size:15px;font-weight:750;color:var(--iz-accent-deep);white-space:nowrap}
                .izn-name em{font-style:normal;font-weight:500;color:var(--iz-tx-muted);font-size:11.5px;margin-left:5px}
                .izn-scope{display:inline-flex;align-items:center;gap:6px;background:var(--iz-blue-tint-2);color:var(--iz-accent-deep);border:1px solid var(--iz-accent-line);border-radius:999px;padding:3px 11px;font-size:11.5px;font-weight:650;min-width:0}
                .izn-scope .izn-sd{width:6px;height:6px;border-radius:50%;background:var(--iz-accent);flex-shrink:0}
                .izn-scope b{font-weight:750;max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
                .izn-saved{margin-left:auto;font-size:11.5px;font-weight:650;color:var(--iz-ok);display:flex;align-items:center;gap:5px;white-space:nowrap}
                .izn-saved::before{content:'';width:6px;height:6px;border-radius:50%;background:var(--iz-ok)}
                .izn-body{flex:1;display:flex;min-height:0}
                .izn-nav{width:190px;flex-shrink:0;border-right:1px solid var(--iz-accent-line);padding:10px 8px;display:flex;flex-direction:column;gap:2px;overflow-y:auto;overscroll-behavior:contain;background:var(--iz-blue-tint)}
                .izn-nav-group{font-size:10px;font-weight:800;letter-spacing:.12em;color:var(--iz-accent);opacity:.85;padding:10px 8px 4px}
                .izn-nav-item{display:flex;align-items:center;gap:8px;padding:7px 10px;border-radius:9px;border:1px solid transparent;background:none;color:var(--iz-tx-2);font-size:13px;cursor:pointer;text-align:left;width:100%;font-family:inherit;transition:.15s ease}
                .izn-nav-item:hover{background:var(--iz-blue-tint-2);color:var(--iz-accent-deep)}
                .izn-nav-item.on{background:var(--iz-accent)!important;border-color:var(--iz-accent)!important;color:#fff!important;font-weight:650;box-shadow:0 4px 12px -5px var(--iz-accent-line)}
                .izn-nav-item .izn-tag{margin-left:auto;font-size:10px;color:var(--iz-tx-muted);background:var(--iz-bg-5);border-radius:999px;padding:1px 6px;flex-shrink:0}
                .izn-nav-item.on .izn-tag{background:rgba(255,255,255,.26)!important;color:#fff!important}
                .iz-hist-cell>img{transition:transform .18s ease}
                .iz-hist-cell:hover>img{transform:scale(1.06)}
                .iz-hist-acts{position:absolute;left:0;right:0;bottom:0;display:flex;gap:4px;justify-content:flex-end;padding:3px;background:linear-gradient(transparent,rgba(0,0,0,.55));opacity:0;transition:opacity .15s ease}
                .iz-hist-cell:hover .iz-hist-acts{opacity:1}
                .iz-hist-acts button{border:none;border-radius:5px;background:rgba(255,255,255,.94);color:#1f2937;font-size:11px;line-height:1;padding:3px 6px;cursor:pointer;font-family:inherit}
                .iz-hist-acts button.iz-hist-del{color:var(--iz-danger)}
                .izn-content{flex:1;min-width:0;overflow-y:auto;overscroll-behavior:contain;padding:18px 22px 24px}
                .izn-content::-webkit-scrollbar{width:4px}
                .izn-content::-webkit-scrollbar-thumb{background:var(--iz-scroll);border-radius:8px}
                .izn-view{display:none}
                .izn-view.on{display:block;animation:izViewIn .3s cubic-bezier(.16,1,.3,1)}
                .izn-vhead{margin-bottom:14px}
                .izn-vtitle{font-size:19px;font-weight:750;color:var(--iz-accent-deep);margin:0 0 3px;letter-spacing:-.01em}
                .izn-vsub{font-size:12.5px;color:var(--iz-tx-muted);margin:0;line-height:1.65}
                .izn-sect{margin-bottom:16px}
                .izn-sect-h{display:flex;align-items:center;gap:8px;margin:0 0 9px;padding-bottom:7px;border-bottom:1px solid var(--iz-accent-line)}
                .izn-sect-h b{font-size:13px;font-weight:700;color:var(--iz-accent-deep);display:inline-flex;align-items:center;gap:7px}
                .izn-sect-h b::before{content:'';width:3px;height:13px;border-radius:2px;background:var(--iz-accent);flex:0 0 auto}
                .izn-sect-h .izn-hint{font-size:11.5px;font-weight:500;color:var(--iz-tx-faint)}
                .izn-sect-h .right{margin-left:auto;display:flex;gap:7px;align-items:center}
                .izn-row{display:flex;align-items:flex-start;gap:12px;padding:10px 0;border-bottom:1px dashed var(--iz-bd-1)}
                .izn-row:last-child{border-bottom:0}
                .izn-row .t{font-size:13px;font-weight:600;color:var(--iz-tx-2)}
                .izn-row .d{font-size:11.5px;color:var(--iz-tx-muted);line-height:1.55;margin-top:2px}
                .izn-row .rc{margin-left:auto;flex-shrink:0;display:flex;align-items:center;gap:8px}
                .izn-status{display:flex;align-items:center;gap:9px;background:var(--iz-bg-4);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-md);padding:10px 12px;font-size:12.5px;color:var(--iz-tx-2)}
                .izn-status .izn-sd{width:7px;height:7px;border-radius:50%;background:var(--iz-ok);flex-shrink:0}
                .izn-status .flex{flex:1;min-width:0}
                .izn-status .note{font-size:11px;color:var(--iz-tx-muted);margin-top:3px;line-height:1.5}
                .izn-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
                @media (max-width:900px){.izn-grid2{grid-template-columns:1fr}}
                .izn-diag{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
                @media (max-width:900px){.izn-diag{grid-template-columns:1fr}}
                .izn-diag button{text-align:left;border:1px solid var(--iz-bd-1);background:var(--iz-bg-4);border-radius:var(--iz-r-md);padding:10px 11px;cursor:pointer;font-family:inherit;transition:.15s ease;display:block;width:100%}
                .izn-diag button:hover{border-color:color-mix(in srgb,var(--iz-accent) 42%,transparent)}
                .izn-diag .q{display:block;font-size:12.5px;font-weight:650;color:var(--iz-tx-2);margin-bottom:2px}
                .izn-diag .a{display:block;font-size:11px;color:var(--iz-tx-muted);line-height:1.5}
                .izn-diag .a b{color:var(--iz-accent);font-weight:600}
                .izn-lock{display:flex;align-items:center;gap:9px;background:var(--iz-warn-bg);border:1px solid var(--iz-warn-bd);color:var(--iz-warn-tx);border-radius:var(--iz-r-md);padding:9px 12px;font-size:12.5px;margin-bottom:12px}
                .izn-lock .flex{flex:1}
                .izn-locked{opacity:.55}
                .izn-place-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
                @media (max-width:900px){.izn-place-grid{grid-template-columns:1fr}}
                .izn-place{border:1.5px solid var(--iz-bd-2);border-radius:var(--iz-r-md);background:var(--iz-bg-3);padding:9px;cursor:pointer;font-family:inherit;text-align:left;
                  transition:.18s cubic-bezier(.16,1,.3,1);display:block;width:100%}
                .izn-place:hover{border-color:var(--iz-accent-line);transform:translateY(-1.5px);box-shadow:0 6px 16px -10px rgba(37,99,235,.42)}
                .izn-place.on{border-color:var(--iz-accent)!important;background:var(--iz-blue-tint)!important;box-shadow:0 5px 16px -9px var(--iz-accent-line)}
                .izn-place .pn{display:block;font-size:12.5px;font-weight:700;color:var(--iz-tx-2)}
                .izn-place.on .pn{color:var(--iz-accent-deep)!important}
                .izn-place .pd{display:block;font-size:11px;color:var(--iz-tx-muted);line-height:1.5;margin-top:1px}
                /* 帮助 / 更新说明 弹窗 */
                #izHelpModal{position:fixed;inset:0;z-index:100001;display:none;align-items:center;justify-content:center;padding:24px;background:var(--iz-overlay);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
                #izHelpModal.open{display:flex}
                .izn-hmodal{width:min(620px,100%);max-height:86vh;background:var(--iz-bg-1);border-radius:var(--iz-r-lg);box-shadow:var(--iz-shadow),0 0 0 1px var(--iz-inset-ring) inset;display:flex;flex-direction:column;overflow:hidden;color:var(--iz-tx-1)}
                .izn-hhead{padding:16px 20px 0;display:flex;align-items:center;gap:9px;border-bottom:1px solid var(--iz-bd-1)}
                .izn-hmark{width:28px;height:28px;border-radius:9px;background:var(--iz-grad);color:#fff;display:grid;place-items:center;font-size:13px;flex-shrink:0}
                .izn-htabs{display:flex;gap:4px;margin-left:6px}
                .izn-htabs button{border:0;background:none;font-family:inherit;font-size:13px;font-weight:600;color:var(--iz-tx-muted);cursor:pointer;padding:7px 12px;border-radius:8px 8px 0 0;border-bottom:2px solid transparent;transition:.15s ease}
                .izn-htabs button:hover{color:var(--iz-tx-1)}
                .izn-htabs button.on{color:var(--iz-accent)!important;border-bottom-color:var(--iz-accent)!important;background:var(--iz-accent-soft)!important}
                .izn-hclose{margin-left:auto;border:0;background:none;color:var(--iz-tx-muted);font-size:15px;cursor:pointer;padding:4px 8px;border-radius:8px}
                .izn-hclose:hover{background:var(--iz-hover-bg);color:var(--iz-tx-1)}
                .izn-hbody{padding:15px 20px 18px;overflow-y:auto;overscroll-behavior:contain}
                .izn-htab{display:none}
                .izn-htab.on{display:block;animation:izOverlayFade .2s ease}
                .izn-hgroup{margin-bottom:14px}
                .izn-hgroup:last-child{margin-bottom:0}
                .izn-hgroup h4{margin:0 0 6px;font-size:12px;font-weight:700;color:var(--iz-accent);display:flex;align-items:center;gap:7px}
                .izn-hgroup h4::before{content:'';width:14px;height:2px;border-radius:2px;background:var(--iz-accent)}
                .izn-hgroup ul{margin:0;padding:0;list-style:none}
                .izn-hgroup li{font-size:12.5px;color:var(--iz-tx-2);line-height:1.7;padding:3px 0 3px 15px;position:relative}
                .izn-hgroup li::before{content:'';position:absolute;left:3px;top:11px;width:5px;height:5px;border-radius:50%;background:var(--iz-accent-soft);box-shadow:0 0 0 1.5px var(--iz-accent)}
                .izn-hgroup kbd{font-family:var(--mono,monospace);font-size:11px;background:var(--iz-accent-soft);color:var(--iz-accent);border:1px solid color-mix(in srgb,var(--iz-accent) 26%,transparent);border-bottom-width:2px;border-radius:5px;padding:1px 6px;margin:0 1px}
                .izn-hverline{display:flex;align-items:center;gap:8px;background:var(--iz-accent-soft);border:1px solid color-mix(in srgb,var(--iz-accent) 22%,transparent);border-radius:var(--iz-r-md);padding:9px 12px;margin-bottom:12px}
                .izn-hverline .v{font-family:var(--mono,monospace);font-weight:700;color:var(--iz-accent);font-size:13px}
                .izn-hverline .d{font-size:11.5px;color:var(--iz-tx-muted)}
                .izn-hnew{font-size:12px;color:var(--iz-tx-2);line-height:1.6;margin:0 0 13px;background:var(--iz-bg-4);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-md);padding:9px 12px}
                .izn-hnew b{color:var(--iz-accent)}
                .izn-hfoot{padding:0 20px 16px;display:flex;align-items:center;gap:8px}
                .izn-hfoot .ver{font-size:10.5px;color:var(--iz-tx-faint);font-family:var(--mono,monospace);margin-right:auto}
                @media (max-width:760px){
                  .izn-body{flex-direction:column}
                  .izn-nav{width:auto;flex-direction:row;overflow-x:auto;border-right:0;border-bottom:1px solid var(--iz-bd-1);padding:8px}
                  .izn-nav-group{display:none}
                  .izn-nav-item{width:auto;white-space:nowrap}
                  .izn-content{padding:14px}
                }
                .iz-panel-header{display:flex;align-items:center;justify-content:space-between;padding:20px 28px 0 28px;flex-shrink:0}
                .iz-panel-header-left{display:flex;align-items:center;gap:12px}
                .iz-panel-icon{width:38px;height:38px;background:var(--iz-grad);border-radius:var(--iz-r-md);display:flex;align-items:center;justify-content:center;color:#fff;font-size:20px;flex-shrink:0;box-shadow:0 4px 12px rgba(79,70,229,.3)}
                .iz-panel-title{font-size:20px;font-weight:600;color:var(--iz-tx-1);letter-spacing:-.3px}
                .iz-panel-title span{font-weight:400;color:var(--iz-tx-muted);font-size:14px;margin-left:6px}
                .iz-close-btn{width:36px;height:36px;border:none;background:var(--iz-bg-5);border-radius:50%;cursor:pointer;font-size:18px;color:var(--iz-tx-muted);display:flex;align-items:center;justify-content:center;transition:all .2s;flex-shrink:0;line-height:1}
                .iz-close-btn:hover{background:var(--iz-danger-soft);color:var(--iz-danger);transform:rotate(90deg)}
                .iz-close-btn:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px}
                .iz-section{margin-top:12px;background:var(--iz-bg-2);border-radius:var(--iz-r-lg);padding:14px 16px 16px 16px;border:1px solid var(--iz-bd-1)}
                .iz-section-title{font-size:13px;font-weight:600;color:var(--iz-tx-2);letter-spacing:.5px;margin-bottom:10px;display:flex;align-items:center;gap:8px}
                .iz-keymap-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
                .iz-key-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:46px;padding:8px 10px;background:var(--iz-bg-4);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-md);min-width:0}
                .iz-key-name{display:flex;flex-direction:column;gap:2px;min-width:0}
                .iz-key-name b{font-size:13px;font-weight:600;color:var(--iz-tx-2);line-height:1.3}
                .iz-key-name span{font-size:11px;color:var(--iz-tx-muted);line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
                .iz-key-cap{flex-shrink:0;min-width:68px;padding:5px 10px;font:600 12px/1.4 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--iz-tx-2);background:var(--iz-bg-2);border:1px solid var(--iz-bd-1);border-bottom-width:2px;border-radius:6px;cursor:pointer;transition:background .15s,border-color .15s}
                .iz-key-cap:hover{background:var(--iz-hover-bg);border-color:var(--iz-accent-soft)}
                .iz-key-cap.recording{background:var(--iz-accent);border-color:var(--iz-accent);color:#fff;animation:izKeyPulse 1s ease-in-out infinite}
                @keyframes izKeyPulse{0%,100%{opacity:1}50%{opacity:.55}}
                .iz-badge{background:var(--iz-accent-solid);color:#fff;font-size:11px;font-weight:600;padding:1px 8px;border-radius:20px;line-height:16px}
                .iz-row{display:flex;align-items:center;gap:14px;margin-bottom:14px}
                .iz-row:last-child{margin-bottom:0}
                .iz-row-label{font-size:14px;font-weight:500;color:var(--iz-tx-2);flex-shrink:0;min-width:100px}
                .iz-row-label .iz-hint{font-weight:400;font-size:12px;color:var(--iz-tx-muted);display:block;margin-top:1px}
                .iz-row-control{flex:1;min-width:0}
                .iz-checkbox-wrap{display:flex;align-items:center;gap:12px;cursor:pointer;user-select:none}
                .iz-checkbox-wrap:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px;border-radius:var(--iz-r-sm)}
                .iz-checkbox-custom{width:20px;height:20px;flex-shrink:0;border:2px solid var(--iz-bd-2);border-radius:6px;background-color:var(--iz-bg-3);transition:all .2s;display:flex;align-items:center;justify-content:center}
                .iz-checkbox-custom.checked{background-color:var(--iz-accent-solid);border-color:var(--iz-accent-solid)}
                .iz-checkbox-custom.checked::after{content:"✓";color:#fff;font-size:14px;font-weight:700;line-height:1}
                .iz-checkbox-label{font-size:14px;font-weight:500;color:var(--iz-tx-2)}
                .iz-checkbox-label .iz-sub{font-weight:400;font-size:12px;color:var(--iz-tx-muted);display:block;margin-top:1px}
                .iz-toggle-wrap{display:flex;align-items:center;gap:12px;cursor:pointer;user-select:none}
                .iz-toggle{position:relative;width:46px;height:28px;flex-shrink:0;background:var(--iz-bd-2);border-radius:20px;transition:all .3s cubic-bezier(.34,1.56,.64,1);box-shadow:inset 0 1px 3px rgba(0,0,0,.1)}
                .iz-toggle.active{background:var(--iz-grad)!important}
                .iz-toggle .iz-knob{position:absolute;top:3px;left:3px;width:22px;height:22px;background:#fff;border-radius:50%;transition:all .3s cubic-bezier(.34,1.56,.64,1);box-shadow:0 2px 6px rgba(0,0,0,.18)}
                .iz-toggle.active .iz-knob{left:21px}
                .iz-master-hotkey{grid-column:1 / -1;grid-row:3;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px dashed var(--iz-bd-1)}
                .iz-master-hotkey .iz-mh-label{font-size:12px;color:var(--iz-tx)}
                .iz-master-hotkey .iz-mh-note{font-size:11px;color:var(--iz-tx-muted)}
                .iz-exclusion-box{background-color:var(--iz-bg-4);border-radius:var(--iz-r-md);padding:10px 12px;border:1px solid var(--iz-bd-1)}
                .iz-exclusion-box .iz-status-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
                .iz-exclusion-box .iz-status-text{font-size:13px;font-weight:500;display:flex;align-items:center;gap:8px;color:var(--iz-tx-2)}
                .iz-exclusion-box .iz-dot{display:inline-block;width:8px;height:8px;border-radius:50%;flex-shrink:0}
                .iz-exclusion-box .iz-dot.on{background:var(--iz-ok)!important}
                .iz-exclusion-box .iz-dot.off{background:var(--iz-warn)}
                .iz-exclusion-note{margin-top:5px;font-size:12px;color:var(--iz-tx-muted)}
                .iz-btn-sm{padding:6px 16px;border:none;border-radius:var(--iz-r-sm);font-size:13px;font-weight:600;cursor:pointer;transition:all .2s;flex-shrink:0;height:34px}
                .iz-btn-sm.primary{background:var(--iz-accent-solid);color:#fff}
                .iz-btn-sm.primary:hover{filter:brightness(1.1);transform:translateY(-1px);box-shadow:0 4px 12px rgba(79,70,229,.3)}
                .iz-btn-sm.warning{background:var(--iz-warn-bg);color:var(--iz-warn-tx);border:0.5px solid var(--iz-warn-bd)}
                .iz-btn-sm.warning:hover{filter:brightness(.97);transform:translateY(-1px);box-shadow:0 4px 12px rgba(245,158,11,.22)}
                .iz-btn-sm:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px}
                .iz-collapse-header{display:flex;align-items:flex-start;justify-content:space-between;padding:8px 6px 5px 6px;cursor:pointer;user-select:none;border-top:1px solid var(--iz-bd-1);margin-top:4px;transition:background .2s;gap:16px;border-radius:var(--iz-r-sm)}
                .iz-collapse-header:hover{background:var(--iz-bg-4)}
                .iz-collapse-header:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px}
                .iz-collapse-header .iz-left{display:flex;align-items:center;gap:8px;font-size:15px;font-weight:600;color:var(--iz-tx-1);min-width:0;white-space:nowrap;flex-wrap:nowrap}.iz-collapse-description{font-size:12px;color:var(--iz-tx-muted);line-height:1.45;margin:2px 0 0 20px;white-space:nowrap}
                .iz-collapse-header .iz-arrow{transition:transform .3s ease;font-size:12px;color:var(--iz-tx-faint);flex:0 0 auto}
                .iz-collapse-header .iz-arrow.open{transform:rotate(90deg)}
                .iz-count{font-size:11px;font-weight:500;color:var(--iz-tx-muted);background-color:var(--iz-bg-5);padding:1px 9px;border-radius:20px;white-space:nowrap;flex:0 0 auto}
                .iz-badge-params{font-size:11px;font-weight:500;color:var(--iz-tx-muted);background-color:var(--iz-bg-5);padding:2px 9px;border-radius:20px;white-space:nowrap}.iz-header-name{white-space:nowrap;flex:0 0 auto}
                .iz-collapse-body{overflow:hidden;max-height:0;opacity:0;transition:max-height .35s cubic-bezier(.16,1,.3,1),opacity .35s cubic-bezier(.16,1,.3,1),padding-top .35s cubic-bezier(.16,1,.3,1)}
                .iz-collapse-body.open{max-height:1200px;opacity:1;padding-top:9px}
                .iz-param-grid{display:grid;grid-template-columns:1fr 1fr;gap:9px 12px}.iz-param-sections{display:grid;grid-template-columns:1fr 1fr;gap:12px;align-items:start}.iz-param-sections>.iz-section{min-width:0}
                .iz-param-item{display:flex;flex-direction:column;gap:4px}
                .iz-param-item label{font-size:12px;font-weight:500;color:var(--iz-tx-muted);letter-spacing:.2px;display:flex;align-items:center;gap:5px;white-space:nowrap}
                .iz-tip-icon{display:inline-flex;align-items:center;justify-content:center;width:14px;height:14px;flex-shrink:0;border-radius:50%;background-color:var(--iz-bd-2);color:var(--iz-tx-muted);font-size:10px;font-weight:700;line-height:1;cursor:help;position:relative;transition:all .2s}
                .iz-tip-icon:hover,.iz-tip-icon:focus-visible{background-color:var(--iz-accent);color:#fff}
                /* 参数说明气泡：挂在 body 上（面板外），所以颜色自包含、不走 --iz-* 变量 */
                #izTipBubble{position:fixed;width:256px;background:rgba(255,255,255,.97);color:#1e293b;
                  font-size:12px;font-weight:500;line-height:1.68;padding:11px 14px;border-radius:12px;
                  border:1px solid rgba(37,99,235,.3);
                  box-shadow:0 14px 34px -12px rgba(15,23,42,.32),0 2px 6px rgba(15,23,42,.07);
                  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
                  opacity:0;pointer-events:none;transition:opacity .16s ease;z-index:100005;white-space:normal;text-align:left}
                @media (prefers-color-scheme: dark){
                  #izTipBubble{background:rgba(26,32,48,.97);color:#e8edf5;border-color:rgba(107,163,255,.36);
                    box-shadow:0 14px 34px -12px rgba(0,0,0,.78),0 2px 6px rgba(0,0,0,.42)}
                }
                .iz-param-item .iz-slider-scale{font-size:10px}
                /* ===== 数值参数：滑块 + 数字框（滑块探索区间，数字框精确输入）===== */
                .iz-slider-row{display:flex;align-items:center;gap:10px}
                .iz-slider{-webkit-appearance:none;appearance:none;flex:1;min-width:0;height:4px;border-radius:999px;outline:none;cursor:pointer;
                  background:linear-gradient(90deg,var(--iz-accent) 0%,var(--iz-accent) var(--fill,50%),var(--iz-bd-2) var(--fill,50%),var(--iz-bd-2) 100%)}
                .iz-slider::-webkit-slider-thumb{-webkit-appearance:none;width:15px;height:15px;border-radius:50%;background:#fff;
                  border:2.5px solid var(--iz-accent);box-shadow:0 1px 4px rgba(15,23,42,.22);transition:transform .14s ease}
                .iz-slider:hover::-webkit-slider-thumb{transform:scale(1.14)}
                .iz-slider::-moz-range-thumb{width:15px;height:15px;border-radius:50%;background:#fff;border:2.5px solid var(--iz-accent);border:none}
                .iz-slider:disabled{opacity:.5;cursor:not-allowed}
                .iz-slider-row.disabled-group{opacity:.45}
                .iz-slider-row .iz-param-num{width:72px;flex-shrink:0;text-align:right;font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;
                  padding:5px 8px;border:1.5px solid var(--iz-bd-2);border-radius:var(--iz-r-sm);background:var(--iz-bg-3);color:var(--iz-tx-1);outline:none;
                  -moz-appearance:textfield}
                .iz-slider-row .iz-param-num::-webkit-inner-spin-button,.iz-slider-row .iz-param-num::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
                .iz-slider-row .iz-param-num:focus{border-color:var(--iz-accent);box-shadow:0 0 0 3px var(--iz-accent-soft)}
                .iz-slider-row .iz-param-num.pop{animation:izNumPop .34s ease}
                @keyframes izNumPop{0%{transform:scale(1)}40%{transform:scale(1.14)}100%{transform:scale(1)}}
                .iz-slider-scale{display:flex;justify-content:space-between;font-size:10.5px;font-weight:500;color:var(--iz-tx-faint);margin-top:3px;min-height:14px}
                /* ===== 分段控件（替代下拉框：选项一眼看全、一次点中）===== */
                .iz-seg{display:inline-flex;background:var(--iz-bg-5);border-radius:9px;padding:3px;gap:2px}
                .iz-seg button{font:inherit;font-size:12px;font-weight:600;padding:6px 13px;border-radius:7px;border:none;background:none;
                  color:var(--iz-tx-muted);cursor:pointer;white-space:nowrap;
                  transition:color .18s,background .22s cubic-bezier(.16,1,.3,1),box-shadow .22s}
                .iz-seg button:hover{color:var(--iz-tx-2)}
                .iz-seg button.on{background:var(--iz-bg-3)!important;color:var(--iz-accent)!important;box-shadow:0 1px 3px rgba(15,23,42,.1)}
                /* ===== 高级折叠（精确宽高等次要设置）=====
                   原来用灰色小字，与背景几乎融为一体，用户根本注意不到这里还有内容。
                   改成品牌蓝 + 加粗 + hover 底色，明确「这里可以展开」。 */
                .iz-adv{margin:4px 14px 12px;padding-top:10px;border-top:1px solid var(--iz-accent-line)}
                .iz-adv>summary{font-size:12.5px;font-weight:650;color:var(--iz-accent-deep);cursor:pointer;user-select:none;list-style:none;
                  display:inline-flex;align-items:center;gap:6px;padding:4px 9px;border-radius:7px;transition:.16s}
                .iz-adv>summary:hover{color:var(--iz-accent);background:var(--iz-blue-tint-2)!important}
                .iz-adv>summary::-webkit-details-marker{display:none}
                .iz-adv>summary::before{content:'▸';font-size:10px;transition:transform .2s cubic-bezier(.16,1,.3,1)}
                .iz-adv[open]>summary::before{transform:rotate(90deg)}
                /* ===== 「已改」标记：与默认值不同的参数左侧出现品牌色竖线 ===== */
                .iz-param-item{position:relative}
                .iz-param-item.mod::before{content:'';position:absolute;left:-9px;top:4px;bottom:4px;width:2.5px;border-radius:0 3px 3px 0;
                  background:var(--iz-accent);animation:izModIn .2s ease}
                @keyframes izModIn{from{transform:scaleY(0);opacity:0}to{transform:scaleY(1);opacity:1}}
                /* ===== 三列图示卡（出现方式）===== */
                .izn-place-grid--3{grid-template-columns:repeat(3,1fr)}
                @media (max-width:900px){.izn-place-grid--3{grid-template-columns:1fr}}
                /* ===== 动画演示卡 =====
                   把「两个模式到底差在哪」用循环动画直接演出来，而不是靠文字描述。
                   每张卡里有一个静态缩略图（d-thumb）和一个循环进出的预览框（d-preview），
                   不同模式用不同 keyframes 表现差异：位置不同 / 尺寸策略不同 / 进场方式不同。 */
                .izn-demo{position:relative;height:66px;border-radius:9px;overflow:hidden;margin-bottom:7px;
                  background:linear-gradient(160deg,var(--iz-bg-5),var(--iz-bg-4));border:1px solid var(--iz-bd-1)}
                .izn-demo .d-thumb{position:absolute;left:9px;top:11px;width:26px;height:20px;border-radius:4px;
                  background:linear-gradient(135deg,#c7d7ea,#e3ecf6);border:1px solid rgba(148,163,184,.55);z-index:1}
                .izn-demo .d-preview{position:absolute;border-radius:6px;opacity:0;
                  background:linear-gradient(135deg,#8fb3e0,#c6d8ee 50%,#9dbfe6);
                  box-shadow:0 6px 16px -6px rgba(15,23,42,.45),inset 0 0 0 1px rgba(255,255,255,.5)}
                .izn-demo .d-tag{position:absolute;right:6px;bottom:5px;z-index:2;font-size:9px;font-weight:800;letter-spacing:.04em;
                  color:var(--iz-accent-deep);background:var(--iz-bg-3);border:1px solid var(--iz-accent-line);border-radius:5px;padding:1px 5px}
                /* 屏幕居中：预览框从舞台正中浮出 */
                .izn-demo[data-demo="center"] .d-preview{left:50%;top:50%;width:58px;height:40px;margin:-20px 0 0 -29px;
                  animation:demoCenter 3.8s cubic-bezier(.16,1,.3,1) infinite}
                @keyframes demoCenter{
                  0%,10%{opacity:0;transform:scale(.84)}
                  24%,66%{opacity:1;transform:scale(1)}
                  80%,100%{opacity:0;transform:scale(.94)}
                }
                /* 原图周围：预览框贴着缩略图右侧出现（不遮挡它） */
                .izn-demo[data-demo="around"] .d-preview{left:44px;top:9px;width:46px;height:32px;
                  animation:demoAround 3.8s cubic-bezier(.16,1,.3,1) infinite}
                @keyframes demoAround{
                  0%,10%{opacity:0;transform:translateY(7px) scale(.92)}
                  24%,66%{opacity:1;transform:translateY(0) scale(1)}
                  80%,100%{opacity:0;transform:translateY(5px) scale(.95)}
                }
                /* 放大模式：刻意不做动画，改为静态对比（三个方块宽度「渐变 vs 等宽」），直接表达「尺寸随图变」vs「永远一样」。 */
                .izn-mode-vis{display:flex;align-items:center;gap:5px;height:60px;padding:0 5px;margin-bottom:8px;
                  border-radius:9px;background:linear-gradient(160deg,var(--iz-bg-5),var(--iz-bg-4));border:1px solid var(--iz-bd-1)}
                .izn-mode-vis .mv-frame{height:68%;flex:var(--g,1) 1 0;min-width:0;border-radius:4px;
                  background:linear-gradient(135deg,#9dbfe6,#c6d8ee);box-shadow:0 2px 6px -3px rgba(15,23,42,.35)}
                .izn-mode .izn-mode-tagline{display:inline-block;font-size:10.5px;font-weight:700;letter-spacing:.02em;
                  color:var(--iz-accent-deep);background:var(--iz-blue-tint-2);border-radius:5px;padding:1px 7px;margin-top:5px}
                /* 从原图弹出：预览框从缩略图位置（缩小态）滑行放大到预览位置，对应脚本 dock 动效（FLIP：从原图 rect 滑到预览 rect）。 */
                .izn-demo[data-demo="fx-dock"] .d-preview{left:44px;top:8px;width:48px;height:34px;
                  animation:demoDock 3.8s cubic-bezier(.16,1,.3,1) infinite}
                @keyframes demoDock{
                  0%,8%{opacity:0;transform:translate(-46px,-4px) scale(.54)}
                  26%,66%{opacity:1;transform:none}
                  80%,100%{opacity:0;transform:translate(-40px,-3px) scale(.6)}
                }
                /* 从原图绽开：预览框落在缩略图位置，用圆形从缩略图中心向外绽开，对应脚本 spotlight 动效（clip-path circle 扩散 + 白光爆闪）。 */
                .izn-demo[data-demo="fx-spotlight"] .d-preview{left:16px;top:10px;width:52px;height:38px;
                  animation:demoSpot 3.8s cubic-bezier(.2,.7,.3,1) infinite}
                @keyframes demoSpot{
                  0%,8%{opacity:0;clip-path:circle(2px at 6px 11px);transform:scale(.94)}
                  28%,66%{opacity:1;clip-path:circle(62px at 6px 11px);transform:none}
                  82%,100%{opacity:0;clip-path:circle(50px at 6px 11px)}
                }
                /* 直接淡入 */
                .izn-demo[data-demo="fx-fade"] .d-preview{left:50%;top:50%;width:50px;height:34px;margin:-17px 0 0 -25px;
                  animation:demoFade 3.8s ease infinite}
                @keyframes demoFade{
                  0%,12%{opacity:0}
                  24%,68%{opacity:1}
                  82%,100%{opacity:0}
                }
                /* ===== 放大模式：两张醒目大卡（这个选项很重要，不能再用一行下拉糊过去）===== */
                .izn-mode-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
                .izn-mode{position:relative;border:2px solid var(--iz-bd-2);border-radius:var(--iz-r-md);background:var(--iz-bg-3);
                  padding:11px;cursor:pointer;font-family:inherit;text-align:left;transition:.2s cubic-bezier(.16,1,.3,1)}
                .izn-mode:hover{border-color:var(--iz-accent-line);transform:translateY(-1.5px);box-shadow:0 8px 20px -12px rgba(37,99,235,.4)}
                .izn-mode.on{border-color:var(--iz-accent)!important;background:var(--iz-blue-tint)!important;box-shadow:0 6px 18px -10px var(--iz-accent-line)}
                .izn-mode .izn-mode-badge{position:absolute;top:-8px;right:10px;z-index:3;font-size:9.5px;font-weight:800;letter-spacing:.04em;
                  color:#fff;background:var(--iz-accent);border-radius:999px;padding:2px 8px}
                .izn-mode .izn-mode-vis{margin-bottom:8px}
                .izn-mode .pn{display:block;font-size:13px;font-weight:700;color:var(--iz-tx-2)}
                .izn-mode.on .pn{color:var(--iz-accent-deep)!important}
                .izn-mode .pd{display:block;font-size:11px;color:var(--iz-tx-muted);line-height:1.5;margin-top:2px}
                /* ===== 预览尺寸：用方块大小直接表达「大图能有多大」===== */
                .izn-size-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
                .izn-fixed-note{box-sizing:border-box;margin-top:10px;padding:8px 10px;border-radius:9px;background:var(--iz-blue-tint);font-size:12px;line-height:1.65;color:var(--iz-tx-2)}
                .izn-size{border:1.5px solid var(--iz-bd-2);border-radius:var(--iz-r-sm);background:var(--iz-bg-3);padding:8px 6px 6px;
                  cursor:pointer;font-family:inherit;transition:.18s cubic-bezier(.16,1,.3,1)}
                .izn-size:hover{border-color:var(--iz-accent-line);transform:translateY(-1.5px)}
                .izn-size.on{border-color:var(--iz-accent)!important;background:var(--iz-blue-tint)!important;box-shadow:0 4px 12px -7px var(--iz-accent-line)}
                .izn-size .sz-view{position:relative;display:block;height:46px;border-radius:6px;background:var(--iz-bg-5);
                  border:1px dashed var(--iz-bd-2);margin-bottom:5px;overflow:hidden}
                .izn-size .sz-box{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:var(--s);height:var(--sh);
                  border-radius:4px;background:linear-gradient(135deg,#9dbfe6,#c6d8ee);box-shadow:0 2px 6px -3px rgba(15,23,42,.35);transition:.2s}
                .izn-size.on .sz-box{background:linear-gradient(135deg,#6f9fda,#a8c8ec)!important}
                .izn-size .sz-name{display:block;text-align:center;font-size:11.5px;font-weight:650;color:var(--iz-tx-2)}
                .izn-size.on .sz-name{color:var(--iz-accent-deep)!important}
                @media (max-width:900px){
                  .izn-mode-grid{grid-template-columns:1fr}
                  .izn-size-grid{grid-template-columns:repeat(2,1fr)}
                }
                /* 尊重系统「减少动态效果」：演示动画停止在中间帧，仍能看出静态差异 */
                @media (prefers-reduced-motion: reduce){
                  .izn-demo .d-preview{animation:none!important;opacity:1;transform:none}
                }
                /* ===== 视图切换：淡入 + 上移 8px，给出方向感与连续性 ===== */
                .izn-view.on{display:block;animation:izViewIn .3s cubic-bezier(.16,1,.3,1)}
                @keyframes izViewIn{from{opacity:.6;transform:translateY(8px)}to{opacity:1;transform:none}}
                /* ===== 尊重系统「减少动态效果」偏好 ===== */
                @media (prefers-reduced-motion: reduce){
                  .izn-view.on,.iz-param-item.mod::before,.iz-param-num.pop,.iz-collapse-body{animation:none!important}
                  .iz-slider::-webkit-slider-thumb,.iz-seg button,.iz-toggle,.iz-toggle .iz-knob{transition:none!important}
                }
                .iz-panel-footer{padding:14px 28px 20px 28px;border-top:1px solid var(--iz-bd-1);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;background-color:var(--iz-bg-2)}
                .iz-btn-ghost{background:none;border:none;padding:8px 14px;font-size:13px;font-weight:500;color:var(--iz-tx-muted);cursor:pointer;border-radius:var(--iz-r-sm);transition:all .2s}
                .iz-btn-ghost:hover{background:var(--iz-bg-5);color:var(--iz-tx-1)}
                .iz-btn-ghost:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px}
                .iz-btn-ghost:active{transform:scale(.96)}
                .iz-btn-danger-ghost{background:none;border:none;padding:8px 14px;font-size:13px;font-weight:500;color:var(--iz-tx-muted);cursor:pointer;border-radius:var(--iz-r-sm);transition:all .2s}
                .iz-btn-danger-ghost:hover{background:var(--iz-danger-soft);color:var(--iz-danger)}
                .iz-btn-danger-ghost:focus-visible{outline:2px solid var(--iz-danger);outline-offset:2px}
                .iz-btn-danger-ghost:active{transform:scale(.96)}
                .iz-btn-primary-solid{padding:10px 28px;background:var(--iz-grad);border:none;border-radius:var(--iz-r-md);font-size:14px;font-weight:600;color:#fff;cursor:pointer;transition:all .25s;box-shadow:0 4px 16px rgba(79,70,229,.3)}
                .iz-btn-primary-solid:hover{transform:translateY(-2px);box-shadow:0 8px 28px rgba(79,70,229,.4)}
                .iz-btn-primary-solid:active{transform:scale(.96)}
                .iz-btn-primary-solid:focus-visible{outline:2px solid var(--iz-accent);outline-offset:3px}
                .iz-rule-input{width:100%;box-sizing:border-box;height:36px;padding:0 10px;border:1.5px solid var(--iz-bd-2);border-radius:var(--iz-r-sm);outline:none;font-size:13px;background-color:var(--iz-bg-3);color:var(--iz-tx-1);transition:all .2s;font-family:inherit}
                .iz-rule-input:focus{border-color:var(--iz-accent);box-shadow:0 0 0 3px var(--iz-accent-soft)}
                #izIntroOverlay{position:fixed;inset:0;z-index:100010;display:none;align-items:center;justify-content:center;padding:24px;background:var(--iz-overlay);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);pointer-events:auto}
                #izIntroPanel{pointer-events:auto}
                #izUpdateNotice{position:fixed;top:22px;right:22px;width:min(360px,calc(100vw - 44px));z-index:100011;display:none;background:var(--iz-bg-1);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-lg);box-shadow:var(--iz-shadow),0 0 0 1px var(--iz-inset-ring) inset;overflow:hidden;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;box-sizing:border-box;pointer-events:auto;color:var(--iz-tx-1)}
                #izUpdateNotice.anim-in{animation:izUpdateSlide .35s cubic-bezier(.16,1,.3,1)}
                #izUpdateNotice.anim-out{animation:izUpdateFadeOut .25s ease forwards}
                #izUpdateNotice .iz-update-head{display:flex;align-items:center;justify-content:space-between;padding:16px 18px 10px 18px}
                #izUpdateNotice .iz-update-title{display:flex;align-items:center;gap:9px;font-size:15px;font-weight:600;color:var(--iz-tx-1)}
                #izUpdateNotice .iz-update-icon{width:30px;height:30px;border-radius:var(--iz-r-sm);background:var(--iz-grad);display:flex;align-items:center;justify-content:center;color:#fff;font-size:15px;box-shadow:0 4px 12px rgba(79,70,229,.22)}
                #izUpdateNotice .iz-update-version{font-size:11px;font-weight:600;color:var(--iz-accent);background:var(--iz-accent-soft);padding:4px 8px;border-radius:999px}
                #izUpdateNotice .iz-update-close{width:28px;height:28px;border:none;background:var(--iz-bg-5);border-radius:50%;cursor:pointer;font-size:15px;color:var(--iz-tx-muted);display:flex;align-items:center;justify-content:center;line-height:1}
                #izUpdateNotice .iz-update-close:hover{background:var(--iz-danger-soft);color:var(--iz-danger)}
                #izUpdateNotice .iz-update-body{padding:0 18px 14px 18px;font-size:12.5px;line-height:1.75;color:var(--iz-tx-muted)}
                #izUpdateNotice .iz-update-item{padding:8px 10px;background:var(--iz-bg-4);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-sm);margin-top:7px}
                #izUpdateNotice .iz-update-item:first-child{margin-top:0}
                #izUpdateNotice .iz-update-footer{display:flex;align-items:center;justify-content:flex-end;padding:12px 18px 14px;border-top:1px solid var(--iz-bd-1);background-color:var(--iz-bg-2)}
                #izUpdateNotice .iz-update-ok{min-width:104px;padding:9px 22px;font-size:13.5px}
                @keyframes izUpdateSlide{from{opacity:0;transform:translateY(-12px) scale(.98)}to{opacity:1;transform:translateY(0) scale(1)}}
                @keyframes izUpdateFadeOut{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(-8px)}}
                #izIntroOverlay.anim-in{animation:izOverlayFade .35s ease}
                #izIntroOverlay.anim-out{animation:izOverlayFadeOut .3s ease forwards}
                #izIntroPanel{width:100%;max-width:560px;max-height:90vh;background:var(--iz-bg-1);border-radius:var(--iz-r-xl);box-shadow:var(--iz-shadow),0 0 0 1px var(--iz-inset-ring) inset;overflow:hidden;animation:izPanelSlide .40s cubic-bezier(.16,1,.3,1);display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;box-sizing:border-box;color:var(--iz-tx-1)}
                .iz-intro-scroll{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:0 28px 20px 28px}
                .iz-intro-lead{margin-top:18px;padding:14px 16px;background:var(--iz-lead-bg);border:1px solid var(--iz-lead-bd);border-radius:var(--iz-r-lg);font-size:13px;line-height:1.75;color:var(--iz-tx-muted)}
                .iz-intro-item{margin-top:12px;padding:14px 16px;background:var(--iz-bg-4);border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-md)}
                .iz-intro-item-title{font-size:14px;font-weight:600;color:var(--iz-tx-2);margin-bottom:5px;display:flex;align-items:center;gap:7px}
                .iz-intro-item-text{font-size:12.5px;line-height:1.75;color:var(--iz-tx-muted)}
                .iz-intro-footer{padding:14px 28px 20px 28px;border-top:1px solid var(--iz-bd-1);display:flex;justify-content:flex-end;align-items:center;flex-shrink:0;background-color:var(--iz-bg-2)}
                .iz-intro-more{margin-top:14px;text-align:center;font-size:12px;line-height:1.65;color:var(--iz-tx-muted)}
                .iz-intro-ok{min-width:118px}
                @media (max-width:600px){#izIntroPanel{border-radius:var(--iz-r-lg);max-height:95vh}.iz-intro-scroll{padding:0 18px 16px}.iz-intro-footer{padding:12px 18px 16px}.iz-intro-ok{width:100%}}
                @media (max-width:600px){#izUpdateNotice{top:12px;right:12px;width:calc(100vw - 24px);border-radius:var(--iz-r-lg)}}
                @media (max-width:600px){#izConfigPanel{border-radius:var(--iz-r-lg);max-height:95vh}.iz-panel-scroll{padding:0 18px 8px 18px}.iz-panel-header{padding:16px 18px 0 18px}.iz-panel-footer{padding:12px 18px 16px 18px;flex-wrap:wrap;gap:10px}.iz-row{flex-direction:column;align-items:stretch;gap:6px}.iz-param-grid{grid-template-columns:1fr}.iz-param-sections{grid-template-columns:1fr}.iz-top-grid{grid-template-columns:1fr}.iz-switch-grid{grid-template-columns:1fr}.iz-panel-title{font-size:17px}.iz-panel-icon{width:34px;height:34px;font-size:17px}}
                @media (max-width:600px){
                  /* 小屏顶部：品牌和状态留第一行，域名单独占第二行，避免被挤成竖排 */
                  .izn-top{flex-wrap:wrap;gap:7px 8px;padding:11px 16px 10px}
                  .izn-brand{flex:1 1 auto;min-width:0}
                  .izn-name{overflow:hidden;text-overflow:ellipsis}
                  .izn-saved{order:3;margin-left:auto;font-size:10.5px;gap:4px}
                  .iz-close-btn{order:4;width:32px;height:32px;font-size:16px}
                  .izn-scope{order:5;flex:1 1 100%;max-width:100%;padding:3px 9px;font-size:10.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
                  .izn-scope b{max-width:none;overflow:hidden;text-overflow:ellipsis}
                }
                @media (prefers-reduced-motion:reduce){
                  #izConfigPanel,#izIntroPanel,#izUpdateNotice,#izModalOverlay,#izIntroOverlay,.iz-toggle,.iz-toggle .iz-knob,.iz-collapse-body,.iz-collapse-header .iz-arrow,.iz-switch-card,.iz-btn-sm,.iz-btn-primary-solid{animation:none!important;transition:none!important}
                  .iz-panel-scroll{scroll-behavior:auto}
                }
                /*
                   兼容性修复：定制浏览器会给裸 <button> 注入高特异性默认背景，盖掉面板按钮底色。
                   对策：① 用 #izConfigPanel button 清空默认底色（特异性 1,0,1）；
                        ② 需要底色的规则加一层类前缀重新声明（1,x,0）。
                   */
                #izConfigPanel button{background-color:transparent;background-image:none}
                #izConfigPanel .izn-nav-item{background:none}
                #izConfigPanel .izn-nav-item:hover{background:var(--iz-blue-tint-2)}
                #izConfigPanel .izn-nav-item.on{background:var(--iz-accent)!important;border-color:var(--iz-accent)!important;color:#fff!important}
                #izConfigPanel .izn-nav-item.on .izn-tag{background:rgba(255,255,255,.26)!important;color:#fff!important}
                #izConfigPanel .izn-place{background:var(--iz-bg-3)}
                #izConfigPanel .izn-place.on{background:var(--iz-blue-tint)!important;border-color:var(--iz-accent)!important}
                #izConfigPanel .izn-mode{background:var(--iz-bg-3)}
                #izConfigPanel .izn-mode.on{background:var(--iz-blue-tint)!important;border-color:var(--iz-accent)!important}
                #izConfigPanel .izn-size{background:var(--iz-bg-3)}
                #izConfigPanel .izn-size.on{background:var(--iz-blue-tint)!important;border-color:var(--iz-accent)!important}
                #izConfigPanel .iz-seg button{background:none}
                #izConfigPanel .iz-seg button.on{background:var(--iz-bg-3)!important;color:var(--iz-accent)!important}
                #izConfigPanel .iz-close-btn{background:var(--iz-bg-5)}
                #izConfigPanel .iz-close-btn:hover{background:var(--iz-danger-soft)}
                #izConfigPanel .iz-key-cap{background:var(--iz-bg-2)}
                #izConfigPanel .iz-key-cap:hover{background:var(--iz-hover-bg)}
                #izConfigPanel .iz-key-cap.recording{background:var(--iz-accent)}
                #izConfigPanel .iz-btn-sm.primary{background:var(--iz-accent-solid);color:#fff}
                #izConfigPanel .iz-btn-sm.warning{background:var(--iz-warn-bg);color:var(--iz-warn-tx)}
                #izConfigPanel .iz-btn-ghost{background:none}
                #izConfigPanel .iz-btn-ghost:hover{background:var(--iz-bg-5)}
                #izConfigPanel .iz-btn-danger-ghost{background:none}
                #izConfigPanel .iz-btn-danger-ghost:hover{background:var(--iz-danger-soft)}
                #izConfigPanel .iz-btn-primary-solid{background:var(--iz-grad);color:#fff}
                /*
                   防站点样式泄漏：面板挂在宿主页 body 里，站点给裸语义元素（b/summary…）写的
                   背景/边框/阴影会直接命中面板。对策：用 :is(#id…) 前缀把特异性提到 1,0,1 压过站点规则。
                   只覆盖面板「从不设底色」的元素（<kbd>、<p class="izn-hnew">、<summary> 等除外）。
                   */
                :is(#izModalOverlay,#izHelpModal,#izIntroPanel,#izUpdateNotice) :is(
                  b,strong,em,i,u,s,small,mark,code,time,cite,q,abbr,sub,sup,hr,
                  h1,h2,h3,h4,h5,h6,ul,ol,li,dl,dt,dd,blockquote,pre,figure,figcaption){
                  background-color:transparent!important;background-image:none!important;
                  box-shadow:none!important;text-shadow:none!important;
                  border-top:0!important;border-right:0!important;border-bottom:0!important;border-left:0!important
                }
                /* ② 自身有底色（或需 hover 底色）的元素：只补 transparent + !important，压过站点的 …!important。
                      特异性保持较低（0,1,x），让 .iz-adv>summary:hover（0,2,1）赢 → hover 反馈存活。 */
                .izn-vsub,.izn-content summary,.iz-adv>summary{background-color:transparent!important;background-image:none!important}
                /* ③ 短类名撞车防御：面板用了 .pn/.pd/.q/.a/.v/.d/.flex/.note/.ver 这类「无命名空间短类名」，
                      站点若有同名 class 规则就会给面板元素刷底色。
                      对策：复用原规则同款选择器 + !important（(0,2,0)!important 压过站点 .pn 与 .pn{…!important}）；
                      刻意不扩大选择器，否则会误伤同族里有背景的规则。
                      维护：面板新增「无前缀短类名且不给背景」的元素，须追加到下一行的选择器列表。 */
                .izn-place .pn,.izn-place .pd,.izn-mode .pn,.izn-mode .pd,
                .izn-diag .q,.izn-diag .a,.izn-row .t,.izn-row .d,
                .izn-hverline .v,.izn-hverline .d,
                .izn-status .flex,.izn-lock .flex,.izn-status .note,.izn-hfoot .ver,
                .izn-size .sz-name,.izn-sect-h .izn-hint,.izn-view.on,.iz-arrow.open
                {background-color:transparent!important;background-image:none!important}

                /* ── 蓝莓弥散皮肤（V3）────────────────────────────────────────
                   四角四团雾做底、内容全部落在卡上；左栏 158px 数字圆泡导航。
                   颜色集中在这组 --v3-* 上，换色只改这里。 */
                #izConfigPanel{
                  --v3-bg:#F1F6FE;--v3-g1:#B5CBF7;--v3-g2:#CFDDFB;--v3-g3:#B0C4EE;--v3-g4:#E2EBFE;
                  --v3-veil:linear-gradient(120deg,rgba(255,255,255,.26),rgba(255,255,255,.08));
                  --v3-card:rgba(255,255,255,.82);--v3-card-bd:rgba(255,255,255,.90);
                  --v3-nav:rgba(255,255,255,.30);--v3-nav-bd:rgba(255,255,255,.55);
                  --v3-pill:rgba(255,255,255,.72);--v3-pill-on:rgba(255,255,255,.94);
                  --v3-line:rgba(54,76,124,.16);--v3-foot:rgba(255,255,255,.52);
                  --v3-surface:rgba(255,255,255,.92);--v3-surface-2:rgba(255,255,255,.62);
                  --v3-track:rgba(54,76,124,.18);
                  --v3-top:linear-gradient(180deg,rgba(255,255,255,.46),rgba(255,255,255,.10));
                  border-radius:32px;
                  background:
                    radial-gradient(880px 620px at -6% -12%,var(--v3-g1) 0%,rgba(255,255,255,0) 58%),
                    radial-gradient(760px 540px at 106% -4%,var(--v3-g2) 0%,rgba(255,255,255,0) 56%),
                    radial-gradient(940px 700px at 108% 112%,var(--v3-g3) 0%,rgba(255,255,255,0) 60%),
                    radial-gradient(760px 560px at -8% 110%,var(--v3-g4) 0%,rgba(255,255,255,0) 60%),
                    radial-gradient(560px 420px at 46% 52%,var(--v3-g2) 0%,rgba(255,255,255,0) 72%),
                    var(--v3-veil),var(--v3-bg);
                  box-shadow:0 44px 100px -40px rgba(40,60,110,.45),0 0 0 1px rgba(255,255,255,.55) inset;
                }
                #izConfigPanel .izn-top{padding:14px 20px;background:var(--v3-top);border-bottom:1px solid var(--v3-nav-bd)}
                #izConfigPanel .izn-mark{width:34px;height:34px;border-radius:12px;background:rgba(255,255,255,.72);color:var(--iz-accent-solid);
                  box-shadow:0 2px 8px rgba(70,95,150,.12);font-size:0}
                #izConfigPanel .izn-mark svg{width:27px;height:27px;display:block}
                #izConfigPanel .izn-scope{background:var(--v3-surface-2);border-color:transparent;color:var(--iz-tx-muted)}
                #izConfigPanel .izn-scope b{color:var(--iz-tx-1)}
                #izConfigPanel .iz-close-btn{background:var(--v3-surface-2);border-color:transparent;border-radius:10px;width:30px;height:30px;color:var(--iz-tx-muted)}
                #izConfigPanel .iz-close-btn:hover{background:var(--v3-surface);color:var(--iz-tx-1)}
                /* 左栏：数字圆泡 */
                #izConfigPanel .izn-nav{width:158px;padding:14px 10px;gap:3px;background:var(--v3-nav);
                  border-right:1px solid var(--v3-nav-bd);counter-reset:v3nav}
                #izConfigPanel .izn-nav-group{padding:12px 9px 5px;font-size:8px;letter-spacing:.16em;font-weight:800;
                  color:var(--iz-tx-muted);opacity:.55;text-transform:uppercase}
                #izConfigPanel .izn-nav-item{display:flex;align-items:center;gap:8px;padding:6px 9px;min-height:0;
                  border:0;border-radius:999px;background:none;color:var(--iz-tx-muted);font-size:11.5px;font-weight:700;
                  transition:background .2s,color .2s,box-shadow .2s}
                #izConfigPanel .izn-nav-item>span:first-child{display:none}
                #izConfigPanel .izn-nav-item::before{counter-increment:v3nav;content:counter(v3nav,decimal-leading-zero);
                  width:24px;height:24px;border-radius:50%;background:var(--v3-pill);display:flex;align-items:center;justify-content:center;
                  font-size:9.5px;font-weight:700;letter-spacing:.02em;color:var(--iz-tx-muted);flex:0 0 auto}
                #izConfigPanel .izn-nav-item:hover{background:rgba(255,255,255,.52);color:var(--iz-tx-1)}
                #izConfigPanel .izn-nav-item:focus-visible{outline:2px solid var(--iz-accent);outline-offset:2px}
                #izConfigPanel .izn-nav-item.on{background:var(--v3-pill-on)!important;color:var(--iz-tx-1)!important;
                  border-color:transparent!important;box-shadow:0 8px 18px -12px rgba(62,88,150,.55)}
                #izConfigPanel .izn-nav-item.on::before{background:var(--iz-accent-solid);color:#fff}
                #izConfigPanel .izn-nav-item .izn-tag{margin-left:auto;background:var(--v3-pill);color:var(--iz-tx-muted);
                  border-radius:999px;font-size:9px;font-weight:800;padding:1px 7px}
                #izConfigPanel .izn-nav-item.on .izn-tag{background:rgba(255,255,255,.72)!important;color:var(--iz-accent-solid)!important}
                /* 正文 */
                #izConfigPanel .izn-content{padding:18px 20px 24px}
                #izConfigPanel .izn-vhead{margin:0 0 14px;position:relative;padding-right:252px;min-height:100px}
                #izConfigPanel .izn-vtitle{font-size:24px;font-weight:800;color:var(--iz-tx-1);letter-spacing:.01em;margin:0 0 6px}
                #izConfigPanel .izn-vsub{font-size:12px;line-height:1.75;color:var(--iz-tx-muted);max-width:56ch}
                #izConfigPanel .izn-sect{background:var(--v3-card);border:1px solid var(--v3-card-bd);border-radius:22px;
                  padding:14px 16px 8px;margin-bottom:12px;
                  box-shadow:0 18px 40px -32px rgba(62,88,150,.50),0 1px 0 #fff inset}
                #izConfigPanel .izn-sect-h{border-bottom:0;padding:0 0 10px;margin:0;gap:8px}
                #izConfigPanel .izn-sect-h b{color:var(--iz-tx-1);font-size:13px;font-weight:800}
                #izConfigPanel .izn-sect-h b::before{display:none}
                #izConfigPanel .izn-sect-h .izn-hint{font-size:10px;color:var(--iz-tx-muted);opacity:.8}
                /* 设置行：卡内虚线分隔 */
                #izConfigPanel .iz-switch-card{grid-template-columns:48px minmax(0,1fr);column-gap:10px;padding:11px 0;min-height:0;
                  background:none;border:0;border-bottom:1px dashed var(--v3-line);border-radius:0}
                #izConfigPanel .iz-switch-card:hover{background:none;transform:none}
                #izConfigPanel .iz-switch-card:last-child{border-bottom:0}
                #izConfigPanel .iz-switch-card .iz-toggle{transform:none;margin-top:2px}
                #izConfigPanel .iz-switch-title{font-size:13px;font-weight:700;color:var(--iz-tx-1)}
                #izConfigPanel .iz-switch-sub{font-size:11.5px;line-height:1.65;color:var(--iz-tx-muted)}
                #izConfigPanel .iz-grid-one{grid-template-columns:1fr}
                #izConfigPanel .iz-switch-grid:not(.iz-grid-one){gap:10px}
                #izConfigPanel .iz-switch-grid:not(.iz-grid-one) .iz-switch-card{background:rgba(255,255,255,.55);
                  border:1px solid var(--v3-card-bd);border-radius:14px;padding:10px 11px;min-height:72px}
                #izConfigPanel .iz-switch-grid:not(.iz-grid-one) .iz-switch-card:hover{background:rgba(255,255,255,.78);transform:translateY(-1px)}
                #izConfigPanel .iz-toggle:not(.active){background:rgba(54,76,124,.24);
                  box-shadow:inset 0 1px 3px rgba(40,60,110,.18),0 0 0 1px var(--v3-line)}
                #izConfigPanel .iz-toggle.active{background:var(--iz-accent-solid)}
                #izConfigPanel .iz-toggle .iz-knob{box-shadow:0 2px 5px rgba(40,60,110,.25)}
                #izConfigPanel .iz-btn-sm{border-radius:999px;background:var(--v3-surface);color:var(--iz-tx-1);
                  border:1px solid var(--v3-line);box-shadow:0 2px 8px rgba(70,95,150,.10)}
                #izConfigPanel .iz-btn-sm.warning{background:var(--v3-surface);color:var(--iz-warn-tx);border-color:var(--v3-card-bd)}
                #izConfigPanel .iz-key-cap{background:var(--v3-surface);color:var(--iz-tx-1);border-color:transparent;
                  box-shadow:0 2px 6px rgba(70,95,150,.12);border-radius:10px}
                #izConfigPanel .iz-exclusion-box{background:none;border:0;border-top:1px dashed var(--v3-line);border-radius:0;
                  padding:10px 0 2px!important;margin-top:2px}
                #izConfigPanel .iz-exclusion-box .iz-exclusion-note{font-size:10.5px;line-height:1.6;color:var(--iz-tx-muted)}
                /* 页头小角色 */
                #izConfigPanel .izn-buddy{position:absolute;right:0;top:-6px;display:flex;align-items:flex-start;gap:6px;pointer-events:none}
                #izConfigPanel .izn-buddy-face{width:96px;height:96px;color:var(--iz-accent-solid);opacity:.95;flex:0 0 auto}
                #izConfigPanel .izn-buddy-tip{position:relative;margin-top:22px;width:auto;max-width:190px;white-space:nowrap;background:var(--v3-card);border-radius:16px;
                  padding:6px 11px;font-size:10.5px;line-height:1.6;color:var(--iz-tx-muted);
                  box-shadow:0 10px 24px -18px rgba(62,88,150,.55)}
                #izConfigPanel .izn-buddy-tip::after{content:'';position:absolute;right:-4px;top:16px;width:9px;height:9px;border-radius:2px;
                  background:var(--v3-card);transform:rotate(45deg)}
                @keyframes v3bob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
                #izConfigPanel .izn-buddy-face{animation:v3bob 5.6s ease-in-out infinite}
                @keyframes v3blink{0%,90%,100%{transform:scaleY(1)}94%{transform:scaleY(.12)}}
                @media (prefers-reduced-motion: reduce){#izConfigPanel .izn-buddy-face{animation:none!important}}
                #izConfigPanel .izn-buddy .eye{transform-origin:center;animation:v3blink 5.2s infinite}
                /* 底栏 */
                #izConfigPanel .iz-panel-footer{padding:11px 20px;background:var(--v3-foot);border-top:1px solid var(--v3-nav-bd)}
                #izConfigPanel .iz-panel-footer button{height:32px;padding:0 10px;border-radius:999px;font-size:11px;font-weight:700;color:var(--iz-tx-muted)}
                #izConfigPanel .iz-panel-footer button:hover{background:rgba(255,255,255,.72);color:var(--iz-tx-1)}
                #izConfigPanel .iz-panel-footer #izSaveBtn{background:var(--iz-accent-solid)!important;color:#fff!important;height:36px;
                  padding:0 22px;border-radius:999px;font-weight:800;letter-spacing:.04em;
                  box-shadow:0 8px 18px -8px var(--iz-accent-solid)!important}

                /* ── 内页组件统一：把旧的 --iz-* 表面色就地映射成玻璃卡，避免白卡里套白卡 ── */
                #izConfigPanel{
                  --iz-bg-3:rgba(226,236,254,.45);--iz-bg-4:rgba(255,255,255,.45);--iz-bg-5:rgba(255,255,255,.62);
                  --iz-bd-1:var(--v3-line);--iz-bd-2:rgba(255,255,255,.92);
                  --iz-blue-tint:rgba(226,236,254,.55);--iz-blue-tint-2:rgba(238,244,255,.70);
                  --iz-hover-bg:rgba(255,255,255,.72);--iz-accent-line:rgba(79,123,255,.30);
                }
                #izConfigPanel .izn-mode{border-width:1px;border-color:var(--v3-card-bd);border-radius:18px;background:rgba(255,255,255,.55)}
                #izConfigPanel .izn-mode:hover{border-color:var(--iz-accent-line);box-shadow:0 10px 24px -18px rgba(62,88,150,.5)}
                #izConfigPanel .izn-mode.on{background:linear-gradient(180deg,rgba(255,255,255,.96),rgba(226,236,254,.85))!important;
                  border-color:var(--iz-accent)!important;box-shadow:0 12px 26px -20px rgba(62,88,150,.55),0 0 0 3px rgba(79,123,255,.12)!important}
                #izConfigPanel .izn-mode-vis{background:rgba(255,255,255,.62);border-color:var(--v3-card-bd)}
                #izConfigPanel .izn-size{border-width:1px;border-color:var(--v3-card-bd);border-radius:14px;background:rgba(255,255,255,.55)}
                #izConfigPanel .izn-size:hover{border-color:var(--iz-accent-line);box-shadow:0 8px 18px -16px rgba(62,88,150,.5)}
                #izConfigPanel .izn-size.on{background:linear-gradient(180deg,rgba(255,255,255,.96),rgba(226,236,254,.85))!important;
                  border-color:var(--iz-accent)!important;box-shadow:0 10px 20px -16px rgba(62,88,150,.55),0 0 0 3px rgba(79,123,255,.10)!important}
                #izConfigPanel .izn-size .sz-view{background:rgba(255,255,255,.55);border-color:var(--v3-line)}
                #izConfigPanel .izn-place{border-width:1px;border-color:var(--v3-card-bd);border-radius:16px;background:rgba(255,255,255,.55)}
                #izConfigPanel .izn-place.on{background:linear-gradient(180deg,rgba(255,255,255,.96),rgba(226,236,254,.85))!important;border-color:var(--iz-accent)!important;
                  box-shadow:0 10px 22px -18px rgba(62,88,150,.55),0 0 0 3px rgba(79,123,255,.10)!important}
                #izConfigPanel .izn-status{border-radius:14px;background:rgba(255,255,255,.50)}
                #izConfigPanel .izn-diag button{border-radius:14px;background:rgba(255,255,255,.50)}
                #izConfigPanel .iz-key-row{border-radius:14px;background:rgba(255,255,255,.50);border-color:var(--v3-card-bd)}
                #izConfigPanel .iz-key-cap{border:1px solid var(--v3-card-bd)}
                #izConfigPanel .iz-seg{background:rgba(226,236,254,.55);border:1px solid rgba(255,255,255,.85);border-radius:999px;padding:3px}
                #izConfigPanel .iz-seg button{border-radius:999px}
                #izConfigPanel .iz-seg button.on{background:#fff!important;color:var(--iz-accent-solid)!important;box-shadow:0 2px 8px -2px rgba(62,88,150,.35)}
                #izConfigPanel .iz-rule-input{border:1px solid var(--v3-line);background:rgba(255,255,255,.66);border-radius:12px;height:38px}
                #izConfigPanel .iz-rule-input:focus{background:#fff;border-color:var(--iz-accent);box-shadow:0 0 0 3px var(--iz-accent-soft)}
                #izConfigPanel .iz-slider{background:linear-gradient(90deg,var(--iz-accent) 0%,var(--iz-accent) var(--fill,50%),var(--v3-track) var(--fill,50%),var(--v3-track) 100%)}
                #izConfigPanel .iz-slider-row .iz-param-num{background:var(--v3-surface);border:1px solid var(--v3-line);border-radius:10px}
                #izConfigPanel .iz-tip-icon{background:rgba(255,255,255,.72);border:1px solid var(--v3-line);color:var(--iz-tx-muted)}
                #izConfigPanel .iz-collapse-header{border-top:0;border-radius:12px}
                #izConfigPanel .iz-collapse-header:hover{background:rgba(255,255,255,.42)}
                #izConfigPanel .iz-collapse-body.open{padding-top:8px}
                #izConfigPanel .iz-count{background:rgba(255,255,255,.62)}
                #izConfigPanel .izn-fixed-note{background:rgba(226,236,254,.55);border-radius:12px;color:var(--iz-tx-2)}
                #izConfigPanel .izn-sect .iz-section{background:none;border:0;border-radius:0;padding:0;margin:0}
                #izConfigPanel .izn-sect .iz-section-title{font-size:13px;font-weight:700;color:var(--iz-tx-1)}
                #izConfigPanel .iz-btn-primary-solid{background:var(--iz-accent-solid);border-radius:999px;
                  box-shadow:0 10px 22px -12px var(--iz-accent-solid)}
                #izConfigPanel .iz-btn-primary-solid:hover{box-shadow:0 14px 26px -12px var(--iz-accent-solid)}
                #izConfigPanel .izn-status .note b,#izConfigPanel .iz-urlrule-item{border-color:var(--v3-line)}
                @media (prefers-color-scheme: dark){
                  #izConfigPanel{--v3-bg:#161528;--v3-g1:#3B3577;--v3-g2:#2B2A58;--v3-g3:#1D3A57;--v3-g4:#332A4E;
                    --v3-veil:linear-gradient(120deg,rgba(255,255,255,.03),rgba(255,255,255,0));
                    --v3-card:rgba(255,255,255,.06);--v3-card-bd:rgba(255,255,255,.10);
                    --v3-nav:rgba(255,255,255,.035);--v3-nav-bd:rgba(255,255,255,.08);
                    --v3-pill:rgba(255,255,255,.09);--v3-pill-on:rgba(255,255,255,.14);
                    --v3-line:rgba(255,255,255,.10);--v3-foot:rgba(255,255,255,.04);
                    --v3-surface:rgba(255,255,255,.10);--v3-surface-2:rgba(255,255,255,.07);
                    --v3-track:rgba(255,255,255,.18);
                    --v3-top:linear-gradient(180deg,rgba(255,255,255,.07),rgba(255,255,255,0));
                    box-shadow:0 44px 100px -40px rgba(0,0,0,.75),0 0 0 1px rgba(255,255,255,.08) inset}
                  #izConfigPanel .izn-mark{background:rgba(255,255,255,.10)}
                  #izConfigPanel .izn-sect{box-shadow:0 18px 40px -32px #000,0 1px 0 rgba(255,255,255,.06) inset}
                  #izConfigPanel .iz-switch-grid:not(.iz-grid-one) .iz-switch-card{background:rgba(255,255,255,.05)}
                  #izConfigPanel .izn-nav-item:hover{background:rgba(255,255,255,.07)}
                  #izConfigPanel .izn-nav-item.on .izn-tag{background:rgba(255,255,255,.12)!important;color:var(--iz-tx-1)!important}
                  #izConfigPanel .iz-panel-footer button:hover{background:rgba(255,255,255,.08)}
                  #izConfigPanel .izn-buddy-tip{box-shadow:none}
                  #izConfigPanel{--iz-bg-3:rgba(255,255,255,.05);--iz-bg-4:rgba(255,255,255,.04);--iz-bg-5:rgba(255,255,255,.07);
                    --iz-bd-1:rgba(255,255,255,.12);--iz-bd-2:rgba(255,255,255,.14);
                    --iz-blue-tint:rgba(90,130,255,.14);--iz-blue-tint-2:rgba(90,130,255,.09);--iz-hover-bg:rgba(255,255,255,.08)}
                  #izConfigPanel .izn-mode,#izConfigPanel .izn-size,#izConfigPanel .izn-place,
                  #izConfigPanel .izn-status,#izConfigPanel .izn-diag button,#izConfigPanel .iz-key-row,
                  #izConfigPanel .izn-mode-vis,#izConfigPanel .izn-fixed-note{background:rgba(255,255,255,.05)}
                  #izConfigPanel .izn-size .sz-view{background:rgba(255,255,255,.06)}
                  #izConfigPanel .izn-mode.on,#izConfigPanel .izn-size.on,#izConfigPanel .izn-place.on{background:rgba(90,130,255,.16)!important}
                  #izConfigPanel .iz-seg{background:rgba(255,255,255,.05)}
                  #izConfigPanel .iz-seg button.on{background:rgba(255,255,255,.14)!important;color:var(--iz-tx-1)!important}
                  #izConfigPanel .iz-rule-input{background:rgba(255,255,255,.06)}
                  #izConfigPanel .iz-rule-input:focus{background:rgba(255,255,255,.10)}
                  #izConfigPanel .iz-count{background:rgba(255,255,255,.08)}
                  #izConfigPanel .iz-tip-icon{background:rgba(255,255,255,.10);border-color:rgba(255,255,255,.16)}
                  #izConfigPanel .iz-collapse-header:hover{background:rgba(255,255,255,.05)}
                  #izConfigPanel .iz-close-btn:hover{background:rgba(255,255,255,.12)}
                  #izConfigPanel .iz-btn-sm.warning{background:rgba(255,255,255,.08);border-color:rgba(255,255,255,.16);color:#FFC46B}
                }
                @media (max-width:760px){
                  #izConfigPanel{border-radius:24px}
                  #izConfigPanel .izn-nav{width:auto;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:4px 2px;
                    padding:8px 6px;overflow:visible;align-items:stretch;
                    border-right:0;border-bottom:1px solid var(--v3-nav-bd)}
                  #izConfigPanel .izn-nav-group{display:none}
                  #izConfigPanel .izn-nav-item{flex-direction:column;gap:3px;width:auto;white-space:normal;text-align:center;
                    padding:7px 2px;min-height:54px;font-size:9.5px;line-height:1.25}
                  #izConfigPanel .izn-nav-item::before{width:24px;height:24px;font-size:9px}
                  #izConfigPanel .izn-nav-item .izn-tag{display:none}
                  #izConfigPanel .izn-vhead{padding-right:70px;min-height:0}
                  #izConfigPanel .izn-vtitle{font-size:22px}
                  #izConfigPanel .izn-buddy{display:flex;top:0}
                  #izConfigPanel .izn-buddy-face{width:58px;height:58px}
                  #izConfigPanel .izn-buddy-tip{display:none}
                  #izConfigPanel .izn-content{padding:14px}
                }
                @media (max-width:760px),(pointer:coarse){
                  #izConfigPanel .iz-panel-footer button{height:44px;min-height:44px}
                  #izConfigPanel .izn-nav-item{min-height:44px}
                  #izConfigPanel .iz-close-btn{width:44px;height:44px}
                  #izConfigPanel .iz-btn-sm{min-height:40px;height:auto;padding:8px 16px}
                  #izConfigPanel .iz-key-cap{min-height:40px}
                  #izConfigPanel .iz-toggle::after{content:'';position:absolute;inset:-8px;border-radius:999px}
                }

                /* ── 交互与动效 v2：方向、手感、节奏 ─────────────────────
                   原则：只动 transform/opacity；进入 ease-out、退出更快；
                   所有新增动效在 prefers-reduced-motion 下整体关闭。 */
                #izConfigPanel{position:relative;animation-duration:.32s}
                @keyframes izPanelOut{from{opacity:1;transform:none}to{opacity:0;transform:translateY(10px) scale(.985)}}
                #izModalOverlay.anim-out{animation:izOverlayFadeOut .2s ease forwards}
                #izModalOverlay.anim-out #izConfigPanel{animation:izPanelOut .2s cubic-bezier(.4,0,1,1) forwards}

                /* 导航：白色胶囊在项目之间滑动，而不是整块闪断 */
                #izConfigPanel .izn-nav{position:relative}
                #izConfigPanel .izn-glide{position:absolute;left:0;top:0;z-index:0;border-radius:999px;
                  background:var(--v3-pill-on);box-shadow:0 8px 18px -12px rgba(62,88,150,.55);
                  opacity:0;pointer-events:none;will-change:transform;
                  transition:transform .26s cubic-bezier(.16,1,.3,1),width .26s cubic-bezier(.16,1,.3,1),
                    height .26s cubic-bezier(.16,1,.3,1),opacity .18s ease}
                #izConfigPanel .izn-glide.no-anim{transition:none}
                #izConfigPanel .izn-nav.has-glide .izn-nav-item{position:relative;z-index:1}
                @media (min-width:761px){
                  #izConfigPanel .izn-nav.has-glide .izn-nav-item.on{background:transparent!important;box-shadow:none!important}
                }
                #izConfigPanel .izn-nav-item::before{transition:background .18s ease,color .18s ease}

                /* 切页：按目标页在左/右给 10px 方向位移；同页不重播 */
                #izConfigPanel .izn-view.on{animation:izViewIn .22s cubic-bezier(.16,1,.3,1)}
                #izConfigPanel .izn-view.on.dir-next{animation:izViewNext .22s cubic-bezier(.16,1,.3,1)}
                #izConfigPanel .izn-view.on.dir-prev{animation:izViewPrev .22s cubic-bezier(.16,1,.3,1)}
                @keyframes izViewNext{from{opacity:.6;transform:translateX(10px)}to{opacity:1;transform:none}}
                @keyframes izViewPrev{from{opacity:.6;transform:translateX(-10px)}to{opacity:1;transform:none}}

                /* 卡片入场：最多 4 张错开 20–24ms，避免整页同时出现 */
                @keyframes izCardIn{from{opacity:.7;transform:translateY(6px)}to{opacity:1;transform:none}}
                #izConfigPanel .izn-view.on>.izn-sect{animation:izCardIn .26s cubic-bezier(.16,1,.3,1) both}
                #izConfigPanel .izn-view.on>.izn-sect:nth-child(2){animation-delay:.02s}
                #izConfigPanel .izn-view.on>.izn-sect:nth-child(3){animation-delay:.045s}
                #izConfigPanel .izn-view.on>.izn-sect:nth-child(4){animation-delay:.07s}
                #izConfigPanel .izn-view.on>.izn-sect:nth-child(n+5){animation-delay:.09s}

                /* 选项卡：hover 不再整体位移；按下有压感，选中时轻弹一次 */
                #izConfigPanel .izn-mode,#izConfigPanel .izn-size,#izConfigPanel .izn-place{
                  transition:background .18s ease,border-color .18s ease,box-shadow .18s ease,transform .16s ease}
                #izConfigPanel .izn-mode:hover,#izConfigPanel .izn-size:hover,#izConfigPanel .izn-place:hover{transform:none}
                #izConfigPanel .izn-mode:active,#izConfigPanel .izn-size:active,#izConfigPanel .izn-place:active{transform:scale(.985)}
                @keyframes izPick{0%{transform:scale(1)}45%{transform:scale(1.012)}100%{transform:scale(1)}}
                #izConfigPanel .izn-mode.on,#izConfigPanel .izn-size.on,#izConfigPanel .izn-place.on{
                  animation:izPick .28s cubic-bezier(.34,1.56,.64,1)}

                /* 开关：轨道先变色，knob 再回弹；按下时横向挤压 */
                #izConfigPanel .iz-toggle{transition:background-color .16s ease,box-shadow .2s ease}
                #izConfigPanel .iz-toggle .iz-knob{transition:left .26s cubic-bezier(.34,1.56,.64,1),transform .14s ease}
                #izConfigPanel .iz-toggle:active .iz-knob{transform:scaleX(1.1)}
                @keyframes izToggleEcho{0%{box-shadow:0 0 0 0 rgba(79,123,255,.30)}100%{box-shadow:0 0 0 9px rgba(79,123,255,0)}}
                #izConfigPanel .iz-toggle.iz-causal{animation:izToggleEcho .46s ease-out}

                /* 折叠：时长与曲线统一，实际高度由 JS 量出来后过渡 */
                #izConfigPanel .iz-collapse-body{transition:max-height .28s cubic-bezier(.16,1,.3,1),opacity .2s ease,padding-top .28s cubic-bezier(.16,1,.3,1)}
                #izConfigPanel .iz-collapse-header .iz-arrow{transition:transform .2s cubic-bezier(.16,1,.3,1)}

                /* 小脸：两个周期错开，避免机械同步；鼠标进页头时眯眼 */
                #izConfigPanel .izn-buddy-face{animation:v3bob 6.4s ease-in-out infinite}
                #izConfigPanel .izn-buddy .eye{animation:v3blink 7.9s infinite;transform-box:fill-box;transform-origin:center}
                #izConfigPanel .izn-vhead:hover .izn-buddy .eye{animation:none!important;transform:scaleY(.26);transition:transform .16s ease}

                /* 保存：按钮先给完成态，再关面板 */
                #izConfigPanel #izSaveBtn{transition:background .18s ease,transform .14s ease,box-shadow .18s ease}
                #izConfigPanel #izSaveBtn.is-saved{background:var(--iz-ok)!important;box-shadow:0 8px 18px -8px var(--iz-ok)!important;
                  transform:scale(.98);pointer-events:none}

                /* 恢复本站默认：原地二次确认，替代原生 confirm */
                #izConfigPanel #izResetBtn.iz-armed{background:rgba(220,38,38,.10)!important;color:#b91c1c!important;
                  box-shadow:0 0 0 2px rgba(220,38,38,.16)!important}
                @media (prefers-color-scheme:dark){
                  #izConfigPanel #izResetBtn.iz-armed{background:rgba(248,113,113,.14)!important;color:#fca5a5!important;
                    box-shadow:0 0 0 2px rgba(248,113,113,.20)!important}
                }

                /* 清空历史的撤销条：贴着底栏上方，5 秒后自己走 */
                #izConfigPanel .iz-undo-toast{position:absolute;left:50%;bottom:68px;z-index:6;display:flex;align-items:center;gap:12px;
                  padding:8px 9px 8px 16px;border-radius:999px;background:rgba(24,32,52,.94);color:#fff;
                  font-size:12px;font-weight:650;line-height:1.4;box-shadow:0 16px 34px -16px rgba(15,23,42,.65);
                  opacity:0;visibility:hidden;transform:translate(-50%,10px) scale(.96);pointer-events:none;
                  transition:opacity .18s ease,transform .22s cubic-bezier(.16,1,.3,1),visibility 0s .22s}
                #izConfigPanel .iz-undo-toast.on{opacity:1;visibility:visible;transform:translate(-50%,0) scale(1);pointer-events:auto;
                  transition:opacity .18s ease,transform .22s cubic-bezier(.16,1,.3,1),visibility 0s 0s}
                #izConfigPanel .iz-undo-toast .iz-undo-act{border:0;border-radius:999px;background:rgba(255,255,255,.16);color:#fff;
                  font-family:inherit;font-size:11.5px;font-weight:800;padding:5px 13px;cursor:pointer;transition:background .15s ease}
                #izConfigPanel .iz-undo-toast .iz-undo-act:hover{background:rgba(255,255,255,.26)}
                @media (max-width:760px){
                  #izConfigPanel .iz-undo-toast{bottom:112px;max-width:calc(100% - 24px)}
                }

                /* 统一提示：进入更快、错误轻抖一下 */
                .hv-toast{transition:opacity .18s cubic-bezier(.16,1,.3,1),transform .22s cubic-bezier(.16,1,.3,1)}
                @keyframes hvToastShake{0%,100%{margin-left:0}20%{margin-left:-4px}40%{margin-left:4px}60%{margin-left:-3px}80%{margin-left:3px}}
                .hv-toast.err.on{animation:hvToastShake .3s .04s ease}

                @media (prefers-reduced-motion: reduce){
                  #izConfigPanel .izn-glide,#izConfigPanel .izn-view.on,#izConfigPanel .izn-view.on>.izn-sect,
                  #izConfigPanel .izn-mode.on,#izConfigPanel .izn-size.on,#izConfigPanel .izn-place.on,
                  #izConfigPanel .iz-toggle.iz-causal,.hv-toast.err.on{animation:none!important}
                  #izConfigPanel .izn-glide,#izConfigPanel .iz-toggle,#izConfigPanel .iz-toggle .iz-knob,
                  #izConfigPanel .iz-collapse-body,.iz-undo-toast{transition:none!important}
                  #izConfigPanel .izn-buddy-face,#izConfigPanel .izn-buddy .eye{animation:none!important}
                  #izConfigPanel .izn-mode,#izConfigPanel .izn-size,#izConfigPanel .izn-place{transition:none!important}
                }
            `;
            document.head.appendChild(s);
            dockStyleElement = s;
        }

        if (styleElement) return;
        const style = document.createElement('style');
        style.textContent = `
            .image-zoom-container img{object-fit:contain}
            #hoverWaitIndicator{position:fixed;left:0;top:0;width:64px;height:64px;transform:translate(-50%,-50%);z-index:2147483646;pointer-events:none;opacity:0;visibility:hidden;transition:opacity .14s ease,visibility .14s ease}
            #hoverWaitIndicator.show{opacity:1;visibility:visible}
            #hoverWaitIndicator svg{width:100%;height:100%;display:block;overflow:visible}
            /* 保留网页原本的鼠标光标，不由脚本覆盖 */
        `;
        document.head.appendChild(style);
        styleElement = style;
    }

    // 全局样式注入



    let toggleButton = null, gearButton = null, dockZone = null, dockTip = null, settingsTip = null;
    let dockCloseApi = null;   // 当前 dock 的收起入口，供“鼠标移出窗口”等全局兜底调用
    let dockLeaveApi = null;   // 带缓冲的「准备收起」入口，供指针兜底复用同一套 200ms 计时
    let dockExitBound = false;
    let dockPointerBound = false;  // 「指针不在 dock 上就收气泡」的兜底只绑一次
    let dockAbort = null;          // 本次 dock 的 document 级拖拽监听，重建/隐藏时统一撤销

    // 指针是否还压在球或齿轮上（含 6px 容差）。open 时球会向右滑，rect 跟着变，所以每次现算。
    // 不按整块 dockZone 判：那块 110×120 里大半是空的，拿它当「悬停中」会让气泡跟着空区域一起挂着。
    function dockContainsPoint(x, y) {
        const pad = 6;
        const hit = function (el) {
            if (!el) return false;
            const r = el.getBoundingClientRect();
            return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
        };
        // zone 本身也算「还在 dock 上」：球与齿轮之间那几像素缝、以及球下方的空档，
        // 指针慢慢挪过去时不该算离开。zone 仍是 pointer-events:none，点击照样穿透。
        return hit(toggleButton) || hit(gearButton) || hit(dockZone);
    }

    // 悬浮区高 120px：除了 44px 的球，下方还有齿轮。只按球的高度限制 top，
    // 拖到窗口底部时齿轮会掉出视口，设置入口就点不到了。
    function dockMaxTop() {
        const zoneH = Math.max(120, (dockZone && dockZone.offsetHeight) || 0);
        return Math.max(0, window.innerHeight - zoneH);
    }
    function clampDockTop(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.max(0, Math.min(dockMaxTop(), n));
    }

    function setDockSuppressed(on) {
        if (on && dockCloseApi) dockCloseApi();
        if (dockZone) dockZone.classList.toggle('iz-dock-suppressed', !!on);
    }

    function createDockButton() {
        // 防御性去重：万一仍走到这里两次，先清掉旧的，避免出现两个控制球
        const stale = document.getElementById('zoomDockZone');
        if (stale && stale.parentNode) stale.parentNode.removeChild(stale);
        // 旧气泡也要一起清：只删 zone 的话，上一轮里「正亮着」的两个 .zoom-bubble-tip 会留在
        // body 上没人管——新 dock 的 closeDock 收的是新节点，旧的就一直挂在屏幕上。
        document.querySelectorAll('.zoom-bubble-tip').forEach(function (el) {
            if (el.parentNode) el.parentNode.removeChild(el);
        });
        if (dockAbort) { dockAbort.abort(); }
        dockAbort = new AbortController();
        dockZone = document.createElement('div');
        dockZone.id = 'zoomDockZone';

        toggleButton = document.createElement('div');
        toggleButton.id = 'zoomDock';
        toggleButton.innerHTML = `<svg class="icon-svg" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><line x1="16" y1="16" x2="21" y2="21"/></svg><span id="statusDot"></span>`;
        toggleButton.title = '点击：切换图片放大';

        gearButton = document.createElement('div');
        gearButton.id = 'zoomSettings';
        gearButton.innerHTML = `<svg class="icon-svg--gear" viewBox="0 0 24 24"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg><span id="izPackNewDot" aria-hidden="true"></span>`;
        gearButton.title = '打开配置面板';

        dockZone.appendChild(toggleButton);
        dockZone.appendChild(gearButton);

        dockTip = document.createElement('div');
        dockTip.className = 'zoom-bubble-tip';
        settingsTip = document.createElement('div');
        settingsTip.className = 'zoom-bubble-tip';
        settingsTip.textContent = '配置面板';

        applyI18nDeep(dockZone);
        applyI18nDeep(dockTip);
        applyI18nDeep(settingsTip);

        document.body.appendChild(dockZone);
        document.body.appendChild(dockTip);
        document.body.appendChild(settingsTip);
        syncPackDot();       // 上次没看的小点，刷新后继续亮着

        const savedTop = storageGet(`image_zoom_dock_top_${currentDomain}`);
        if (savedTop !== undefined && savedTop !== null) {
            dockZone.style.transform = 'none';
            dockZone.style.top = clampDockTop(savedTop) + 'px';
        }

        let leaveTimer = null, positionTimer = null, tipWatchdog = null;

        // 只负责定位，不负责显示。之前这里顺手 add('visible')，
        // 320ms 后的“补定位”会在鼠标已经离开、气泡已收起后又把它点亮。
        function positionTips() {
            if (!dockZone || !toggleButton || !gearButton || !dockTip || !settingsTip) return;
            const dr = toggleButton.getBoundingClientRect(), gr = gearButton.getBoundingClientRect();
            dockTip.style.top = (dr.top + dr.height / 2) + 'px';
            dockTip.style.right = (window.innerWidth - dr.left + 8) + 'px';
            dockTip.style.transform = 'translateY(-50%)';
            settingsTip.style.top = (gr.top + gr.height / 2) + 'px';
            settingsTip.style.right = (window.innerWidth - gr.left + 8) + 'px';
            settingsTip.style.transform = 'translateY(-50%)';
        }

        function showTips() {
            if (!dockTip || !settingsTip) return;
            positionTips();
            dockTip.classList.add('visible');
            settingsTip.classList.add('visible');
            // 看门狗：鼠标停在球上不动、或浏览器压根没派发 mouseleave（快速移出窗口、
            // 指针被别的窗口/输入法抢走）时，气泡到点自己退场，不会一直挂在那儿。
            clearTimeout(tipWatchdog);
            tipWatchdog = setTimeout(function () {
                tipWatchdog = null;
                hideTips();
            }, 6000);
        }

        function hideTips() {
            clearTimeout(tipWatchdog);
            tipWatchdog = null;
            if (dockTip) dockTip.classList.remove('visible');
            if (settingsTip) settingsTip.classList.remove('visible');
        }

        function closeDock() {
            clearTimeout(leaveTimer); leaveTimer = null;
            clearTimeout(positionTimer); positionTimer = null;
            if (dockZone) dockZone.classList.remove('open');
            hideTips();
        }
        dockCloseApi = closeDock;
        dockLeaveApi = scheduleClose;

        function openDock() {
            if (!dockZone) return;
            clearTimeout(leaveTimer); leaveTimer = null;
            clearTimeout(positionTimer); positionTimer = null;
            dockZone.classList.add('open');
            updateTipText();
            showTips();
            // 等展开动画走完再补一次定位；只定位，不再改可见性
            positionTimer = setTimeout(function () {
                positionTimer = null;
                if (dockZone && dockZone.classList.contains('open')) positionTips();
            }, 360);
        }

        function updateTipText() {
            const en = isEnUI();
            if (isHomepageZoomDisabled()) {
                dockTip.innerHTML = en
                    ? 'Image zoom disabled on homepage <span style="opacity:.5">Enable in Settings</span>'
                    : '主页已禁用图片放大 <span style="opacity:.5">设置中可开启</span>';
            } else if (!isEnabled) {
                dockTip.innerHTML = en
                    ? 'Image zoom off <span style="opacity:.4">Click to enable</span>'
                    : '图片放大已关闭 <span style="opacity:.4">点击开启</span>';
            } else {
                dockTip.innerHTML = en
                    ? 'Image zoom on <span style="opacity:.4">Click to disable</span>'
                    : '图片放大已开启 <span style="opacity:.4">点击关闭</span>';
            }
        }

        // 悬停/移开都挂在球和齿轮自己身上：zone 不再吃指针事件，鼠标从球滑到齿轮之间那 8px
        // 缝隙时靠 200ms 缓冲接住，慢慢挪也不会把齿轮收掉。
        function scheduleClose() {
            clearTimeout(leaveTimer);
            leaveTimer = setTimeout(closeDock, 200);
        }
        toggleButton.addEventListener('mouseenter', openDock);
        toggleButton.addEventListener('mouseleave', scheduleClose);
        gearButton.addEventListener('mouseenter', openDock);
        gearButton.addEventListener('mouseleave', scheduleClose);

        // 兜底：鼠标快速移出窗口、切换应用或标签页隐藏时，mouseleave 有时不会到达 dockZone。
        // 这些事件统一收起，避免气泡卡在屏幕上。
        if (!dockExitBound) {
            dockExitBound = true;
            document.addEventListener('mouseleave', function (e) {
                if (e && e.relatedTarget) return;
                if (dockCloseApi) dockCloseApi();
            }, true);
            window.addEventListener('mouseout', function (e) {
                if (e && (e.relatedTarget || e.toElement)) return;
                if (dockCloseApi) dockCloseApi();
            }, true);
            window.addEventListener('blur', function () {
                if (dockCloseApi) dockCloseApi();
            });
            document.addEventListener('visibilitychange', function () {
                if (document.hidden && dockCloseApi) dockCloseApi();
            });
            // 最强兜底：不依赖 mouseleave。气泡亮着时，只要指针落在 dock 区域外（哪怕因为
            // 页面重排、iframe 盖上来、快速甩出窗口导致 mouseleave 没派发），就立刻收起。
            if (!dockPointerBound && typeof document.addEventListener === 'function') {
                dockPointerBound = true;
                document.addEventListener('pointermove', function (e) {
                    if (!dockTip || !dockTip.classList.contains('visible')) return;
                    if (dockContainsPoint(e.clientX, e.clientY)) return;
                    if (dockLeaveApi) dockLeaveApi();   // 带缓冲：球↔齿轮之间那点缝隙不算离开
                }, { passive: true, capture: true });
            }
            window.addEventListener('resize', function () {
                if (dockCloseApi) dockCloseApi();     // 位置全变了，气泡留在原处就是「挂着」
                if (!dockZone) return;
                const top = parseFloat(dockZone.style.top);
                if (Number.isFinite(top)) dockZone.style.top = clampDockTop(top) + 'px';
            });
        }

        toggleButton.addEventListener('click', (e) => {
            e.stopPropagation();
            if (isHomepageZoomDisabled()) {
                showToast(isEnUI()
                    ? 'Image zoom is disabled on this homepage. Enable it in Settings.'
                    : '当前网站主页已禁用图片放大，可在设置面板中开启');
                return;
            }
            toggleEnabled();
            updateTipText();
        });

        gearButton.addEventListener('click', (e) => {
            e.stopPropagation();
            closeDock();
            toggleConfigPanel();
        });

        // 拖拽（区分点击与拖动）
        (function() {
            let isDragging = false, hasMoved = false, startY = 0, startTop = 0, dragJustEnded = false;
            const THRESHOLD = 3;
            const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

            function syncY(topPx) {
                dockZone.style.top = clamp(topPx, 0, dockMaxTop()) + 'px';
            }

            toggleButton.addEventListener('click', function(e) {
                if (dragJustEnded) {
                    e.stopImmediatePropagation();
                    e.preventDefault();
                    dragJustEnded = false;
                }
            }, true);

            toggleButton.addEventListener('mousedown', function(e) {
                if (e.button !== 0) return;
                isDragging = true;
                hasMoved = false;
                startY = e.clientY;
                startTop = dockZone.getBoundingClientRect().top;
                e.preventDefault();
            });

            document.addEventListener('mousemove', function(e) {
                if (!isDragging) return;
                const delta = e.clientY - startY;
                if (!hasMoved && Math.abs(delta) > THRESHOLD) {
                    hasMoved = true;
                    document.body.classList.add('zoom-dock-dragging');
                }
                if (hasMoved) syncY(startTop + delta);
            }, { signal: dockAbort.signal });

            document.addEventListener('mouseup', function() {
                if (!isDragging) return;
                isDragging = false;
                document.body.classList.remove('zoom-dock-dragging');
                if (hasMoved) {
                    dockZone.style.transform = 'none';
                    storageSet(`image_zoom_dock_top_${currentDomain}`, parseFloat(dockZone.style.top) || 0);
                    dragJustEnded = true;
                    setTimeout(() => { dragJustEnded = false; }, 50);
                }
            }, { signal: dockAbort.signal });
        })();

        updateButtonState();
        // 面板开着时从脚本菜单重新显示悬浮球，也不能让它压在遮罩上面
        const openPanel = document.getElementById('izModalOverlay');
        if (openPanel && openPanel.style.display === 'flex') dockZone.classList.add('iz-dock-suppressed');
    }


    // ★ Dock 悬浮控制区

    // 悬浮球显隐：菜单切换后立即生效（无需刷新），状态存全局偏好、所有网站共用。
    function applyDockVisibility() {
        if (!IS_TOP) return;
        if (isDockHidden()) {
            if (dockCloseApi) { dockCloseApi(); dockCloseApi = null; }
            dockLeaveApi = null;
            if (dockAbort) { dockAbort.abort(); dockAbort = null; }
            // 指针兜底那条监听不在这里解绑：它读的是模块级 dockTip，隐藏后自然空转；
            // 解绑再重绑反而会随「隐藏/显示」次数叠加出多条。
            [dockZone, dockTip, settingsTip].forEach(function (el) {
                if (el && el.parentNode) el.parentNode.removeChild(el);
            });
            dockZone = null; toggleButton = null; gearButton = null; dockTip = null; settingsTip = null;
            return;
        }
        if (!dockZone) createDockButton();
    }

    function setDockHidden(hidden) {
        globalPrefs.hideDock = !!hidden;
        saveGlobalPrefs();
        applyDockVisibility();
        refreshDockMenuCommand();
        showToast(hidden
            ? (isEnUI() ? 'Floating ball hidden — restore it from the script menu' : '悬浮球已隐藏，可从脚本菜单重新显示')
            : (isEnUI() ? 'Floating ball shown' : '悬浮球已显示'));
    }

    // 脚本管理器菜单：标签随状态变化，需要先注销旧项再注册；
    // 不支持注销的旧管理器只注册一次（宁可标签旧，也不堆出一排重复菜单）。
    let dockMenuCommandId = null;
    let dockMenuRegistered = false;
    function refreshDockMenuCommand() {
        if (typeof GM_registerMenuCommand !== 'function') return;
        const canUnregister = typeof GM_unregisterMenuCommand === 'function';
        if (dockMenuRegistered) {
            if (dockMenuCommandId === null || !canUnregister) return;
            try { GM_unregisterMenuCommand(dockMenuCommandId); } catch (e) { }
            dockMenuCommandId = null;
            dockMenuRegistered = false;
        }
        const zh = !isEnUI();
        const label = isDockHidden()
            ? (zh ? '显示悬浮球' : 'Show floating ball')
            : (zh ? '隐藏悬浮球' : 'Hide floating ball');
        try {
            dockMenuCommandId = GM_registerMenuCommand(label, function () { setDockHidden(!isDockHidden()); });
            dockMenuRegistered = true;
        } catch (e) { }
    }

    function setupScriptMenu() {
        if (typeof GM_registerMenuCommand !== 'function') return;
        refreshDockMenuCommand();
        try {
            GM_registerMenuCommand(isEnUI() ? 'Open settings panel' : '打开配置面板', function () { toggleConfigPanel(); });
        } catch (e) { }
    }

    // ----- 配置面板 -----
    function updateButtonState() {
        if (!toggleButton) return;
        if (isHomepageZoomDisabled()) {
            toggleButton.classList.remove('off');
            toggleButton.classList.add('hp');
        } else if (!isEnabled) {
            toggleButton.classList.remove('hp');
            toggleButton.classList.add('off');
        } else {
            toggleButton.classList.remove('off', 'hp');
        }
    }

    function toggleEnabled() {
        isEnabled = !isEnabled;
        storageSet(`image_zoom_enabled_${currentDomain}`, isEnabled);
        updateButtonState();
        // 面板若开着，总开关显示要跟着变（否则两处状态会不一致）
        try {
            const ov = document.getElementById('izModalOverlay');
            if (ov && ov.__iznSync) ov.__iznSync();
        } catch (err) { }
        if (isEnabled) {
            injectStyles();
            initImages();
        } else {
            zoomFSM.dispatch('RESET');
            bgZoomLayer.hide();
        }
    }

    function toggleHomepageDisabled() {
        const disabled = !isHomepageDisabled();
        storageSet(`image_zoom_homepage_disabled_${currentDomain}`, disabled);
        if (disabled && isHomepage() && isEnabled) {
            zoomFSM.dispatch('RESET');
            bgZoomLayer.hide();
        }
        showToast(disabled
            ? (isEnUI() ? 'Image zoom disabled on this homepage' : '已禁用当前网站主页的图片放大功能')
            : (isEnUI() ? 'Image zoom enabled on this homepage' : '已启用当前网站主页的图片放大功能'));
        updateButtonState();
        refreshPanelHomepageSection();
    }

    function refreshPanelHomepageSection() {
        const overlay = document.getElementById('izModalOverlay');
        if (!overlay) return;
        const disabled = isHomepageDisabled();
        const dot = overlay.querySelector('#izHpDot'), txt = overlay.querySelector('#izHpText'), btn = overlay.querySelector('#izHpToggleBtn');
        if (dot) dot.className = disabled ? 'iz-dot off' : 'iz-dot on';
        if (txt) txt.textContent = disabled ? '当前主页已禁用图片放大' : '当前主页已启用图片放大';
        if (btn) {
            btn.textContent = disabled ? '启用主页图片放大功能' : '禁用主页图片放大功能';
            btn.className = disabled ? 'iz-btn-sm primary' : 'iz-btn-sm warning';
        }
    }


    // 弹层滚轮陷阱：面板/弹窗打开时滚轮只在弹层内可滚动区域生效，非滚动区或已达边界一律丢弃（防滚轮穿透滚走背后页面）；
    // 预览激活时直接放行。
    function bindWheelTrap(el) {
        if (!el || el.__izWheelTrap) return;
        el.__izWheelTrap = true;
        el.addEventListener('wheel', function (e) {
            try {
                if (zoomFSM && zoomFSM.hasActiveZoom && zoomFSM.hasActiveZoom()) return;
                if (videoPreviewModule && videoPreviewModule.isActive && videoPreviewModule.isActive()) return;
            } catch (err) { }
            let node = e.target;
            while (node && node !== el && node.nodeType === 1) {
                const oy = getComputedStyle(node).overflowY;
                if ((oy === 'auto' || oy === 'scroll' || oy === 'overlay') &&
                    node.scrollHeight > node.clientHeight + 1) {
                    const atTop = node.scrollTop <= 0;
                    const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
                    // 内部还有可滚空间 → 正常滚，不拦
                    if ((e.deltaY > 0 && !atBottom) || (e.deltaY < 0 && !atTop)) return;
                    break; // 已到边界 → 拦掉，防止连锁滚到底层页面
                }
                node = node.parentElement;
            }
            try { e.preventDefault(); e.stopPropagation(); } catch (err) { }
        }, { passive: false });
    }

    // ★ 首次使用说明（全局仅显示一次，不按域名保存）
    const INTRO_SEEN_KEY = 'image_zoom_intro_seen';

    function showIntroPanel(force = false) {
        let overlay = document.getElementById('izIntroOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'izIntroOverlay';
            overlay.innerHTML = `
                <div id="izIntroPanel">
                    <div class="iz-panel-header">
                        <div class="iz-panel-header-left">
                            <div class="iz-panel-icon">🔍</div>
                            <div class="iz-panel-title">欢迎使用悬景<span>· 鼠标停一下就放大</span></div>
                        </div>
                        <button class="iz-close-btn" id="izIntroClose" title="关闭">✕</button>
                    </div>
                    <div class="iz-intro-scroll">
                        <div class="iz-intro-lead">装好就能用：把鼠标停在网页图片上，稍停一下，大图自动弹出；移开鼠标就收起。不用点击，也不会离开当前页面。</div>

                        <div class="iz-intro-item">
                            <div class="iz-intro-item-title">① 先试一下</div>
                            <div class="iz-intro-item-text">停在图片上 → 弹出大图；移开 → 收起。滚轮放大缩小，按 Esc 关闭。</div>
                        </div>

                        <div class="iz-intro-item">
                            <div class="iz-intro-item-title">② 右下角的小圆球</div>
                            <div class="iz-intro-item-text">放大镜按钮开关本站放大；旁边的小齿轮打开设置面板。</div>
                        </div>

                        <div class="iz-intro-item">
                            <div class="iz-intro-item-title">③ 没反应？先看这两点</div>
                            <div class="iz-intro-item-text">放大镜按钮是不是关着；图标、按钮这类小图会自动跳过，属正常。只有某个网站不行，再打开「站点适配」，点一下那张图，按提示加条规则。</div>
                        </div>

                        <div class="iz-intro-more">更多用法和快捷键，在面板的「使用说明」里。</div>

                    </div>
                    <div class="iz-intro-footer">
                        <button class="iz-btn-primary-solid iz-intro-ok" id="izIntroOk">开始看图</button>
                    </div>
                </div>`;
            document.body.appendChild(overlay);
            applyI18nDeep(overlay);
            bindWheelTrap(overlay);

            const close = () => {
                storageSet(INTRO_SEEN_KEY, true);
                overlay.classList.add('anim-out');
                setTimeout(() => {
                    overlay.style.display = 'none';
                    overlay.classList.remove('anim-out');
                }, 300);
            };
            overlay.querySelector('#izIntroClose').addEventListener('click', close);
            overlay.querySelector('#izIntroOk').addEventListener('click', close);
            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) close();
            });
            overlay._izClose = close;
        }

        if (!force && storageGet(INTRO_SEEN_KEY, false)) return;
        // 自动首次显示时立即记为已展示；手动从设置打开时不改变全局已读状态。
        if (!force) storageSet(INTRO_SEEN_KEY, true);
        overlay.classList.remove('anim-out');
        overlay.classList.add('anim-in');
        overlay.style.display = 'flex';
        setTimeout(() => overlay.classList.remove('anim-in'), 400);
    }

    // ★ 更新说明（全局按版本仅显示一次，不按域名保存）
    const UPDATE_VERSION = (typeof SCRIPT_VERSION !== 'undefined' && SCRIPT_VERSION) ? SCRIPT_VERSION : '5.6.26';
    const UPDATE_SEEN_KEY = `image_zoom_update_seen_${UPDATE_VERSION}`;

    // ★ 使用说明 / 更新说明 弹窗（蓝色主题；内容与脚本实际行为一致）
    function showHelpModal(tab) {
        let mask = document.getElementById('izHelpModal');
        if (!mask) {
            mask = document.createElement('div');
            mask.id = 'izHelpModal';
            mask.innerHTML = `
                <div class="izn-hmodal" role="dialog" aria-label="使用说明与更新说明">
                    <div class="izn-hhead">
                        <div class="izn-hmark">?</div>
                        <div class="izn-htabs" role="tablist">
                            <button role="tab" class="on" data-tab="usage">📘 使用说明</button>
                            <button role="tab" data-tab="changelog">📋 更新说明</button>
                        </div>
                        <button class="izn-hclose" title="关闭（Esc）">✕</button>
                    </div>
                    <div class="izn-hbody">
                        <div class="izn-htab on" data-tab="usage">
                            <div class="izn-hgroup"><h4>基本玩法</h4><ul>
                                <li>鼠标悬停任意图片，停留片刻即放大预览；滚轮缩放，关掉滚轮缩放后上下平移、按住 Shift 左右平移。</li>
                                <li>页面右下角的<b>控制球</b>随时开/关本站放大，也能打开设置面板；隐藏后可从脚本菜单恢复。</li>
                                <li>键盘也能开关：按一下快捷键（默认 <kbd>g</kbd>）即可启用 / 停用本站放大，等价于点控制球。</li>
                                <li>面板里的设置<b>只对当前网站生效</b>——每个网站一套，互不干扰。</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>按一下才放大（可选）</h4><ul>
                                <li>在「总览」的启用图片放大卡片里、或「触发与交互」区，开启<b>按一下键才触发</b>：悬停不再自动弹。</li>
                                <li>用法：按一下触发键（默认 <kbd>h</kbd>，可改绑）拿到一次许可 → 移到图片上才弹出；<b>用完要再按一下</b>。图集翻页也算一次，需要再按。</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>动作快捷键（预览显示时）</h4><ul>
                                <li><kbd>s</kbd> 保存高清图 · <kbd>c</kbd> 复制图片地址 · <kbd>Shift</kbd>+<kbd>C</kbd> 复制图片本体</li>
                                <li><kbd>r</kbd> 旋转 90° · <kbd>Shift</kbd>+<kbd>R</kbd> 水平翻转 · <kbd>f</kbd> 全屏 · <kbd>0</kbd> 重置缩放</li>
                                <li>图集里：<kbd>←</kbd> <kbd>→</kbd> 翻页 · <kbd>z</kbd> 整组打包成 ZIP 下载 · <kbd>Esc</kbd> 关闭预览</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>看得更清楚</h4><ul>
                                <li>很多站的缩略图自带更大的原图，脚本会<b>自动升级</b>；升不了的站，用「图片规则 → 帮我找大图」点一下那张图试试。</li>
                                <li>想换放大后的观感与位置：去「显示与样式」调放大模式与显示位置。</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>图悬停没反应？</h4><ul>
                                <li>常见原因是页面<b>遮罩挡住了鼠标</b>，或图片是<b>背景图</b>——去「站点适配」点一下那张图，加条规则即可。</li>
                                <li>站首页不想启用：在「总览」开「主页不启用」，内容页不受影响。</li>
                            </ul></div>
                        </div>
                        <div class="izn-htab" data-tab="changelog">
                            <div class="izn-hverline"><span class="v">${UPDATE_VERSION}</span><span class="d">${/test/i.test(UPDATE_VERSION) ? '测试版' : '正式版'}</span><span class="iz-badge ok" style="margin-left:auto">🔒 规则包已验签</span></div>
                            <p class="izn-hnew">本次更新：缩略图上压着东西也能放大，小图判定改按原图尺寸，F 键变成图片全屏，缩略图外套着链接时直接取原图。</p>
                            <div class="izn-hgroup"><h4>盖着也能放大</h4><ul>
                                <li>🖼️ 常见于视频站和图片站：缩略图上压着一层半透明蒙层、中间挂一个播放图标、角落贴一个「1/5」角标。以前这类层被当成「页面遮罩」，整张卡都没反应；现在只要这层贴在图上、里面没有按钮和链接，就能正常放大。</li>
                                <li>🎯 放行的条件很严：这层不是整页固定遮罩、面积不超过半屏、也不比图片大太多，而且几乎正好盖在这张图上——贴着图的一层算装饰，压住整块内容的才算遮挡。</li>
                                <li>🚫 带按钮（收藏 / 分享）、带链接、带长段文字的层仍然拦截；登录弹窗那类 fixed 全屏遮罩不动，免得放大弹窗背后的图。</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>小图判定</h4><ul>
                                <li>🔍 「太小的图不放大」以前看的是页面上显示多大，现在看原图有多少像素：60px 的头像不会再弹成一片糊图，而显示只有 45px、原图 1200px 的缩略图反而能正常放大。</li>
                                <li>📏 小 / 中 / 大档位和固定倍数完全没变。信息栏会分开写：「放大 N 倍」是比页面上那张缩略图大，「超出原图 N 倍」是比原图文件像素还大——后者画面偏糊是原图的极限，不是脚本出错。</li>
                                <li>🎚️ 门槛默认 100px，面板里可调，拉到 0 就不过滤；显示尺寸只保留 24px 的最低门槛，用来挡按钮上的小图标。</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>原图与全屏</h4><ul>
                                <li>🔗 缩略图外面套着链接、链接指向原图时，直接拿链接那张原图放大（GreasyFork 截图、论坛附件、博客图集），不再拿小缩略图硬放成糊图。</li>
                                <li>🖥️ F 键改成「图片全屏」：黑底沉浸，画面里只剩这张图和信息栏，而不是整个网页被放进浏览器全屏。</li>
                                <li>⏳ 换原图要等网络：等待期间预览左上角会出现「正在取原图…」角标（转圈 + 扫光），换好自动消失，不用再猜它到底会不会换。</li>
                                <li>📑 图集翻页不再受「按一下才触发」限制：预览已经打开时，←/→ 可以直接一路翻到底；锁定期间则相反，←/→ 不翻页（想翻先解锁）。锁定键再按一次只解锁，预览不会被一起收掉。</li>
                            </ul></div>
                            <div class="izn-hgroup"><h4>兼容与隐私</h4><ul>
                                <li>规则包未变（v2026120802，232 站 / 241 条）；无新增权限、无协议变更（仍 GPL-3.0）。</li>
                            </ul></div>
                        </div>
                    </div>
                    <div class="izn-hfoot">
                        <span class="ver">HoverVista · 设置只保存在本机</span>
                        <button class="iz-btn-sm" id="izHelpGoRules">去管理规则</button>
                        <button class="iz-btn-sm primary" id="izHelpOk">知道了</button>
                    </div>
                </div>`;
            document.body.appendChild(mask);
            applyI18nDeep(mask);
            bindWheelTrap(mask);
            mask.addEventListener('click', (e) => { if (e.target === mask) mask.classList.remove('open'); });
            mask.querySelector('.izn-hclose').addEventListener('click', () => mask.classList.remove('open'));
            mask.querySelector('#izHelpOk').addEventListener('click', () => mask.classList.remove('open'));
            mask.querySelector('#izHelpGoRules').addEventListener('click', () => { mask.classList.remove('open'); toggleConfigPanel(); });
            mask.querySelectorAll('.izn-htabs button').forEach(b => b.addEventListener('click', () => {
                mask.querySelectorAll('.izn-htabs button').forEach(x => x.classList.toggle('on', x === b));
                mask.querySelectorAll('.izn-htab').forEach(p => p.classList.toggle('on', p.dataset.tab === b.dataset.tab));
            }));
            document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && mask.classList.contains('open')) mask.classList.remove('open'); });
        }
        mask.querySelectorAll('.izn-htabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
        mask.querySelectorAll('.izn-htab').forEach(p => p.classList.toggle('on', p.dataset.tab === tab));
        applyI18nDeep(mask);
        mask.classList.add('open');
    }

    function showUpdateNotice() {
        if (storageGet(UPDATE_SEEN_KEY, false)) return;

        let notice = document.getElementById('izUpdateNotice');
        if (!notice) {
            notice = document.createElement('div');
            notice.id = 'izUpdateNotice';
            notice.innerHTML = `
                <div class="iz-update-head">
                    <div class="iz-update-title">
                        <div class="iz-update-icon">✨</div>
                        <div>版本更新说明</div>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px">
                        <span class="iz-update-version">v${UPDATE_VERSION}</span>
                        <button class="iz-update-close" id="izUpdateClose" title="关闭">✕</button>
                    </div>
                </div>
                <div class="iz-update-body">
                    <div class="iz-update-item">🖼️ 缩略图上压着蒙层、播放按钮或角标时，也能正常放大了。</div>
                    <div class="iz-update-item">🔗 缩略图外套着链接、链接指向原图时，直接用那张原图，不再把小图硬放成糊图。</div>
                    <div class="iz-update-item">⏳ 换原图慢的时候，预览左上角会显示「正在取原图…」，换好自动消失。</div>
                    <div class="iz-update-item">📑 预览打开后，←/→ 可直接翻页；锁定期间不翻页，再按一次锁定键只解锁、不收图。</div>
                </div>
                <div class="iz-update-footer">
                    <button class="iz-btn-primary-solid iz-update-ok" id="izUpdateOk">知道了</button>
                </div>`;
            document.body.appendChild(notice);
            applyI18nDeep(notice);

            const close = () => {
                storageSet(UPDATE_SEEN_KEY, true);
                notice.classList.add('anim-out');
                setTimeout(() => {
                    if (!notice) return;
                    notice.style.display = 'none';
                    notice.classList.remove('anim-out');
                }, 250);
            };
            notice.querySelector('#izUpdateClose').addEventListener('click', close);
            notice.querySelector('#izUpdateOk').addEventListener('click', close);
            notice._izClose = close;
        }

        storageSet(UPDATE_SEEN_KEY, true);
        notice.classList.remove('anim-out');
        notice.classList.add('anim-in');
        notice.style.display = 'block';
        setTimeout(() => notice.classList.remove('anim-in'), 400);
    }


    // 配置面板 UI

    // Config Panel UI module（保留原有配置面板代码，不改运行行为）

    const COMMON_PARAM_DEFS = [
        { key: 'delay', label: '停留多久才弹出', unit: 'ms', min: 0, max: 2000, step: 100, tip: '越小越灵敏，越大越不容易误触发。', zeroText: '立刻弹出' },
        { key: 'minOriginalSize', label: '原图太小的不放大', unit: 'px', min: 0, max: 500, step: 5, tip: '按原图文件尺寸判断；头像、表情、图标一般小于 100px。', zeroText: '不过滤' },
        { key: 'maxWidth', label: '大图最大宽度', unit: 'px', min: 300, max: 3000, step: 100, tip: '图片始终保持原始比例。', markText: '跟随视口' },
        { key: 'maxHeight', label: '大图最大高度', unit: 'px', min: 300, max: 3000, step: 100, tip: '与最大宽度一起限制大图的尺寸。', markText: '跟随视口' },
        { key: 'scrollSpeed', label: '滚轮平移距离', unit: 'px', min: 5, max: 50, step: 1, tip: '内容超出屏幕时，滚轮每次移动的距离。' }
    ];

    const FIXED_PARAM_DEFS = [
        { key: 'scale', label: '放大倍数', unit: '×', min: 1, max: 5, step: 0.1, tip: '按图片在当前页面显示的大小计算倍率。' },
        { key: 'minScale', label: '最小不小于', unit: '×', min: 1, max: 3, step: 0.1, tip: '再小也不会小于这个倍数。' },
        { key: 'smallImgThreshold', label: '多大的图算小图', unit: 'px', min: 100, max: 500, step: 10, tip: '显示尺寸小于这个值的，按小图处理。' },
        { key: 'smallImgWidth', label: '小图预览宽度', unit: 'px', min: 300, max: 1000, step: 10, tip: '小图放大后的宽度基准。' },
        { key: 'smallImgHeight', label: '小图预览高度', unit: 'px', min: 300, max: 1000, step: 10, tip: '小图放大后的高度基准。' }
    ];

    // 「预览尺寸」四档：把 maxWidth/maxHeight 合并成一个直观选择，仍写回原字段（导出格式兼容）；精确宽高在「高级」保留。
    const SIZE_STEPS = [
        { w: 800, h: 600, name: '小' },
        { w: 1400, h: 1050, name: '中' },
        { w: 2200, h: 1650, name: '大' },
        { w: 3000, h: 3000, name: '跟随视口' }
    ];
    function sizeStepIndex() {
        for (let i = 0; i < SIZE_STEPS.length; i++) {
            if (config.maxWidth === SIZE_STEPS[i].w && config.maxHeight === SIZE_STEPS[i].h) return i;
        }
        return -1;   // 已用精确滑块自定义
    }
    // 档位 → 占「视口可用空间」的比例：小视口下若按 min(视口, 档位绝对尺寸) 取上限，中/大/跟随会撞同一上限失去区分。
    const STEP_VIEWPORT_SCALE = [0.55, 0.72, 0.88, 1.0];   // 小 / 中 / 大 / 跟随视口
    function stepViewportScale() {
        const i = sizeStepIndex();
        return i >= 0 ? STEP_VIEWPORT_SCALE[i] : 1.0;   // 自定义滑块 → 不缩档（用绝对尺寸）
    }

    // 参数保存提示已由 showToast / showSaveToast 统一路由到面板中央
    const notifyConfigSaved = debounce((key, value, label) => {
        showSaveToast(`已保存：${label || key} = ${value}`);
    }, 600);

    function injectCustomRulesSection(overlay) {
        const scroll = overlay.querySelector('#izSiteFitMount');
        if (!scroll || scroll.querySelector('#izCustomRulesSection')) return;
        const section = document.createElement('div');
        section.className = 'iz-section';
        section.id = 'izCustomRulesSection';

        const renderList = () => {
            const rules = getCustomRules();
            if (!rules.length) return '<div style="font-size:12px;color:var(--iz-tx-muted);padding:6px 0;line-height:1.6;">暂无自定义规则。</div>';
            return rules.map(r => `
                <div class="iz-rule-item" data-id="${r.id}" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--iz-bd-1);">
                    <input type="checkbox" class="iz-rule-enabled" ${r.enabled ? 'checked' : ''} style="flex-shrink:0;">
                    <div style="flex:1;min-width:0;">
                        <div style="font-size:13px;font-weight:600;color:var(--iz-tx-2);">${escapeHtml(r.name)} <span style="font-size:11px;color:var(--iz-tx-muted);font-weight:400;">· ${escapeHtml(r.domains)}</span></div>
                        <div style="font-size:11px;color:var(--iz-tx-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${r.imgMode === 'img' ? 'IMG' : '背景图'} | ${escapeHtml(r.itemSelector)} | ${escapeHtml(r.cardSelector || '无卡片选择器')}</div>
                    </div>
                    <button class="iz-rule-copy" style="border:none;background:none;color:var(--iz-tx-muted);cursor:pointer;font-size:12px;flex-shrink:0;" title="复制这条规则的 JSON">复制</button>
                    <button class="iz-rule-del" style="border:none;background:none;color:var(--iz-danger);cursor:pointer;font-size:16px;flex-shrink:0;" title="删除">✕</button>
                </div>`).join('');
        };

        section.innerHTML = `
            <div class="iz-section-title">高级：站点规则自定义 <span class="iz-badge">仅本地保存</span></div>
            <div class="iz-exclusion-note" style="margin-bottom:10px;">为当前网站添加悬停放大规则，解决遮罩层挡住鼠标、背景图无法放大等问题。保存后刷新页面生效。</div>
            <div id="izRuleList">${renderList()}</div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;">
                <button id="izRuleAddBtn" class="iz-btn-sm primary">＋ 为当前网站添加规则</button>
                <button id="izSitefitReportBtn" class="iz-btn-sm" style="background-color:var(--iz-bg-5);color:var(--iz-tx-muted);border:none;" title="打开预填诊断信息的 GitHub Issue">这个网站没放大？报告问题</button>
            </div>
            <div id="izRuleForm" style="display:none;margin-top:12px;padding:14px;background-color:var(--iz-bg-3);border-radius:var(--iz-r-md);border:1.5px solid var(--iz-bd-2);">
                <div class="iz-param-item" style="margin-bottom:10px;"><label>规则名称</label><input id="izRuleName" type="text" placeholder="选填" class="iz-rule-input"></div>
                <div class="iz-param-item" style="margin-bottom:10px;"><label>域名（逗号分隔，留空为当前网站）</label><input id="izRuleDomains" type="text" placeholder="${currentDomain}" class="iz-rule-input"></div>
                <div class="iz-param-item" style="margin-bottom:10px;"><label>图片容器选择器（背景图元素的 CSS 选择器）</label><input id="izRuleItem" type="text" placeholder="如：.image-container-top 或 .dt-carousel-img" class="iz-rule-input"></div>
                <div class="iz-param-item" style="margin-bottom:10px;"><label>卡片选择器</label><input id="izRuleCard" type="text" placeholder="如：.qtd-theme-card" class="iz-rule-input"></div>
                <div style="font-size:12px;color:var(--iz-tx-muted);margin-bottom:10px;">不会写选择器？点「拾取选择器」后直接在页面上点一下图片即可自动填写。</div>
                <div style="display:flex;gap:10px;justify-content:flex-end;">
                    <button id="izRulePickBtn" class="iz-btn-sm" style="background-color:var(--iz-accent-soft);color:var(--iz-accent);border:none;">拾取选择器</button>
                    <button id="izRuleCancel" class="iz-btn-sm" style="background-color:var(--iz-bg-5);color:var(--iz-tx-muted);border:none;">取消</button>
                    <button id="izRuleSave" class="iz-btn-sm primary">保存规则</button>
                </div>
            </div>`;
        scroll.appendChild(section);

        const listEl = section.querySelector('#izRuleList');
        const form = section.querySelector('#izRuleForm');
        let lastSavedRule = null;

        section.querySelector('#izRuleAddBtn').addEventListener('click', () => {
            form.style.display = 'block';
            section.querySelector('#izRuleDomains').value = currentDomain;
        });

        // ===== 拾取模式（加固版：全屏遮罩拦截事件，站点收不到任何鼠标事件）=====
        section.querySelector('#izRulePickBtn').addEventListener('click', () => {
            form.style.display = 'block';
            const ov0 = document.getElementById('izModalOverlay');
            if (ov0) ov0.style.display = 'none';

            const tips = document.createElement('div');
            tips.style.cssText = 'position:fixed;z-index:2147483647;background:rgba(15,23,42,.92);color:#fff;padding:8px 12px;border-radius:8px;font:12px monospace;pointer-events:none;max-width:420px;display:none;white-space:nowrap;';
            document.body.appendChild(tips);

            const bar = document.createElement('div');
            bar.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483647;background:#4F46E5;color:#fff;padding:8px 20px;border-radius:20px;font-size:13px;font-weight:600;';
            bar.textContent = '🎯 点击图片附近任意位置（遮罩/标题也行），自动定位图片容器，按 ESC 取消';
            document.body.appendChild(bar);

            // ★ 全屏遮罩：所有鼠标事件落在遮罩上，站点自身的点击处理器（灯箱/加载层）不会被触发
            const blocker = document.createElement('div');
            blocker.style.cssText = 'position:fixed;inset:0;z-index:2147483646;cursor:crosshair;background:transparent;';
            document.body.appendChild(blocker);

            const shortSel = (el) => {
                if (!el || el === document.body || el === document.documentElement) return null;
                if (el.tagName === 'IMG') return 'img';
                if (el.id) {
                    const s0 = '#' + CSS.escape(el.id);
                    if (document.querySelectorAll(s0).length <= 60) return s0;
                }
                for (const c of (el.classList || [])) {
                    const s0 = '.' + CSS.escape(c);
                    if (document.querySelectorAll(s0).length > 0) return s0;
                }
                return el.tagName.toLowerCase();
            };

            const deriveSelectors = (hitEl) => {
                // 拾取器只负责"背景图"场景。★ IMG 元素不算背景图容器
                let bgEl = null, node = hitEl;
                while (node && node !== document.body) {
                    if (node.tagName === 'IMG') { node = node.parentElement; continue; }
                    try {
                        const bg = getComputedStyle(node).backgroundImage;
                        if (bg && bg !== 'none' && bg.includes('url(')) { bgEl = node; break; }
                    } catch (e) { }
                    if (node.querySelectorAll) {
                        const kids = node.querySelectorAll('*');
                        if (kids.length <= 800) {
                            for (const kid of kids) {
                                if (kid.tagName === 'IMG') continue;
                                try {
                                    const bg2 = getComputedStyle(kid).backgroundImage;
                                    if (bg2 && bg2 !== 'none' && bg2.includes('url(')) {
                                        const kr = kid.getBoundingClientRect();
                                        if (kr.width >= 80 && kr.height >= 80) { bgEl = kid; break; }
                                    }
                                } catch (e) { }
                            }
                            if (bgEl) break;
                        }
                    }
                    node = node.parentElement;
                }
                if (!bgEl) return { imgMode: 'img' };
                if (bgEl.tagName === 'IMG') return { imgMode: 'img' }; // 双保险
                const br = bgEl.getBoundingClientRect();
                if (br.width < 80 || br.height < 80) return { imgMode: 'img' };

                const itemSel = shortSel(bgEl);
                let card = null;
                node = bgEl.parentElement;
                while (node && node !== document.body) {
                    const r = node.getBoundingClientRect();
                    if (r.width < window.innerWidth * 0.9 && r.height < window.innerHeight * 0.9 &&
                        (node.querySelector('a') || node.querySelector('p'))) { card = node; break; }
                    node = node.parentElement;
                }
                let ok = false, count = 0;
                try { count = document.querySelectorAll(itemSel).length; ok = count > 0; } catch (e) { }
                return ok ? { itemSel, cardSel: card ? shortSel(card) : '', count, mode: 'background' } : { imgMode: 'img' };
            };

            const cleanupPicker = () => {
                blocker.removeEventListener('mousemove', move, true);
                blocker.removeEventListener('click', pick, true);
                document.removeEventListener('keydown', esc, true);
                blocker.remove();
                tips.remove();
                bar.remove();
            };

            const move = (e) => {
                // 暂时藏起遮罩，让 elementFromPoint 穿透到页面真实元素
                blocker.style.display = 'none';
                const el = deepElementFromPoint(e.clientX, e.clientY);
                blocker.style.display = 'block';
                if (!el) return;
                const d = deriveSelectors(el);
                if (!d || d.imgMode === 'img') {
                    tips.style.display = 'block';
                    tips.style.left = Math.min(e.clientX + 16, window.innerWidth - 440) + 'px';
                    tips.style.top = (e.clientY + 16) + 'px';
                    tips.textContent = '✓ 普通图片无需自定义规则（脚本已自动支持遮罩盖图场景），请点击背景图类卡片';
                    tips.dataset.item = '';
                    tips.dataset.card = '';
                    return;
                }
                tips.style.display = 'block';
                tips.style.left = Math.min(e.clientX + 16, window.innerWidth - 440) + 'px';
                tips.style.top = (e.clientY + 16) + 'px';
                tips.textContent = '图片容器: ' + d.itemSel + '（含图 ' + d.count + ' 张）' + (d.cardSel ? ' | 卡片: ' + d.cardSel : '');
                tips.dataset.item = d.itemSel;
                tips.dataset.card = d.cardSel || '';
            };

            const esc = (e) => { if (e.key === 'Escape') cleanupPicker(); };

            const pick = (e) => {
                const itemSel = tips.dataset.item, cardSel = tips.dataset.card;
                cleanupPicker();
                if (!itemSel) {
                    showToast('普通图片无需自定义规则，脚本已自动支持（仅背景图卡片需要规则）');
                    const ov = document.getElementById('izModalOverlay');
                    if (ov) {
                        ov.classList.add('anim-in');
                        ov.style.display = 'flex';
                        setTimeout(() => ov.classList.remove('anim-in'), 400);
                    }
                    return;
                }
                section.querySelector('#izRuleItem').value = itemSel;
                section.querySelector('#izRuleCard').value = cardSel;
                showSaveToast('已拾取：' + itemSel + '，确认后保存');
                const ov = document.getElementById('izModalOverlay');
                if (ov) {
                    ov.classList.add('anim-in');
                    ov.style.display = 'flex';
                    setTimeout(() => ov.classList.remove('anim-in'), 400);
                }
            };

            document.addEventListener('keydown', esc, true);
            blocker.addEventListener('mousemove', move, true);
            blocker.addEventListener('click', pick, true);
        });

        section.querySelector('#izRuleCancel').addEventListener('click', () => {
            form.style.display = 'none';
        });

        section.querySelector('#izRuleSave').addEventListener('click', () => {
            const itemSelector = section.querySelector('#izRuleItem').value.trim();
            if (!itemSelector) { showToast('请填写图片容器选择器'); return; }
            try { document.querySelector(itemSelector); } catch (e) { showToast('选择器语法有误，请检查'); return; }
            // 只允许背景图规则：校验目标元素（或其子元素）有 background-image
            let isBgSel = false;
            try {
                const els = document.querySelectorAll(itemSelector);
                for (const el of els) {
                    if ((getComputedStyle(el).backgroundImage || '').includes('url(')) { isBgSel = true; break; }
                    if (el.querySelector && [...el.querySelectorAll('*')].slice(0, 50).some(k => (getComputedStyle(k).backgroundImage || '').includes('url('))) {
                        isBgSel = true;
                        break;
                    }
                }
            } catch (e) { }
            if (!isBgSel) {
                showToast('该选择器未匹配到背景图元素。普通图片无需规则（脚本已自动支持）');
                return;
            }
            const rules = getCustomRules();
            const newRule = {
                id: 'r' + Date.now(),
                name: section.querySelector('#izRuleName').value.trim() || currentDomain,
                domains: section.querySelector('#izRuleDomains').value.trim() || currentDomain,
                imgMode: 'background',
                itemSelector,
                cardSelector: section.querySelector('#izRuleCard').value.trim(),
                pollInterval: 300,
                enabled: true
            };
            rules.push(newRule);
            saveCustomRules(rules);
            lastSavedRule = newRule;
            listEl.innerHTML = renderList();
            form.style.display = 'none';
            showSaveToast('规则已保存，刷新页面后生效');
        });

        listEl.addEventListener('click', (e) => {
            const item = e.target.closest('.iz-rule-item');
            if (!item) return;
            const rules = getCustomRules();
            const idx = rules.findIndex(r => r.id === item.dataset.id);
            if (idx < 0) return;
            if (e.target.classList.contains('iz-rule-del')) {
                rules.splice(idx, 1);
                saveCustomRules(rules);
                listEl.innerHTML = renderList();
                showSaveToast('规则已删除');
            } else if (e.target.classList.contains('iz-rule-copy')) {
                // 只导出这一条，用户可以直接贴到 Issue 或 rules/ 规则库；不含页面内容/截图。
                const payload = {
                    app: 'HoverVista',
                    kind: 'site-rule',
                    exportedAt: new Date().toISOString(),
                    rule: rules[idx]
                };
                copyText(JSON.stringify(payload, null, 2)).then(function (ok) {
                    showSaveToast(ok ? '规则已复制，可粘贴到 Issue 或规则库' : '复制失败，请手动复制');
                });
            } else if (e.target.classList.contains('iz-rule-enabled')) {
                rules[idx].enabled = e.target.checked;
                saveCustomRules(rules);
            }
        });
    }

    function createConfigPanel() {
        const overlay = document.createElement('div');
        overlay.id = 'izModalOverlay';
        // 无障碍：整层当模态对话框；焦点进入面板、关闭后回到原来的控件
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', '悬景设置');
        overlay.tabIndex = -1;
        overlay.style.outline = 'none';

        // ★ 数值参数一律「滑块 + 数字框」：
        //   滑块负责探索（区间可见、可拖着看效果），数字框负责精确输入（保持既有能力不丢）。
        //   zeroText / markText 用于在滑杆两端标出语义（如 0 = 不过滤、3000 = 跟随视口）。
        const sliderFill = (v, min, max) => {
            const p = max > min ? Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100)) : 0;
            return p.toFixed(2) + '%';
        };
        const renderParams = (defs) => defs.map(p => {
            const v = config[p.key];
            return `
            <div class="iz-param-item" data-mod-key="${p.key}">
                <label>${p.label}<span class="iz-tip-icon" data-tip="${p.tip}">?</span></label>
                <div class="iz-slider-row" data-param="${p.key}">
                    <input type="range" class="iz-slider" data-param="${p.key}"
                           min="${p.min}" max="${p.max}" step="${Math.min(Number(p.step) || 1, 1)}" value="${v}"
                           style="--fill:${sliderFill(v, p.min, p.max)}"/>
                    <input type="number" class="iz-param-input iz-param-num" data-param="${p.key}"
                           value="${v}" min="${p.min}" max="${p.max}" step="${p.step}"/>
                    <span class="iz-unit">${p.unit}</span>
                </div>
                ${(p.zeroText || p.markText) ? `<div class="iz-slider-scale"><span>${p.zeroText || ''}</span><span>${p.markText || ''}</span></div>` : ''}
            </div>`;
        }).join('');

        // ★ 分段控件：2–4 个选项时替代下拉框（选项一眼看全、一次点中）
        //   cur 可显式指定选中值（用于「预览尺寸」这种不直接对应 config 字段的派生状态）
        const renderSeg = (key, opts, cur) => {
            const active = (cur === undefined) ? config[key] : cur;
            return `
            <div class="iz-seg" data-seg="${key}">
                ${opts.map(o => `<button type="button" data-val="${o.v}" class="${String(active) === String(o.v) ? 'on' : ''}">${o.t}</button>`).join('')}
            </div>`;
        };

        // ★ 预览尺寸档位：每档画一个「视口框 + 按比例缩放的方块」，
        //   方块大小直接表达「大图能有多大」，比四个文字按钮直观得多。
        //   （用字符串拼接而非模板字符串，避免与外层 innerHTML 的反引号冲突）
        const sizeStepHtml = SIZE_STEPS.map((s, i) => {
            // 用「宽度比例」而非 min(宽比,高比)：预览区高度总是宽度的 0.6–0.8 倍，
            // 取 min 会让方块尺寸实际由高度决定，四档被压成 27/40/60/100，差异不明显。
            // 改用宽度比例后是 33/53/80/100，档位差距一眼可辨。
            const pct = Math.round((s.w / 3000) * 100);
            const bw = Math.max(28, pct);
            const bh = Math.max(26, Math.round(pct * 0.85));
            const on = sizeStepIndex() === i ? ' on' : '';
            return '<button type="button" class="izn-size' + on + '" data-val="' + i + '">'
                + '<span class="sz-view"><span class="sz-box" style="--s:' + bw + '%;--sh:' + bh + '%"></span></span>'
                + '<span class="sz-name">' + s.name + '</span></button>';
        }).join('');

        // 通用参数按语义拆分到不同分区（每项仍是同一个 config 字段）
        const DISPLAY_SIZE_DEFS = COMMON_PARAM_DEFS.filter(p => p.key === 'maxWidth' || p.key === 'maxHeight');
        const TRIGGER_BASIC_DEFS = COMMON_PARAM_DEFS.filter(p => p.key === 'delay' || p.key === 'minOriginalSize');
        const SCROLL_DEFS = COMMON_PARAM_DEFS.filter(p => p.key === 'scrollSpeed');
        function buildPanelHTML() { return `
            <div id="izConfigPanel">
                <div class="izn-top">
                    <div class="izn-brand">
                        <div class="izn-mark" aria-hidden="true"><svg viewBox="0 0 120 120" fill="none" aria-hidden="true"><rect x="16" y="18" width="88" height="84" rx="28" fill="currentColor" fill-opacity=".10" stroke="currentColor" stroke-width="5"/><path d="M28 34v-6h6M92 34v-6h-6M28 86v6h6M92 86v6h-6" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle class="eye" cx="46" cy="60" r="6" fill="currentColor"/><circle class="eye" cx="74" cy="60" r="6" fill="currentColor"/><path d="M53 74q7 6 14 0" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="33" cy="71" r="5.2" fill="#F0A9A0" fill-opacity=".55"/><circle cx="87" cy="71" r="5.2" fill="#F0A9A0" fill-opacity=".55"/></svg></div>
                        <div class="izn-name">悬景<em>HoverVista</em></div>
                    </div>
                    <div class="izn-scope" title="面板中除标注「所有网站」的项外，全部只作用于当前网站"><span class="izn-sd"></span>当前网站&nbsp;<b>${currentDomain}</b></div>
                    <div class="izn-saved">改动已自动保存</div>
                    <button class="iz-close-btn" id="izCloseBtn" title="关闭 (ESC)" style="margin-left:0">✕</button>
                </div>
                <div class="izn-body">
                    <nav class="izn-nav" id="iznNav">
                        <div class="izn-nav-group">概览</div>
                        <button class="izn-nav-item on" data-view="overview"><span>◉</span>总览与诊断</button>
                        <div class="izn-nav-group">外观</div>
                        <button class="izn-nav-item" data-view="display"><span>▣</span>显示与样式</button>
                        <div class="izn-nav-group">行为</div>
                        <button class="izn-nav-item" data-view="trigger"><span>⌁</span>触发与交互</button>
                        <button class="izn-nav-item" data-view="fixed"><span>⤢</span>固定模式参数<span class="izn-tag">5</span></button>
                        <button class="izn-nav-item" data-view="keys"><span>⌨</span>键位<span class="izn-tag">16</span></button>
                        <div class="izn-nav-group">规则与数据</div>
                        <button class="izn-nav-item" data-view="rules"><span>⇄</span>图片规则</button>
                        <button class="izn-nav-item" data-view="sitefit"><span>◎</span>站点适配</button>
                        <button class="izn-nav-item" data-view="history"><span>◷</span>历史记录<span class="izn-tag" id="iznHistTag"></span></button>
                    </nav>
                    <main class="izn-content" id="iznContent">

                        <!-- ① 总览与诊断 -->
                        <section class="izn-view on" data-view="overview">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">总览与诊断</div>
                                <p class="izn-vsub">先看这里：本站是否生效、规则命中情况，以及最常见的几个问题该去哪里调。</p>
                                <div class="izn-buddy" aria-hidden="true">
                                    <div class="izn-buddy-tip">今天也在帮你盯图～</div>
                                    <svg class="izn-buddy-face" viewBox="0 0 120 120" fill="none" aria-hidden="true"><rect x="16" y="18" width="88" height="84" rx="28" fill="currentColor" fill-opacity=".10" stroke="currentColor" stroke-width="5"/><path d="M28 34v-6h6M92 34v-6h-6M28 86v6h6M92 86v6h-6" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle class="eye" cx="46" cy="60" r="6" fill="currentColor"/><circle class="eye" cx="74" cy="60" r="6" fill="currentColor"/><path d="M53 74q7 6 14 0" stroke="currentColor" stroke-width="5" stroke-linecap="round"/><circle cx="33" cy="71" r="5.2" fill="#F0A9A0" fill-opacity=".55"/><circle cx="87" cy="71" r="5.2" fill="#F0A9A0" fill-opacity=".55"/></svg>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>当前网站状态</b><span class="izn-hint">只作用于 ${currentDomain}</span></div>
                                <div class="iz-switch-grid iz-grid-one">
                                    <div class="iz-switch-card" id="iznMasterWrap" role="switch" tabindex="0" aria-checked="true">
                                        <div class="iz-toggle" id="iznMasterToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">启用图片放大</div><div class="iz-switch-sub">关闭后本网站的悬停放大与视频预览全部停用（其它网站不受影响）。等效于点击页面上的控制球。</div></div>
                                        <div class="iz-master-hotkey">
                                            <span class="iz-mh-label">快捷键</span>
                                            <button type="button" class="iz-key-cap" id="izMasterKeyBtn">${escapeHtml(displayKeyName(masterHotkey.key))}</button>
                                            <span class="iz-mh-note">按一下切换本站开关（默认 g，可改绑；输入框内无效）</span>
                                        </div>
                                    </div>
                                    <div class="iz-exclusion-box" style="padding:9px 10px;">
                                        <div class="iz-status-row">
                                            <div class="iz-status-text"><span class="iz-dot on" id="izHpDot"></span><span id="izHpText">当前主页已启用图片放大</span><span class="iz-badge">仅主页</span></div>
                                            <button class="iz-btn-sm warning" id="izHpToggleBtn">禁用主页图片放大</button>
                                        </div>
                                        <div class="iz-exclusion-note">站首页通常图片密集、容易误触发；开启后只关首页，内容子页面照常生效。</div>
                                    </div>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>触发方式</b><span class="izn-hint" id="izHoldCount">悬停触发</span></div>
                                <div class="iz-switch-card" id="izHoldWrap" role="switch" tabindex="0" aria-checked="${holdTrigger.enabled ? 'true' : 'false'}">
                                    <div class="iz-toggle ${holdTrigger.enabled ? 'active' : ''}" id="izHoldToggle"><div class="iz-knob"></div></div>
                                    <div class="iz-switch-text"><div class="iz-switch-title">按一下键才触发放大 / 视频预览</div><div class="iz-switch-sub">开启后默认不触发。按一下触发键给一次「可放大」信号：移到图片上即弹出，移开鼠标收回；许可用完，下次再看要再按一下。</div></div>
                                </div>
                                <div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                                    <span style="font-size:12px;color:var(--iz-tx);">触发键</span>
                                    <button type="button" class="iz-key-cap" id="izHoldKeyBtn">${escapeHtml(displayKeyName(holdTrigger.key))}</button>
                                    <span style="font-size:11px;color:var(--iz-tx-muted);">点键帽后按新键即可改绑（支持 Ctrl / Shift / Alt / ⌘ 等修饰键）</span>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>规则与数据概况</b></div>
                                <div class="izn-grid2">
                                    <div class="izn-status"><span class="izn-sd"></span><div class="flex">我的规则 <b id="iznRuleSummary">0 条</b><div class="note">云端规则包与本站命中情况见「图片规则」</div></div><button class="iz-btn-sm" data-izn-go="rules">管理</button></div>
                                    <div class="izn-status"><span class="izn-sd"></span><div class="flex">云端规则包 <b id="iznPackSummary">读取中</b><div class="note">签名校验状态与更新入口在「图片规则」</div></div><button class="iz-btn-sm" data-izn-go="rules">更新</button></div>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>界面语言</b><span class="izn-hint">只影响显示文案</span></div>
                                <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
                                    <div class="iz-seg" id="izLangSeg" data-seg="lang">
                                        <button type="button" data-val="auto">跟随浏览器</button>
                                        <button type="button" data-val="zh">中文</button>
                                        <button type="button" data-val="en">English</button>
                                    </div>
                                    <span style="font-size:11.5px;color:var(--iz-tx-muted);">属全局设置，所有网站共用。</span>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>遇到问题？</b><span class="izn-hint">点一下直达对应设置</span></div>
                                <div class="izn-diag">
                                    <button data-izn-go="sitefit"><span class="q">图悬停没反应</span><span class="a">页面遮罩挡住了鼠标 → <b>站点适配</b>加一条容器规则</span></button>
                                    <button data-izn-go="display"><span class="q">大图太小 / 太大</span><span class="a">换放大模式或调最大宽高 → <b>显示与样式</b></span></button>
                                    <button data-izn-go="rules"><span class="q">图片不够清晰</span><span class="a">本站有没有更大的图？→ 在 <b>图片规则</b> 里「点图选图」试试</span></button>
                                </div>
                            </div>
                        </section>

                        <!-- ② 显示与样式 -->
                        <section class="izn-view" data-view="display">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">显示与样式</div>
                                <p class="izn-vsub">决定大图「多大、出现在哪、长什么样」。</p>
                            </div>

                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>放大模式</b><span class="izn-hint">方块宽度 = 大图宽度</span></div>
                                <div class="izn-mode-grid" id="iznZoomModes">
                                    <button type="button" class="izn-mode on" data-mode="adaptive">
                                        <span class="izn-mode-badge">推荐</span>
                                        <div class="izn-mode-vis">
                                            <span class="mv-frame" style="--g:40"></span>
                                            <span class="mv-frame" style="--g:62"></span>
                                            <span class="mv-frame" style="--g:84"></span>
                                        </div>
                                        <span class="pn">智能自适应</span>
                                        <span class="pd">尺寸按每张图自动算，尽量用满屏幕</span>
                                        <span class="izn-mode-tagline">每张图不一样</span>
                                    </button>
                                    <button type="button" class="izn-mode" data-mode="fixed">
                                        <div class="izn-mode-vis">
                                            <span class="mv-frame" style="--g:62"></span>
                                            <span class="mv-frame" style="--g:62"></span>
                                            <span class="mv-frame" style="--g:62"></span>
                                        </div>
                                        <span class="pn">固定倍数</span>
                                        <span class="pd">始终按你设的倍率，超出屏幕也不缩</span>
                                        <span class="izn-mode-tagline">每张图都一样</span>
                                    </button>
                                </div>
                            </div>

                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>大图能有多大</b><span class="izn-hint">方块大小就是大图大小</span></div>
                                <div class="izn-size-grid" id="iznSizeSteps">${sizeStepHtml}</div>
                                <div id="iznSizeNote" hidden style="margin-top:9px;padding:8px 10px;border-radius:9px;background:var(--iz-blue-tint);font-size:12px;line-height:1.65;color:var(--iz-tx-2)">固定倍数按你设的倍率出图，可能超出屏幕；这些档位只在「智能自适应」下生效。</div>
                                <details class="iz-adv">
                                    <summary>高级：分别设置宽高</summary>
                                    <div class="izn-grid2" style="margin-top:10px">${renderParams(DISPLAY_SIZE_DEFS)}</div>
                                </details>
                            </div>

                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>大图出现在哪</b><span class="izn-hint">看动画对比</span></div>
                                <div class="izn-place-grid" id="iznPlaces">
                                    <button type="button" class="izn-place on" data-place="center">
                                        <div class="izn-demo" data-demo="center"><div class="d-thumb"></div><div class="d-preview"></div></div>
                                        <span class="pn">屏幕居中</span><span class="pd">位置稳定，每次都一样</span>
                                    </button>
                                    <button type="button" class="izn-place" data-place="around">
                                        <div class="izn-demo" data-demo="around"><div class="d-thumb"></div><div class="d-preview"></div></div>
                                        <span class="pn">原图周围</span><span class="pd">不挡住你正在看的那张图</span>
                                    </button>
                                </div>
                            </div>

                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>出现方式</b><span class="izn-hint">看动画对比</span></div>
                                <div class="izn-place-grid izn-place-grid--3" id="iznTransitions">
                                    <button type="button" class="izn-place on" data-fx="dock">
                                        <div class="izn-demo" data-demo="fx-dock"><div class="d-thumb"></div><div class="d-preview"></div></div>
                                        <span class="pn">从原图弹出</span><span class="pd">整块从原图位置长出来，滑到预览位置</span>
                                    </button>
                                    <button type="button" class="izn-place" data-fx="spotlight">
                                        <div class="izn-demo" data-demo="fx-spotlight"><div class="d-thumb"></div><div class="d-preview"></div></div>
                                        <span class="pn">从原图绽开</span><span class="pd">在原图位置用光圈向外扩散</span>
                                    </button>
                                    <button type="button" class="izn-place" data-fx="fade">
                                        <div class="izn-demo" data-demo="fx-fade"><div class="d-thumb"></div><div class="d-preview"></div></div>
                                        <span class="pn">直接淡入</span><span class="pd">最快，没有任何位移</span>
                                    </button>
                                </div>
                                <div style="padding:2px 2px 0;font-size:11.5px;color:var(--iz-tx-faint)">系统开启「减少动态效果」时会自动降级为直接淡入。</div>
                            </div>

                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>外观</b></div>
                                <div class="iz-switch-grid iz-grid-one">
                                    <div class="iz-switch-card" id="izImageInfoWrap" role="switch" tabindex="0" aria-checked="${config.showImageInfo ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.showImageInfo ? 'active' : ''}" id="izImageInfoToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">显示图片信息栏</div><div class="iz-switch-sub">在大图下方显示尺寸、格式、来源和图说。</div></div>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <!-- ③ 触发与交互 -->
                        <section class="izn-view" data-view="trigger">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">触发与交互</div>
                                <p class="izn-vsub">什么时候弹出、怎么操作它，以及和页面点击放大的相处方式。</p>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>触发方式</b><span class="izn-hint" id="izHold2Count">悬停触发</span></div>
                                <div class="iz-switch-card" id="izHold2Wrap" role="switch" tabindex="0" aria-checked="${holdTrigger.enabled ? 'true' : 'false'}">
                                    <div class="iz-toggle ${holdTrigger.enabled ? 'active' : ''}" id="izHold2Toggle"><div class="iz-knob"></div></div>
                                    <div class="iz-switch-text"><div class="iz-switch-title">按一下键才触发放大 / 视频预览</div><div class="iz-switch-sub">开启后默认不触发。按一下触发键给一次「可放大」信号：移到图片上即弹出，移开鼠标收回；许可用完，下次再看要再按一下。</div></div>
                                </div>
                                <div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
                                    <span style="font-size:12px;color:var(--iz-tx);">触发键</span>
                                    <button type="button" class="iz-key-cap" id="izHold2KeyBtn">${escapeHtml(displayKeyName(holdTrigger.key))}</button>
                                    <span style="font-size:11px;color:var(--iz-tx-muted);">点键帽后按新键即可改绑（支持 Ctrl / Shift / Alt / ⌘ 等修饰键）</span>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>触发时机</b></div>
                                <div class="iz-param-grid" style="margin-bottom:10px;grid-template-columns:1fr">${renderParams(TRIGGER_BASIC_DEFS)}</div>
                                <div class="iz-switch-grid">
                                    <div class="iz-switch-card" id="izConflictWrap" role="switch" tabindex="0" aria-checked="${config.avoidClickConflict ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.avoidClickConflict ? 'active' : ''}" id="izConflictToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">避开「点一下才放大」的网站</div><div class="iz-switch-sub">自动识别这类站点，避免重复触发。</div></div>
                                    </div>
                                    <div class="iz-switch-card" id="izBlurDismissWrap" role="switch" tabindex="0" aria-checked="${config.blurDismiss ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.blurDismiss ? 'active' : ''}" id="izBlurDismissToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">切到别的应用时自动收起</div><div class="iz-switch-sub">关掉后，切换应用时预览会保留。</div></div>
                                    </div>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>滚轮与视频</b></div>
                                <div class="iz-param-grid" style="margin-bottom:10px;grid-template-columns:1fr">${renderParams(SCROLL_DEFS)}</div>
                                <div class="iz-switch-grid">
                                    <div class="iz-switch-card" id="izWheelZoomWrap" role="switch" tabindex="0" aria-checked="${config.wheelZoom ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.wheelZoom ? 'active' : ''}" id="izWheelZoomToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">滚轮放大缩小</div><div class="iz-switch-sub">关掉后，滚轮恢复为上下平移；按住 Shift 滚轮可左右平移。</div></div>
                                    </div>
                                    <div class="iz-switch-card" id="izVideoHoverWrap" role="switch" tabindex="0" aria-checked="${config.videoHoverPreview ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.videoHoverPreview ? 'active' : ''}" id="izVideoHoverToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">悬停视频时预览播放</div><div class="iz-switch-sub">悬停视频卡片时静音浮出播放，按 Esc 关闭。</div></div>
                                    </div>
                                    <div class="iz-switch-card" id="izGalleryPreloadWrap" role="switch" tabindex="0" aria-checked="${config.galleryPreload ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.galleryPreload ? 'active' : ''}" id="izGalleryPreloadToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">图集邻图预加载</div><div class="iz-switch-sub">翻页前先预热前后张，翻起来更顺；省流量模式与 2G 网络会自动跳过。</div></div>
                                    </div>
                                    <div class="iz-switch-card" id="izBiliWrap" role="switch" tabindex="0" aria-checked="${bilibiliVolumeModule.isEnabled ? 'true' : 'false'}">
                                        <div class="iz-toggle ${bilibiliVolumeModule.isEnabled ? 'active' : ''}" id="izBiliToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">B站全屏音量修正</div><div class="iz-switch-sub">B站全屏时如果滚轮调不了音量，开启这项即可。</div></div>
                                    </div>
                                </div>
                            </div>
                            <div class="izn-sect">
                                <div class="izn-sect-h"><b>预览画质</b></div>
                                <div class="iz-switch-grid">
                                    <div class="iz-switch-card" id="izCropBlackWrap" role="switch" tabindex="0" aria-checked="${config.autoCropBlackBars ? 'true' : 'false'}">
                                        <div class="iz-toggle ${config.autoCropBlackBars ? 'active' : ''}" id="izCropBlackToggle"><div class="iz-knob"></div></div>
                                        <div class="iz-switch-text"><div class="iz-switch-title">自动裁掉图片四周的纯黑边</div><div class="iz-switch-sub">只认「整行整列都是纯黑」的边；暗色照片、夜景不会被裁。</div></div>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <!-- ④ 固定模式参数 -->
                        <section class="izn-view" data-view="fixed">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">固定模式参数</div>
                                <p class="izn-vsub" id="izModeBadge">这些设置只在「固定倍数」模式下生效</p>
                            </div>
                            <div class="izn-lock" id="iznFixedLock" hidden>
                                <span>⚠︎</span>
                                <div class="flex">当前是<b>智能自适应</b>模式，下面 5 项不生效。</div>
                                <button class="iz-btn-sm primary" id="iznToFixedBtn">切到固定倍数</button>
                            </div>
                            <div class="izn-locked" id="iznFixedCard">
                                <div class="iz-param-grid" style="grid-template-columns:1fr">${renderParams(FIXED_PARAM_DEFS)}</div>
                                <div class="izn-fixed-note">倍率按图片在当前页面的显示大小算；同一张图在缩略图页和大图页，放大结果会不一样。</div>
                            </div>
                        </section>

                        <!-- ⑤ 键位 -->
                        <section class="izn-view" data-view="keys">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">键位</div>
                                <p class="izn-vsub">只在预览显示时生效。<b>键位对所有网站通用</b>，改一次到处都是这套键。</p>
                            </div>
                            <div class="izn-sect">
                                <div class="iz-collapse-header" id="izKeymapHeader" role="button" tabindex="0" aria-expanded="false" style="border-bottom:0">
                                    <div>
                                        <div class="iz-left"><span class="iz-arrow open" id="izKeymapArrow">▶</span><span class="iz-header-name">快捷键</span><span class="iz-count">16 项</span></div>
                                        <div class="iz-collapse-description">点右侧键帽再按新键即可改绑；按到已占用的键时，原动作自动让出</div>
                                    </div>
                                    <span style="font-size:12px;color:var(--iz-tx-muted);text-align:right;max-width:150px;" id="izKeymapHint">点击收起</span>
                                </div>
                                <div class="iz-collapse-body open" id="izKeymapBody">
                                    <div class="iz-keymap-grid" id="izKeymapGrid"></div>
                                    <div style="margin-top:10px;display:flex;gap:8px;align-items:center;">
                                        <button class="iz-btn-sm" id="izKeymapResetBtn">↩ 恢复默认键位</button>
                                        <span style="font-size:11px;color:var(--iz-tx-muted);">键位对所有网站通用</span>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <!-- ⑥ 图片规则 -->
                        <section class="izn-view" data-view="rules">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">换图规则</div>
                                <p class="izn-vsub">从上到下依次生效：① 我的规则 → ② 云端规则包 → ③ 内置兜底。</p>
                            </div>
                            <div class="izn-sect">
                                <div class="iz-collapse-header" id="izUrlRuleHeader" role="button" tabindex="0" aria-expanded="true" style="border-bottom:0">
                                    <div>
                                        <div class="iz-left"><span class="iz-arrow open" id="izUrlRuleArrow">▶</span><span class="iz-header-name">规则明细</span><span class="iz-count" id="izRuleCount">读取中</span></div>
                                        <div class="iz-collapse-description">① 我的规则（优先）→ ② 云端规则包 → ③ 内置兜底</div>
                                    </div>
                                    <span style="font-size:12px;color:var(--iz-tx-muted);text-align:right;max-width:150px;" id="izUrlRuleHint">点击收起</span>
                                </div>
                                <div class="iz-collapse-body open" id="izUrlRuleBody">
                                    <div class="iz-exclusion-box" style="padding:9px 10px;margin-bottom:12px;">
                                        <div class="iz-status-row">
                                            <div class="iz-status-text"><span class="iz-dot on" id="izUrlRuleDot"></span><span id="izUrlRuleStatus">读取中…</span></div>
                                        </div>
                                        <div class="iz-exclusion-note" id="izUrlRuleNote"></div>
                                    </div>
                                    <div class="iz-exclusion-box" style="padding:10px 12px;margin-bottom:12px;">
                                        <div style="font-size:13px;font-weight:600;color:var(--iz-tx-2);margin-bottom:4px;">帮我找大图</div>
                                        <div style="font-size:12px;color:var(--iz-tx-muted);line-height:1.6;margin-bottom:8px;">图片看不清？点「点图选图」后，直接在网页上点那张图就行。</div>
                                        <div style="display:flex;gap:8px;margin-bottom:8px;">
                                            <button id="izUrlPickBtn" class="iz-btn-sm primary" style="flex:1;">点图选图</button>
                                            <button id="izUrlAutoBtn" class="iz-btn-sm" style="flex:1;background-color:var(--iz-bg-5);color:var(--iz-tx-2);">分析这个地址</button>
                                        </div>
                                        <input id="izUrlAutoIn" type="text" class="iz-rule-input" placeholder="（可选）粘贴图片地址…">
                                        <div id="izUrlAutoOut" style="margin-top:10px;"></div>
                                    </div>
                                    <div style="font-size:13px;font-weight:600;color:var(--iz-tx-2);margin-bottom:2px;"><span class="iz-badge accent" style="margin-right:6px;">1</span>我的规则 <span class="iz-badge accent">优先</span> <span id="izUrlRuleCount" style="font-size:11px;font-weight:400;color:var(--iz-tx-muted);"></span></div>
                                    <div style="font-size:12px;color:var(--iz-tx-muted);line-height:1.6;margin-bottom:8px;">这里加的规则会盖过云端和内置规则。</div>
                                    <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
                                        <span style="font-size:12px;color:var(--iz-tx-2);flex-shrink:0;">生效范围</span>
                                        <div class="iz-seg" id="izUrlScope" data-seg="urlScope">
                                            <button type="button" data-val="site" class="on">只在当前网站</button>
                                            <button type="button" data-val="global">所有网站</button>
                                        </div>
                                    </div>
                                    <div id="izUrlRuleList"></div>
                                    <div style="display:flex;align-items:center;gap:8px;margin-top:10px;flex-wrap:wrap;">
                                        <button id="izUrlRuleImportBtn" class="iz-btn-sm">导入本地规则包</button>
                                        <span style="font-size:11px;color:var(--iz-tx-muted);line-height:1.5;">只读本地 JSON；不联网、不订阅、不自动更新；请遵守站点条款</span>
                                    </div>
                                    <input type="file" id="izUrlRuleImportInput" accept="application/json,.json" style="display:none">
                                    <details style="margin-top:12px;">
                                        <summary style="font-size:12px;color:var(--iz-tx-muted);cursor:pointer;user-select:none;">高级：手写匹配规则 / 导出</summary>
                                        <div style="margin-top:10px;padding:12px;background:var(--iz-bg-3);border-radius:var(--iz-r-md);">
                                            <div class="iz-param-item" style="margin-bottom:10px;"><label>处理时机</label>
                                                <div class="iz-seg" id="izUrlPhase" data-seg="urlPhase">
                                                    <button type="button" data-val="hd" class="on">找更大的图</button>
                                                    <button type="button" data-val="clean">清理图片地址</button>
                                                </div>
                                            </div>
                                            <div class="iz-param-item" style="margin-bottom:10px;"><label>匹配规则</label><input id="izUrlPattern" type="text" class="iz-rule-input" placeholder="如：_\d+x\d+\.(jpg|png)"></div>
                                            <div class="iz-param-item" style="margin-bottom:10px;"><label>替换成</label><input id="izUrlReplace" type="text" class="iz-rule-input" placeholder="如：.$1　（$1 $2 代表匹配到的内容）"></div>
                                            <div class="iz-param-item" style="margin-bottom:10px;"><label>备注</label><input id="izUrlLabel" type="text" class="iz-rule-input" placeholder="例：本站缩略图后缀"></div>
                                            <details style="margin-bottom:10px;">
                                                <summary style="font-size:11.5px;color:var(--iz-tx-muted);cursor:pointer;user-select:none;">匹配选项（一般不用改）</summary>
                                                <div class="iz-param-item" style="margin-top:8px;"><label>flags</label><input id="izUrlFlags" type="text" class="iz-rule-input" placeholder="i 或 g，留空即可"></div>
                                            </details>
                                            <div style="display:flex;gap:10px;justify-content:flex-end;">
                                                <button id="izUrlRuleSave" class="iz-btn-sm primary">保存规则</button>
                                            </div>
                                            <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;">
                                                <button id="izUrlRuleShare" class="iz-btn-sm">导出为可提交的规则包片段</button>
                                                <button id="izUrlRuleFeedback" class="iz-btn-sm" style="background-color:var(--iz-bg-5);color:var(--iz-tx-2);">提交给官方（自动填好内容）</button>
                                            </div>
                                        </div>
                                    </details>
                                    <div style="margin-top:14px;padding:12px;background:var(--iz-bg-3);border-radius:var(--iz-r-md);border:1.5px solid var(--iz-bd-2);">
                                        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px;">
                                            <span class="iz-badge accent" style="margin-right:2px;">2</span>
                                            <span style="font-size:13px;font-weight:600;color:var(--iz-tx-2);">云端规则包</span>
                                            <span class="iz-badge" id="izPackBadge">读取中</span>
                                        </div>
                                        <div style="font-size:12px;color:var(--iz-tx-muted);line-height:1.6;margin-bottom:8px;">按站点下发，不能直接改；某个站不合适，就用上面的「我的规则」盖住它。</div>
                                        <div class="iz-switch-grid" style="margin-bottom:8px">
                                            <div class="iz-switch-card" id="izPackAutoWrap" role="switch" tabindex="0" aria-checked="${config.rulePackAuto ? 'true' : 'false'}">
                                                <div class="iz-toggle ${config.rulePackAuto ? 'active' : ''}" id="izPackAutoToggle"><div class="iz-knob"></div></div>
                                                <div class="iz-switch-text"><div class="iz-switch-title">自动更新</div><div class="iz-switch-sub">本地缓存优先；本站没取到规则或超过一天未校验时才后台重探。</div></div>
                                            </div>
                                            <div class="iz-switch-card" id="izPackPinWrap" role="switch" tabindex="0" aria-checked="false">
                                                <div class="iz-toggle" id="izPackPinToggle"><div class="iz-knob"></div></div>
                                                <div class="iz-switch-text"><div class="iz-switch-title">固定当前版本</div><div class="iz-switch-sub">停在当前版本，不再自动升级；点「立即更新」即解除。</div></div>
                                            </div>
                                        </div>
                                        <div class="iz-exclusion-box" style="padding:9px 10px;">
                                            <div class="iz-status-row">
                                                <div class="iz-status-text"><span class="iz-dot on" id="izPackDot"></span><span id="izPackStatus">读取中…</span></div>
                                            </div>
                                            <div class="iz-exclusion-note" id="izPackNote">规则包只提供「正则 → 替换」的数据，不执行任何代码。</div>
                                            <div class="iz-exclusion-note" id="izPackHigh" style="display:none"></div>
                                        </div>
                                        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
                                            <button class="iz-btn-sm" id="izPackUpdateBtn">↻ 立即更新</button>
                                            <button class="iz-btn-sm" id="izPackRollbackBtn">↩ 回滚上一版</button>
                                        </div>
                                    </div>
                                    <div style="margin-top:10px;padding:10px 12px;background:var(--iz-bg-3);border-radius:var(--iz-r-md);border:1.5px solid var(--iz-bd-2);">
                                        <div style="display:flex;align-items:center;gap:8px;">
                                            <span class="iz-badge accent" style="margin-right:2px;">3</span>
                                            <span style="font-size:13px;font-weight:600;color:var(--iz-tx-2);">内置兜底规则</span>
                                            <span class="iz-count" id="izBuiltinCount"></span>
                                        </div>
                                        <div style="font-size:12px;color:var(--iz-tx-muted);line-height:1.6;margin-top:4px;">脚本自带的通用规则，始终生效。</div>
                                    </div>
                                </div>
                            </div>
                        </section>

                        <!-- ⑦ 站点适配 -->
                        <section class="izn-view" data-view="sitefit">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">站点适配</div>
                                <p class="izn-vsub">页面用遮罩挡住鼠标、或图片是背景图时，在这里把真正的图片容器告诉脚本。</p>
                            </div>
                            <div class="izn-sect">
                                <div id="izSiteFitMount"></div>
                            </div>
                        </section>

                        <!-- ⑧ 历史记录 -->
                        <section class="izn-view" data-view="history">
                            <div class="izn-vhead">
                                <div class="izn-vtitle">历史记录</div>
                                <p class="izn-vsub">最近悬停看过的图片，最多 60 条，只保存在本机。</p>
                            </div>
                            <div class="izn-sect">
                                <div class="iz-collapse-header" id="izHistoryHeader" role="button" tabindex="0" aria-expanded="true" style="border-bottom:0">
                                    <div>
                                        <div class="iz-left"><span class="iz-arrow open" id="izHistoryArrow">▶</span><span class="iz-header-name">最近看过</span><span class="iz-count" id="izHistoryCount"></span></div>
                                        <div class="iz-collapse-description">可回看 / 打开原图 / 复制地址；只保存在本机</div>
                                    </div>
                                    <span style="font-size:12px;color:var(--iz-tx-muted);text-align:right;max-width:150px;" id="izHistoryHint">点击收起</span>
                                </div>
                                <div class="iz-collapse-body open" id="izHistoryBody">
                                    <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px;">
                                        <div class="iz-seg" id="izHistoryView" data-seg="historyView">
                                            <button type="button" data-val="list" class="on">列表</button>
                                            <button type="button" data-val="gallery">画廊</button>
                                        </div>
                                        <button class="iz-btn-sm" id="izHistoryClearBtn">清空历史</button>
                                    </div>
                                    <div id="izHistoryList"></div>
                                </div>
                            </div>
                        </section>

                    </main>
                </div>
                <div class="iz-panel-footer">
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <button class="iz-btn-ghost" id="izHelpBtn">📘 使用说明</button>
                        <button class="iz-btn-ghost" id="izChangelogBtn">📋 更新说明</button>
                        <button class="iz-btn-ghost" id="izDiagBtn" title="把版本、浏览器、本站状态与规则包情况复制成一段文字，反馈问题时直接粘贴">🩺 复制诊断信息</button>
                        <button class="iz-btn-ghost" id="izFeedbackBtn">🐞 反馈问题</button>
                    </div>
                    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                        <button class="iz-btn-ghost" id="izExportBtn" title="把全部站点配置与自定义规则导出为 JSON 文件">💾 导出</button>
                        <button class="iz-btn-ghost" id="izImportBtn" title="从之前导出的 JSON 文件恢复配置">📥 导入</button>
                        <button class="iz-btn-ghost iz-btn-danger-ghost" id="izResetBtn" title="只重置当前网站的设置，其它网站不受影响">↺ 恢复本站默认</button>
                        <button class="iz-btn-primary-solid" id="izSaveBtn">完成</button>
                    </div>
                </div>
                <input type="file" id="izImportInput" accept="application/json,.json" style="display:none">
            </div>
`;
        }
        overlay.innerHTML = buildPanelHTML();

        // 底栏按钮统一成纯文字胶囊：去掉彩色 emoji，避免和整体界面抢色（文案与 i18n 同步去前缀）
        overlay.querySelectorAll('.iz-panel-footer button').forEach(function (b) {
            const t = (b.textContent || '').replace(/^[^\u4e00-\u9fa5A-Za-z]+/, '').trim();
            if (t) b.textContent = t;
        });

        // 每个分页页头都有一只小脸：从总览克隆，按页换一句话（右侧不再单独留表情栏）
        (function () {
            const tips = {
                overview: '今天也在帮你盯图～', display: '大图大小我来把关', trigger: '想让它什么时候冒出来？',
                fixed: '固定模式的尺子在这', keys: '键盘我都记着', rules: '先看我的规则再兜底',
                sitefit: '这个站我熟', history: '我都记在小本本上'
            };
            const base = overlay.querySelector('.izn-view[data-view="overview"] .izn-buddy');
            if (!base) return;
            overlay.querySelectorAll('.izn-view').forEach(function (view) {
                const key = view.getAttribute('data-view');
                if (!tips[key]) return;
                let buddy = view.querySelector('.izn-buddy');
                if (!buddy) {
                    const head = view.querySelector('.izn-vhead');
                    if (!head) return;
                    buddy = base.cloneNode(true);
                    head.appendChild(buddy);
                }
                const tip = buddy.querySelector('.izn-buddy-tip');
                if (tip) tip.textContent = tips[key];
            });
        })();

        document.body.appendChild(overlay);
        applyI18nDeep(overlay);      // 英文界面：首屏文案就地翻译
        i18nWatch(overlay);          // 之后动态渲染的节点（切分区、刷新列表、提示）持续补齐
        bindWheelTrap(overlay);
        injectCustomRulesSection(overlay);

        const $ = (id) => overlay.querySelector('#' + id);
        const conflictToggle = $('izConflictToggle');
        const modeBadge = $('izModeBadge');
        const biliToggle = $('izBiliToggle');
        // 面板级 document/window 监听统一由它管理：overlay 被移除（导入配置后整块重建）时一次性注销，避免重复叠加
        const panelAbort = new AbortController();

        // ==== 供模板与各分区复用的函数 / 元素引用（原顶层声明，跨分节共享） ====
        const wireCollapseA11y = (header, body) => {
            let openState = body.classList.contains('open');
            // 初始就展开的区块不需要动画，直接放开高度，避免 max-height:1200px 把后续动态内容裁掉
            if (openState) body.style.maxHeight = 'none';
            const syncExp = () => {
                header.setAttribute('aria-expanded', body.classList.contains('open') ? 'true' : 'false');
                const open = body.classList.contains('open');
                if (open === openState) return;
                openState = open;
                clearTimeout(body.__izCollapseT);
                if (open) {
                    body.style.maxHeight = '0px';
                    void body.offsetHeight;
                    body.style.maxHeight = body.scrollHeight + 'px';
                    // 动画结束后放开为 none：历史列表变长、规则重绘都不会被旧高度裁掉
                    body.__izCollapseT = setTimeout(function () {
                        if (body.classList.contains('open')) body.style.maxHeight = 'none';
                    }, 300);
                } else {
                    const h = body.scrollHeight;
                    body.style.maxHeight = h + 'px';
                    void body.offsetHeight;
                    requestAnimationFrame(function () {
                        if (!body.classList.contains('open')) body.style.maxHeight = '0px';
                    });
                }
            };
            new MutationObserver(syncExp).observe(body, { attributes: true, attributeFilter: ['class'] });
            syncExp();
            header.addEventListener('keydown', (e) => {
                if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); header.click(); }
            });
        };

        // 导航选中胶囊：桌面端用一块白色 pill 在 8 项之间滑动；手机 4×2 网格不启用。
        const iznNavEl = overlay.querySelector('#iznNav');
        if (iznNavEl) {
            const glide = document.createElement('span');
            glide.className = 'izn-glide';
            glide.setAttribute('aria-hidden', 'true');
            iznNavEl.insertBefore(glide, iznNavEl.firstChild);
            iznNavEl.classList.add('has-glide');
            let glideReady = false;
            overlay.__izSyncGlide = function (instant) {
                const on = iznNavEl.querySelector('.izn-nav-item.on');
                if (!on || window.innerWidth <= 760) { glide.style.opacity = '0'; return; }
                const noAnim = !!instant || !glideReady;
                if (noAnim) glide.classList.add('no-anim');
                glide.style.width = on.offsetWidth + 'px';
                glide.style.height = on.offsetHeight + 'px';
                glide.style.transform = 'translate3d(' + on.offsetLeft + 'px,' + on.offsetTop + 'px,0)';
                glide.style.opacity = '1';
                void glide.offsetWidth;   // 立刻提交样式，过渡从这一刻开始，而不是等下一次重排
                glideReady = true;
                if (noAnim) requestAnimationFrame(function () { glide.classList.remove('no-anim'); });
            };
            window.addEventListener('resize', function () { overlay.__izSyncGlide(true); }, { signal: panelAbort.signal });
        }

        function renderUrlRules() {
            const list = $('izUrlRuleList');
            if (!list) return;
            const rules = (config.userUrlRules || []);
            $('izUrlRuleCount').textContent = rules.length ? ('· ' + rules.length + ' 条') : '';
            if (!rules.length) {
                list.innerHTML = '<div style="font-size:12px;color:var(--iz-tx-muted);padding:6px 0;line-height:1.6;">还没有。用上面的「帮我找大图」就能加一条，不用懂任何技术。</div>';
                return;
            }
            list.innerHTML = rules.map(function (r, i) {
                return '<div class="iz-urlrule-item" data-id="' + escapeHtml(r.id) + '" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--iz-bd-1);">'
                    + '<input type="checkbox" class="iz-urlrule-enabled" ' + (r.enabled !== false ? 'checked' : '') + ' style="flex-shrink:0;">'
                    + '<div style="flex:1;min-width:0;"><div style="font-size:13px;color:var(--iz-tx-2);">' + escapeHtml(r.label || ('规则 ' + (i + 1))) + '</div>'
                    + '<div style="font-size:11px;color:var(--iz-tx-muted);">' + (r.enabled !== false ? '生效中' : '已停用') + ' · ' + (r.phase === 'clean' ? '清理' : '找大图') + ' · ' + (r.scope === 'global' ? '所有网站' : ('仅 ' + escapeHtml(r.domain || '本站'))) + '</div></div>'
                    + '<button class="iz-urlrule-del" style="border:none;background:none;color:var(--iz-danger);cursor:pointer;font-size:16px;flex-shrink:0;" title="删除">✕</button>'
                    + '</div>';
            }).join('');
        }
        function commitUrlRules() { saveConfig(); rebuildEffectiveRules(); renderUrlRules(); renderUrlRuleStatus(); }
        // 新规则的生效范围：默认「只在当前网站」（记下 domain），可选「所有网站」
        function segValue(segId, fallback) {
            const box = $(segId);
            if (!box) return fallback;
            const on = box.querySelector('button.on');
            return on ? on.dataset.val : fallback;
        }
        function readRuleScope() {
            if (segValue('izUrlScope', 'site') === 'global') return { scope: 'global', domain: '' };
            return { scope: 'site', domain: currentDomain };
        }

        // 「规则在当前网站生效了吗」——生效规则数、来源构成、最近一次真实命中
        function renderUrlRuleStatus() {
            const en = isEnUI();
            const st = $('izUrlRuleStatus'), note = $('izUrlRuleNote');
            if (!st || !note) return;
            const userN = (config.userUrlRules || []).filter(function (r) { return r.enabled !== false; }).length;
            const pack = rulePackState.current;
            const hits = ((pack && pack.domains) || []).filter(function (d) { return packDomainMatches(currentDomain, d.domain); });
            const packN = hits.reduce(function (a, d) { return a + ((d.hd || []).length + (d.clean || []).length); }, 0);
            const builtinN = URL_RULES.length + HD_UPGRADE_RULES.length;
            const sourceN = activeSourceRules.length;
            const totalN = userN + packN + builtinN + sourceN;
            // 顶部折叠头计数 + ③ 内置兜底条数（合并成单一「图片规则」区后新增）
            const cntEl = $('izRuleCount');
            if (cntEl) cntEl.textContent = en ? (totalN + ' active') : (totalN + ' 条生效');
            const biEl = $('izBuiltinCount');
            if (biEl) biEl.textContent = builtinN + (en ? ' items' : ' 条');
            st.textContent = en
                ? (currentDomain + ': ' + totalN + ' rules active (① mine ' + userN + ' / ② cloud ' + packN + ' / ③ built-in ' + builtinN + ' / ④ source ' + sourceN + ')')
                : (currentDomain + '：生效 ' + totalN + ' 条规则'
                    + '（① 我的 ' + userN + ' / ② 云端 ' + packN + ' / ③ 内置 ' + builtinN + ' / ④ 原图来源 ' + sourceN + '）');
            const parts = [];
            if (lastRuleHit) {
                const f = String(lastRuleHit.from), t = String(lastRuleHit.to);
                const tail = function (s) { return s.length > 68 ? '…' + s.slice(-68) : s; };
                parts.push((en ? '✅ Last real match [' : '✅ 最近一次实际命中【') + (lastRuleHit.name || lastRuleHit.id) + (en ? ']  ' : '】　')
                    + tail(f) + (en ? '  →  ' : '　→　') + tail(t));
            } else {
                parts.push(en
                    ? '⏳ No rule has matched on this page yet — hover an image and come back.'
                    : '⏳ 本次页面还没命中过规则：悬停一张图片后回到这里看结果。');
            }
            if (hits.length) parts.push((en ? 'Rule pack for this site: ' : '规则包为本站提供：') + hits.map(function (d) { return d.label || d.domain; }).join(en ? ', ' : '、'));
            else parts.push(en ? 'Rule pack has no site-specific rules (using built-in rules).' : '规则包暂无本站专属规则（使用内置规则）。');
            note.textContent = parts.join(en ? ' | ' : '　|　');
        }

        // ===== 历史记录 =====
        function fmtHistTime(ts) {
            if (!ts) return '';
            const d = new Date(ts), now = new Date();
            const pad = n => (n < 10 ? '0' + n : '' + n);
            const hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
            if (d.toDateString() === now.toDateString()) return (isEnUI() ? 'Today ' : '今天 ') + hm;
            return (d.getMonth() + 1) + '-' + d.getDate() + ' ' + hm;
        }
        // 历史视图：列表 / 画廊（缩略图墙）。属全局偏好，跨网站共用。
        function histGalleryOn() { return globalPrefs.historyGallery === true; }
        function renderHistory() {
            const list = $('izHistoryList');
            if (!list) return;
            const items = getHistory();
            const cnt = $('izHistoryCount');
            if (cnt) cnt.textContent = items.length ? ('· ' + items.length + ' 条') : '';
            const viewSeg = $('izHistoryView');
            if (viewSeg) viewSeg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', (b.dataset.val === 'gallery') === histGalleryOn()); });
            if (!items.length) {
                list.innerHTML = '<div style="font-size:12px;color:var(--iz-tx-muted);padding:6px 0;line-height:1.6;">还没有。悬停放大过的图片会自动记在这里（只保存在本机，最多 60 条）。</div>';
                return;
            }
            if (histGalleryOn()) {
                list.innerHTML = '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(92px,1fr));gap:8px;">'
                    + items.map(function (r) {
                        const dim = (r.w > 0 && r.h > 0) ? (r.w + '×' + r.h) : '';
                        const meta = [r.host, dim, fmtHistTime(r.ts)].filter(Boolean).join(' · ');
                        const thumb = r.thumb || r.u;
                        return '<div class="iz-hist-cell" data-hid="' + escapeHtml(r.id) + '" title="' + escapeHtml(r.u) + '" style="position:relative;aspect-ratio:1/1;border-radius:8px;overflow:hidden;background:var(--iz-bg-3);border:1px solid var(--iz-bd-1);cursor:zoom-in;">'
                            + '<img src="' + escapeHtml(thumb) + '" alt="" loading="lazy" title="' + escapeHtml(meta) + '" style="width:100%;height:100%;object-fit:cover;display:block;">'
                            + '<div class="iz-hist-acts">'
                            + '<button type="button" data-act="open">打开</button>'
                            + '<button type="button" data-act="copy">复制</button>'
                            + '<button type="button" class="iz-hist-del" data-act="del">✕</button>'
                            + '</div></div>';
                    }).join('') + '</div>';
                // 缩略图加载失败直接隐藏（不写内联 onerror，避免被站点 CSP 拦掉）
                list.querySelectorAll('.iz-hist-cell > img').forEach(function (im) {
                    im.addEventListener('error', function () { im.style.visibility = 'hidden'; });
                });
                return;
            }
            list.innerHTML = items.map(function (r) {
                const dim = (r.w > 0 && r.h > 0) ? (r.w + '×' + r.h) : '';
                const meta = [r.host, dim, fmtHistTime(r.ts)].filter(Boolean).join(' · ');
                const thumb = r.thumb || r.u;
                return '<div data-hid="' + escapeHtml(r.id) + '" style="display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--iz-bd-1);">'
                    + '<img src="' + escapeHtml(thumb) + '" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:6px;background:var(--iz-bg-3);flex-shrink:0;" onerror="this.style.visibility=\'hidden\';">'
                    + '<div style="flex:1;min-width:0;"><div style="font-size:12px;color:var(--iz-tx-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="' + escapeHtml(r.u) + '">' + escapeHtml(r.u) + '</div>'
                    + '<div style="font-size:11px;color:var(--iz-tx-muted);margin-top:2px;">' + escapeHtml(meta) + '</div></div>'
                    + '<div style="display:flex;gap:6px;flex-shrink:0;">'
                    + '<button class="iz-btn-sm" data-act="open">打开</button>'
                    + '<button class="iz-btn-sm" data-act="copy">复制</button>'
                    + '<button class="iz-btn-sm" data-act="del" style="color:var(--iz-danger);" title="删除这条">✕</button>'
                    + '</div></div>';
            }).join('');
        }

        function updateDetailState() {
            const isFixed = config.zoomMode === 'fixed';
            modeBadge.textContent = isFixed ? '以下 5 项参数参与计算' : '这些设置只在「固定倍数」模式下生效';
            const lock = $('iznFixedLock'), card = $('iznFixedCard');
            if (lock) lock.hidden = isFixed;
            if (card) card.classList.toggle('izn-locked', !isFixed);
            // ★ 固定倍数下「大图能有多大」的档位与最大宽高都不参与计算：
            //   置灰 + 写明原因，避免用户调了没反应以为又是 bug。
            const steps = $('iznSizeSteps'), sizeNote = $('iznSizeNote');
            if (steps) {
                steps.classList.toggle('izn-locked', isFixed);
                steps.querySelectorAll('button').forEach(b => { b.disabled = isFixed; });
            }
            if (sizeNote) sizeNote.hidden = !isFixed;
            overlay.querySelectorAll('.iz-slider-row').forEach(row => {
                const fixedOff = FIXED_PARAM_DEFS.some(p => p.key === row.dataset.param) && !isFixed;
                const sizeOff = isFixed && (row.dataset.param === 'maxWidth' || row.dataset.param === 'maxHeight');
                const off = fixedOff || sizeOff;
                row.querySelectorAll('input').forEach(i => { i.disabled = off; });
                row.classList.toggle('disabled-group', off);
            });
        }

        // ===== 数值参数：滑块 + 数字框 =====
        //   滑块拖动时只改内存 + 界面（避免高频写存储），松手（change）才落盘并提示；
        //   数字框保留精确输入能力，回车或失焦生效。两者始终双向同步。
        function paintSlider(sl) {
            const mn = parseFloat(sl.min), mx = parseFloat(sl.max), v = parseFloat(sl.value);
            const p = mx > mn ? Math.max(0, Math.min(100, ((v - mn) / (mx - mn)) * 100)) : 0;
            sl.style.setProperty('--fill', p.toFixed(2) + '%');
        }
        function markModified(key, val) {
            const item = overlay.querySelector('.iz-param-item[data-mod-key="' + key + '"]');
            if (item) item.classList.toggle('mod', Number(val) !== Number(defaultConfig[key]));
        }
        function syncParamControls(key, val, except) {
            overlay.querySelectorAll('[data-param="' + key + '"]').forEach(el => {
                if (el.tagName !== 'INPUT' || el === except) return;   // 只同步输入控件（slider-row 容器也带 data-param）
                if (String(el.value) !== String(val)) el.value = val;
            });
            overlay.querySelectorAll('.iz-slider[data-param="' + key + '"]').forEach(paintSlider);
            markModified(key, val);
        }
        // ★ 放大模式：两张动画大卡（不再是下拉/分段，因为这是决定全局行为的关键选项）
        function syncZoomModes() {
            const box = $('iznZoomModes');
            if (!box) return;
            const cur = config.zoomMode === 'fixed' ? 'fixed' : 'adaptive';
            box.querySelectorAll('.izn-mode').forEach(b => b.classList.toggle('on', b.dataset.mode === cur));
        }
        // ★ 预览尺寸：4 档方块（方块大小 = 大图大小）
        function syncSizeStep() {
            const box = $('iznSizeSteps');
            if (!box) return;
            const idx = sizeStepIndex();
            box.querySelectorAll('.izn-size').forEach(b => b.classList.toggle('on', String(b.dataset.val) === String(idx)));
        }

        // 显示位置（center/around）两卡片
        function syncPlaces() {
            const cur = config.previewPlacement || 'center';
            overlay.querySelectorAll('#iznPlaces .izn-place').forEach(p => p.classList.toggle('on', p.dataset.place === cur));
        }

        // 出现方式（dock/spotlight/fade）三卡片
        function syncTransitions() {
            const cur = config.previewTransition || 'dock';
            overlay.querySelectorAll('#iznTransitions .izn-place').forEach(p => p.classList.toggle('on', p.dataset.fx === cur));
        }
        function iznSync() {
            try {
                const master = $('iznMasterWrap');
                if (master) {
                    master.setAttribute('aria-checked', String(isEnabled));
                    const tg = master.querySelector('.iz-toggle');
                    if (tg) tg.classList.toggle('active', isEnabled);
                }
                const rs = $('iznRuleSummary');
                if (rs) rs.textContent = (config.userUrlRules || []).filter(r => r.enabled !== false).length + ' 条';
                const ps = $('iznPackSummary');
                if (ps) { const m = (typeof rulePackState !== 'undefined' && rulePackState.meta) || {}; ps.textContent = m.version ? ('v' + m.version) : (isEnUI() ? 'Not loaded' : '未加载'); }
                const ht = $('iznHistTag');
                if (ht) { try { const h = storageGet('hvHistoryV1', []); ht.textContent = Array.isArray(h) ? h.length : 0; } catch (e) { } }
            } catch (e) { }
        }

        // 「按住键才触发」的渲染钩子：面板只构建一次，之后靠 syncPanelFromState 校正 →
        // 与 refreshPackStatusIfOpen 同一套路，wireKeymap 里赋值、syncPanelFromState 里调用。
        let renderHoldTrigger = function () { };
        let renderMasterHotkey = function () { };   // 「总开关快捷键」键帽渲染钩子（与上面同一套路）
        // 键位区里那两项「全局快捷键」的改绑入口：由 wireSwitches 赋值
        //   —— 与总览区/触发与交互区那几处键帽**共用同一套录制逻辑**，避免两份实现跑偏。
        let startHoldKeyRecord = function () { };
        let startMasterKeyRecord = function () { };

        // 面板控件「单一同步入口」：把每个控件校正为「当前 config + isEnabled + 哔哩开关」的真实状态；
        // 「打开面板」与「恢复默认」都走这里。
        function syncPanelFromState() {
            try { syncZoomModes(); } catch (e) { }
            try { conflictToggle.classList.toggle('active', config.avoidClickConflict); } catch (e) { }
            const bt = $('izBlurDismissToggle'); if (bt) bt.classList.toggle('active', config.blurDismiss);
            const wt = $('izWheelZoomToggle'); if (wt) wt.classList.toggle('active', config.wheelZoom);
            const it = $('izImageInfoToggle'); if (it) it.classList.toggle('active', config.showImageInfo);
            const vt = $('izVideoHoverToggle'); if (vt) vt.classList.toggle('active', config.videoHoverPreview);
            const gp = $('izGalleryPreloadToggle'); if (gp) gp.classList.toggle('active', config.galleryPreload !== false);
            const cb = $('izCropBlackToggle'); if (cb) cb.classList.toggle('active', config.autoCropBlackBars !== false);
            const bl = $('izBiliToggle'); if (bl) bl.classList.toggle('active', bilibiliVolumeModule.isEnabled);
            // 数值参数：滑块与数字框一起校正，并重绘填充色与「已改」标记
            COMMON_PARAM_DEFS.concat(FIXED_PARAM_DEFS).forEach(p => syncParamControls(p.key, config[p.key]));
            syncPlaces();        // 显示位置卡片选中态
            syncTransitions();   // 出现方式卡片选中态
            syncSizeStep();      // 预览尺寸档位选中态
            // ★ 历史列表条目也要一起刷新：悬停预览会持续写入历史，而 renderHistory 原先只在
            //   面板「构建时 / 折叠展开时 / 删除时」调用 → 重开面板看到的是陈旧列表
            //   （角标 iznHistTag 却由 iznSync 更新过，于是出现「角标 4 条、列表 0 条」的错位）。
            renderHistory();
            renderHoldTrigger();   // 「按住键才触发」开关 / 触发键帽 / 模式徽标
            renderMasterHotkey();  // 「总开关快捷键」键帽
            iznSync();          // 总开关 aria-checked + 规则/规则包/历史条数角标
        }

        // ===== 键位：可视化改绑 =====
        const keymapGrid = $('izKeymapGrid');

        function keyCapText(action) {
            const list = (config.keymap && config.keymap[action]) || [];
            return list.length ? list.map(displayKeyName).join(' / ') : '未设置';
        }
        // 行模板：动作键位与全局快捷键只在「标记属性 + 取键名」上不同，其余完全一致
        function keyRowHtml(d, attr, capText) {
            return '<div class="iz-key-row"><div class="iz-key-name"><b>' + escapeHtml(d.name) + '</b><span>'
                + escapeHtml(d.hint) + '</span></div><button type="button" class="iz-key-cap" ' + attr + '="' + d.key + '">'
                + escapeHtml(capText) + '</button></div>';
        }
        function renderKeymap() {
            if (!keymapGrid) return;
            keymapGrid.innerHTML = KEYMAP_ACTION_DEFS.map(function (d) {
                return keyRowHtml(d, 'data-km', keyCapText(d.key));
            }).join('') + GLOBAL_KEYMAP_DEFS.map(function (d) {
                return keyRowHtml(d, 'data-km-global', d.cap());
            }).join('');
        }

        function wireSwitches() {

            // 快捷开关 / 折叠区：键盘可操作 + 无障碍状态同步
            overlay.querySelectorAll('.iz-switch-card').forEach(wrap => {
                const tg = wrap.querySelector('.iz-toggle');
                if (!tg) return;
                const syncSw = () => wrap.setAttribute('aria-checked', tg.classList.contains('active') ? 'true' : 'false');
                new MutationObserver(syncSw).observe(tg, { attributes: true, attributeFilter: ['class'] });
                syncSw();
                wrap.addEventListener('keydown', (e) => {
                    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); wrap.click(); }
                });
            });
        }

        function wireRulePack() {

            // 规则包：原独立折叠区块已并入「图片规则」区的 ② 云端规则包，元素 id 保持不变，状态渲染与按钮绑定无需改动。
            function renderPackStatus() {
                const en = isEnUI();
                const badge = $('izPackBadge'), st = $('izPackStatus'), note = $('izPackNote');
                if (!badge || !st || !note) return;
                const meta = rulePackState.meta || {};
                const cur = rulePackState.current;
                if (cur && cur.version) {
                    badge.textContent = 'v' + cur.version;
                    st.textContent = en
                        ? ('Rule pack v' + cur.version + (meta.at ? ' (' + String(meta.at).slice(0, 10) + ')' : '') + ' loaded')
                        : ('已加载规则包 v' + cur.version + (meta.at ? '（' + String(meta.at).slice(0, 10) + '）' : ''));
                } else {
                    badge.textContent = en ? 'built-in' : '内置';
                    st.textContent = en ? 'Using built-in rules' : '当前使用内置规则';
                }
                const hits = ((cur && cur.domains) || []).filter(function (d) { return packDomainMatches(currentDomain, d.domain); });
                const extra = hits.length
                    ? ((en ? '　Matched here: ' : '　本站命中：') + hits.map(function (d) { return d.label || d.domain; }).join(en ? ', ' : '、'))
                    : (en ? '　No site-specific rules' : '　本站无专属规则');
                // 签名校验状态（供应链加固）：verified 只在「验签+哈希全过」时写入 meta
                let sig = '';
                if (meta.verified) sig = en ? '　🔒 Signature verified' : '　🔒 签名校验通过';
                else if (meta.lastError && /^sig-|^hash-/.test(meta.lastError)) sig = (en ? '　⚠ Signature check failed (' : '　⚠ 签名校验未通过（') + meta.lastError + (en ? ')' : '）');
                const err = meta.lastError ? ((en ? '　Last update failed: ' : '　上次更新失败：') + meta.lastError) : '';
                const pin = pinnedPackVersion();
                const pinTxt = pin ? ((en ? '　📌 Pinned v' : '　📌 已固定 v') + pin) : '';
                const skip = readPackSkip();
                const skipTxt = (skip && !pin) ? ((en ? '　↩ Skipped v' : '　↩ 已跳过 v') + skip.version
                    + (en ? ' (update now to resume)' : '（点「立即更新」可恢复）')) : '';
                note.textContent = (en
                    ? 'The rule pack only supplies rule data (URL rewrite / original-source lookup); no code is executed.'
                    : '规则包只提供规则数据（URL 改写 / 原图来源），不执行任何代码。') + sig + extra + err + pinTxt + skipTxt;
                const high = $('izPackHigh');
                if (high) {
                    const all = (Array.isArray(meta.highlights) ? meta.highlights : []).filter(function (h) { return h && h.domain; });
                    if (all.length) {
                        const shown = all.slice(0, 8).map(function (h) { return h.label || h.domain; });
                        const rest = all.length - shown.length;
                        high.textContent = (en ? 'New in this pack: ' : '本版新增：') + shown.join(en ? ', ' : '、')
                            + (rest > 0 ? (en ? ' +' + rest + ' more' : ' 等 ' + all.length + ' 站') : '')
                            + (meta.highlightNote ? '　' + meta.highlightNote : '');
                        high.style.display = '';
                    } else {
                        high.textContent = '';
                        high.style.display = 'none';
                    }
                }
                try { renderPackPin(); } catch (e) { }
            }
            refreshPackStatusIfOpen = renderPackStatus;
            renderPackStatus();
            const packAutoWrap = $('izPackAutoWrap');
            if (packAutoWrap) {
                packAutoWrap.addEventListener('click', () => {
                    config.rulePackAuto = !config.rulePackAuto;
                    $('izPackAutoToggle').classList.toggle('active', config.rulePackAuto);
                    packAutoWrap.setAttribute('aria-checked', config.rulePackAuto ? 'true' : 'false');
                    saveConfig();
                });
            }
            const packPinWrap = $('izPackPinWrap'), packPinToggle = $('izPackPinToggle');
            if (packPinWrap && packPinToggle) {
                renderPackPin = function () {
                    const on = packIsPinned();
                    packPinToggle.classList.toggle('active', on);
                    packPinWrap.setAttribute('aria-checked', on ? 'true' : 'false');
                };
                packPinWrap.addEventListener('click', () => {
                    const en = isEnUI();
                    if (!packIsPinned()) {
                        const cur = rulePackState.current;
                        if (!cur || !cur.version) {
                            showToast(en ? 'No rule pack loaded yet — update once first' : '规则包还没加载，先点「立即更新」再固定');
                            return;
                        }
                        setPinnedPackVersion(cur.version);
                        showToast(en ? ('Pinned v' + cur.version + ' — auto-upgrade is off') : ('已固定 v' + cur.version + '，不再自动升级'));
                    } else {
                        setPinnedPackVersion(0);
                        showToast(en ? 'Pinning released — auto-update is back on' : '已解除固定，恢复自动更新');
                    }
                    renderPackPin();
                    renderPackStatus();
                });
                renderPackPin();
            }
            const packUpdateBtn = $('izPackUpdateBtn');
            if (packUpdateBtn) {
                packUpdateBtn.addEventListener('click', () => {
                    packUpdateBtn.disabled = true;
                    packUpdateBtn.textContent = '更新中…';
                    updateRulePack(true).then(function (r) {
                        packUpdateBtn.disabled = false;
                        packUpdateBtn.textContent = '↻ 立即更新';
                        renderPackStatus();
                        if (r && r.ok) showToast(r.unchanged ? '已是最新规则包 v' + r.version : '规则包已更新到 v' + r.version + ' 🎉');
                        else if (r && r.reason === 'busy') showToast('规则包正在更新中，请稍候再试');
                        else showToast('更新失败：' + ((r && r.reason) || '未知') + '（继续使用现有规则）');
                    });
                });
            }
            const packRollbackBtn = $('izPackRollbackBtn');
            if (packRollbackBtn) {
                packRollbackBtn.addEventListener('click', () => {
                    const r = rollbackRulePack();
                    renderPackStatus();
                    showToast(r.ok ? '已回滚到 v' + r.version : '没有可回滚的版本');
                });
            }
        }

        function wireUrlRules() {

            // ===== 图片地址规则（极简版：一键找大图；正则收进「高级」）=====
            const urHeader = $('izUrlRuleHeader'), urBody = $('izUrlRuleBody');
            if (urHeader && urBody) {
                wireCollapseA11y(urHeader, urBody);
                urHeader.addEventListener('click', () => {
                    const isOpen = urBody.classList.contains('open');
                    urBody.classList.toggle('open');
                    $('izUrlRuleArrow').classList.toggle('open');
                    $('izUrlRuleHint').innerHTML = isOpen ? '点开编辑' : '点击收起';
                    if (!isOpen) renderUrlRuleStatus();   // 展开时刷新「最近命中」等状态
                });
            }
            renderUrlRules();
            renderUrlRuleStatus();   // 新布局默认展开规则区，打开面板即显示命中状态
            renderUrlRuleStatus();
        }

        function wireHistory() {
            const histHeader = $('izHistoryHeader'), histBody = $('izHistoryBody');
            if (histHeader && histBody) {
                wireCollapseA11y(histHeader, histBody);
                histHeader.addEventListener('click', () => {
                    const isOpen = histBody.classList.contains('open');
                    histBody.classList.toggle('open');
                    $('izHistoryArrow').classList.toggle('open');
                    $('izHistoryHint').innerHTML = isOpen ? '点开查看' : '点击收起';
                    if (!isOpen) renderHistory();   // 展开时刷新（悬停可能新增了记录）
                });
                const histClear = $('izHistoryClearBtn');
                if (histClear) histClear.addEventListener('click', () => {
                    const before = getHistory();
                    if (!before.length) { showSaveToast(isEnUI() ? 'No history yet' : '还没有历史记录'); return; }
                    clearHistory();
                    renderHistory();
                    iznSync();   // ★ 角标（导航栏历史条数）也要跟着归零，否则列表空了角标还挂着旧数
                    showUndoToast('历史记录已清空', function () {
                        try {
                            // 清空后的 5 秒里可能又看了新图；撤销只补回旧记录，不能把新记录一起覆盖掉。
                            const now = getHistory();
                            const seen = new Set();
                            const merged = now.concat(before).filter(function (x) {
                                if (!x || !x.u || seen.has(x.u)) return false;
                                seen.add(x.u);
                                return true;
                            }).slice(0, HISTORY_MAX);
                            storageSet(HISTORY_KEY, merged);
                        } catch (e) { }
                        renderHistory();
                        iznSync();
                        showSaveToast('已恢复历史记录');
                    });
                });
                const histView = $('izHistoryView');
                if (histView) histView.addEventListener('click', (e) => {
                    const btn = e.target.closest('button[data-val]');
                    if (!btn) return;
                    const want = btn.dataset.val === 'gallery';
                    if (want === histGalleryOn()) return;
                    globalPrefs.historyGallery = want;
                    saveGlobalPrefs();
                    renderHistory();
                });
                const histList = $('izHistoryList');
                if (histList) histList.addEventListener('click', (e) => {
                    const item = e.target.closest('[data-hid]');
                    if (!item) return;
                    const hid = item.getAttribute('data-hid');
                    const actEl = e.target.closest('[data-act]');
                    // 画廊视图里整格就是「回看」入口：点缩略图本身等同点「打开」
                    const act = actEl ? actEl.getAttribute('data-act') : (histGalleryOn() ? 'open' : '');
                    const entry = getHistory().find(x => x && x.id === hid);
                    if (act === 'del') { removeHistoryItem(hid); renderHistory(); iznSync(); }
                    else if (act === 'open' && entry && typeof GM_openInTab === 'function') {
                        try { GM_openInTab(entry.u, { active: true }); } catch (err) { showSaveToast('打开失败'); }
                    }
                    else if (act === 'copy' && entry && typeof GM_setClipboard === 'function') {
                        GM_setClipboard(entry.u, 'text');
                        showSaveToast('已复制图片地址');
                    }
                });
            }
            renderHistory();
        }

        function wireAutoFind() {

            // ★ 一键找大图：把所有已知变换在这个地址上各试一遍，真实加载后按大小给用户挑。
            //   用户完全不需要懂正则——看到的缩略图就是最终效果。
            let autoCands = [];
            function loadImgForTest(url) {
                return new Promise(function (res) {
                    const t = setTimeout(function () { res(null); }, 8000);
                    const im = new Image();
                    im.onload = function () { clearTimeout(t); res({ w: im.naturalWidth, h: im.naturalHeight }); };
                    im.onerror = function () { clearTimeout(t); res(null); };
                    im.src = url;
                });
            }
            async function autoFindBig(url) {
                const out = $('izUrlAutoOut');
                try {
                out.innerHTML = '<div style="font-size:12px;color:var(--iz-tx-muted);">正在尝试各种方式…</div>';
                const orig = await loadImgForTest(url);
                if (!orig) {
                    out.innerHTML = '<div style="font-size:12px;color:var(--iz-danger);">这个地址打不开。请确认复制的是「图片地址」（右键图片 → 复制图片地址）。</div>';
                    return;
                }
                const cands = []; const seen = new Set();
                activeHdRules.forEach(function (r) {
                    (r.steps || []).forEach(function (s) {
                        // ★ 兼容两种步长格式：内置 [regex, replace]（2 元素）/ 规则包 [pattern, flags, replace]（3 元素）
                        const is3 = s.length > 2;
                        const pat = s[0], fl = is3 ? (s[1] || '') : '', rep = is3 ? s[2] : s[1];
                        let re = (pat instanceof RegExp) ? pat : new RegExp(pat, fl);
                        let c; try { c = url.replace(re, rep); } catch (e) { return; }
                        if (c && c !== url && !seen.has(c)) { seen.add(c); cands.push({ rule: { label: r.name || '自动优化', phase: 'hd', pattern: pat, flags: fl, replace: rep }, url: c }); }
                    });
                });
                if (!cands.length) {
                    const dbg = [];
                    activeHdRules.forEach(function (r) {
                        let chg = false;
                        (r.steps || []).forEach(function (s) {
                            const is3 = s.length > 2;
                            const pat = s[0], fl = is3 ? (s[1] || '') : '', rep = is3 ? s[2] : s[1];
                            try { const re = (pat instanceof RegExp) ? pat : new RegExp(pat, fl); const t = url.replace(re, rep); if (t !== url) chg = true; } catch (e) { chg = 'ERR'; }
                        });
                        dbg.push((r.id || '?') + (chg === true ? '✓' : (chg === 'ERR' ? '✗err' : '·')));
                    });
                    out.innerHTML = '<div style="font-size:12px;color:var(--iz-tx-muted);line-height:1.6;">暂时没有已知的优化方式适用于这个地址。'
                        + '<br><span style="font-size:11px;">（诊断：' + dbg.join('，') + '）</span></div>';
                    return;
                }
                const results = await Promise.all(cands.map(function (c) {
                    return loadImgForTest(c.url).then(function (r) { return r ? { c: c, w: r.w, h: r.h } : null; });
                }));
                // 按位置对应：加载成功的带尺寸，失败的标「未验证」（不能靠 slice 尾部——失败项散布在 results 里）
                const loaded = results.map(function (r, i) { return r ? { c: cands[i], w: r.w, h: r.h } : null; }).filter(Boolean);
                const unverified = results.map(function (r, i) { return r ? null : { c: cands[i], w: 0, h: 0 }; }).filter(Boolean);
                autoCands = loaded.concat(unverified);
                if (!autoCands.length) {
                    out.innerHTML = '<div style="font-size:12px;color:var(--iz-tx-muted);">这个地址没有可尝试的变换。</div>';
                    return;
                }
                autoCands.sort(function (a, b) { return (b.w * b.h) - (a.w * a.h); });   // 未验证(w=0)排最后
                const rowHtml = function (r, i) {
                    return '<div style="display:flex;align-items:center;gap:10px;padding:8px;border:1px solid var(--iz-bd-1);border-radius:var(--iz-r-sm);margin-bottom:6px;background:var(--iz-bg-4);">'
                        + '<img src="' + escapeHtml(r.c.url) + '" style="width:64px;height:64px;object-fit:cover;border-radius:4px;flex-shrink:0;">'
                        + '<div style="flex:1;min-width:0;"><div style="font-size:13px;font-weight:600;color:var(--iz-tx-2);">' + (r.w ? (r.w + ' × ' + r.h) : '未验证') + '</div>'
                        + '<div style="font-size:11px;color:var(--iz-tx-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(r.c.url.slice(-72)) + '</div></div>'
                        + '<button class="iz-btn-sm primary" data-autoidx="' + i + '" style="flex-shrink:0;">就用这个</button></div>';
                };
                const biggerIdx = [], smallerIdx = [], unverIdx = [];
                autoCands.forEach(function (r, i) {
                    if (!r.w) unverIdx.push(i);
                    else if (r.w * r.h > orig.w * orig.h) biggerIdx.push(i);
                    else smallerIdx.push(i);
                });
                let html = '';
                if (biggerIdx.length) {
                    html += '<div style="font-size:12px;color:var(--iz-tx-2);margin-bottom:6px;">找到 ' + biggerIdx.length + ' 个更大的版本（原来 ' + orig.w + '×' + orig.h + '），点一个就用：</div>'
                        + biggerIdx.map(function (i) { return rowHtml(autoCands[i], i); }).join('');
                } else {
                    html += '<div style="font-size:12px;color:var(--iz-tx-muted);margin-bottom:6px;">没有比原图（' + orig.w + '×' + orig.h + '）更大的版本。</div>';
                }
                if (smallerIdx.length) {
                    html += '<details style="margin-top:6px;"><summary style="font-size:12px;color:var(--iz-tx-muted);cursor:pointer;user-select:none;">另有 ' + smallerIdx.length + ' 种方式，但没比原图大</summary>'
                        + '<div style="margin-top:6px;">' + smallerIdx.map(function (i) { return rowHtml(autoCands[i], i); }).join('') + '</div></details>';
                }
                if (unverIdx.length) {
                    html += '<details style="margin-top:6px;"><summary style="font-size:12px;color:var(--iz-tx-muted);cursor:pointer;user-select:none;">未验证（加载失败，可手动试）' + unverIdx.length + ' 个</summary>'
                        + '<div style="margin-top:6px;">' + unverIdx.map(function (i) { return rowHtml(autoCands[i], i); }).join('') + '</div></details>';
                }
                out.innerHTML = html;
                } catch (e) {
                    out.innerHTML = '<div style="font-size:12px;color:var(--iz-danger);">出错了：' + escapeHtml(String(e && e.message || e)) + '</div>';
                }
            }
            $('izUrlAutoBtn').addEventListener('click', function () {
                const v = $('izUrlAutoIn').value.trim();
                if (!v) { showSaveToast('请先粘贴图片地址'); return; }
                autoFindBig(v);
            });

            // ★ 点图选图：关面板 → 用户直接点网页图片 → 自动找大图（不用复制粘贴）
            function extractPickUrl(t) {
                let el = t, hops = 0;
                while (el && el !== document.body && hops < 4) {
                    if (el.tagName === 'IMG') { const u = el.currentSrc || el.src || ''; if (u) return u; }
                    try {
                        const bg = getComputedStyle(el).backgroundImage;
                        if (bg && bg !== 'none') { const m = bg.match(/url\((['"]?)(.+?)\1\)/); if (m && m[2] && m[2].indexOf('data:') !== 0) return m[2]; }
                    } catch (e) { }
                    el = el.parentElement; hops++;
                }
                return '';
            }
            let pickBar = null, pickClick = null, pickKeydown = null, pickStyle = null;
            function closePickUi() {
                urlPickMode = false;
                document.documentElement.classList.remove('hv-picking');
                if (pickClick) { window.removeEventListener('click', pickClick, true); pickClick = null; }
                if (pickKeydown) { window.removeEventListener('keydown', pickKeydown, true); pickKeydown = null; }
                if (pickBar) { pickBar.remove(); pickBar = null; }
                if (pickStyle) { pickStyle.remove(); pickStyle = null; }
            }
            function reopenPanelAfterPick() {
                const ov = document.getElementById('izModalOverlay');
                if (!ov || ov.style.display !== 'flex') toggleConfigPanel();
                const body = document.getElementById('izUrlRuleBody');
                if (body && !body.classList.contains('open')) { const h = document.getElementById('izUrlRuleHeader'); if (h) h.click(); }
                setTimeout(function () { const b = document.getElementById('izUrlAutoIn'); if (b) b.scrollIntoView({ block: 'center' }); }, 80);
            }
            $('izUrlPickBtn').addEventListener('click', function () {
                if (urlPickMode) return;
                urlPickMode = true;
                try { zoomFSM.dispatch('DISMISS'); } catch (e) { }   // 收起可能开着的预览
                const ov = document.getElementById('izModalOverlay');
                if (ov && ov.style.display === 'flex') ov.style.display = 'none';   // 面板让位，别挡图
                pickStyle = document.createElement('style');
                pickStyle.textContent = 'html.hv-picking, html.hv-picking *{cursor:crosshair!important}';
                document.documentElement.appendChild(pickStyle);
                document.documentElement.classList.add('hv-picking');
                pickBar = document.createElement('div');
                pickBar.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:2147483000;background:rgba(15,23,42,.92);color:#fff;padding:10px 20px;border-radius:12px;font-size:13px;font-family:Arial,sans-serif;box-shadow:0 8px 28px rgba(0,0,0,.35);pointer-events:none;white-space:nowrap;';
                pickBar.textContent = '🖱 点击网页上想看大图的图片（Esc 取消）';
                document.body.appendChild(pickBar);
                pickKeydown = function (e) {
                    if (e.key !== 'Escape') return;
                    e.stopImmediatePropagation();
                    closePickUi();
                    reopenPanelAfterPick();
                    showSaveToast('已取消选图');
                };
                window.addEventListener('keydown', pickKeydown, true);
                pickClick = function (e) {
                    // 自有 UI 不算选图（面板此时已关，防误触 dock/预览层）
                    const pickT = deepTarget(e);
                    if (pickT && pickT.closest && pickT.closest('#zoomDockZone, #izModalOverlay, #izIntroOverlay, #izUpdateNotice, #izHelpModal, .image-zoom-container')) return;
                    const url = extractPickUrl(pickT);
                    e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();   // 别点进链接 / 别触发页面行为
                    closePickUi();
                    if (url) {
                        $('izUrlAutoIn').value = url;
                        reopenPanelAfterPick();
                        autoFindBig(url);
                    } else {
                        reopenPanelAfterPick();
                        showSaveToast('刚才点的不是图片，再点「点图选图」选一张网页图片');
                    }
                };
                window.addEventListener('click', pickClick, true);
            });
            $('izUrlAutoOut').addEventListener('click', (e) => {
                const b = (e.target && e.target.closest) ? e.target.closest('[data-autoidx]') : null;
                if (!b) return;
                const cand = autoCands[Number(b.dataset.autoidx)];
                if (!cand || !cand.c) return;
                const ruleSrc = cand.c.rule;
                const patStr = (ruleSrc.pattern instanceof RegExp) ? ruleSrc.pattern.source : String(ruleSrc.pattern || '');
                config.userUrlRules = normalizeUserUrlRules((config.userUrlRules || []).concat([
                    Object.assign({ phase: 'hd', enabled: true }, ruleSrc, { id: 'u' + Date.now(), label: (cand.w ? ('大图 ' + cand.w + '×' + cand.h) : '自动找的大图规则'), enabled: true, pattern: patStr }, readRuleScope())
                ]));
                commitUrlRules();
                showSaveToast('已保存！本站这类图片以后自动换大图 🎉');
                $('izUrlAutoOut').innerHTML = '';
                $('izUrlAutoIn').value = '';
            });
        }

        function wireAdvancedRegex() {

            // 本地规则包导入：只合并用户规则，不碰云端包/内置规则。
            const importBtn = $('izUrlRuleImportBtn');
            const importInput = $('izUrlRuleImportInput');
            if (importBtn && importInput) {
                importBtn.addEventListener('click', () => importInput.click());
                importInput.addEventListener('change', () => {
                    const file = importInput.files && importInput.files[0];
                    if (!file) return;
                    importInput.value = '';   // 允许连续选择同一个文件
                    importUserRulePackFromFile(file, (res) => {
                        commitUrlRules();
                        const msg = '已导入 ' + res.imported + ' 条规则，涉及 ' + res.domains + ' 个站点'
                            + (res.skipped ? ('；跳过 ' + res.skipped + ' 条重复/无效项') : '');
                        showSaveToast(msg);
                    });
                });
            }

            // 高级：手写正则（保留给会写的人）
            $('izUrlRuleSave').addEventListener('click', () => {
                const pattern = $('izUrlPattern').value.trim();
                if (!pattern) { showSaveToast('正则 pattern 不能为空'); return; }
                const flags = $('izUrlFlags').value.trim().replace(/[^gimsuy]/g, '');
                try { new RegExp(pattern, flags); } catch (e) { showSaveToast('正则不合法：' + e.message); return; }
                config.userUrlRules = normalizeUserUrlRules((config.userUrlRules || []).concat([
                    Object.assign({
                        id: 'u' + Date.now(),
                        label: $('izUrlLabel').value.trim(),
                        phase: segValue('izUrlPhase', 'hd') === 'clean' ? 'clean' : 'hd',
                        pattern: pattern, flags: flags, replace: $('izUrlReplace').value, enabled: true
                    }, readRuleScope())
                ]));
                ['izUrlPattern', 'izUrlFlags', 'izUrlReplace', 'izUrlLabel'].forEach(function (id) { $(id).value = ''; });
                commitUrlRules();
                showSaveToast('规则已保存并立即生效');
            });
            $('izUrlRuleList').addEventListener('click', (e) => {
                const item = (e.target && e.target.closest) ? e.target.closest('.iz-urlrule-item') : null;
                if (!item) return;
                const id = item.dataset.id;
                if (e.target.classList.contains('iz-urlrule-enabled')) {
                    config.userUrlRules = (config.userUrlRules || []).map(function (r) {
                        return r.id === id ? Object.assign({}, r, { enabled: e.target.checked }) : r;
                    });
                    commitUrlRules();
                } else if (e.target.classList.contains('iz-urlrule-del')) {
                    config.userUrlRules = (config.userUrlRules || []).filter(function (r) { return r.id !== id; });
                    commitUrlRules();
                    showSaveToast('已删除该规则');
                }
            });
        }

        function wireContribute() {
            // 贡献闭环：把当前站点的自定义规则导出为「可直接放进 rules/ 目录」的片段
            function buildRuleSnippet() {
                // 只导出「在当前站确实生效」的规则，避免把别的站的规则当成本站提交
                const rules = (config.userUrlRules || []).filter(function (r) {
                    if (r.enabled === false) return false;
                    if (r.scope === 'site' && r.domain && !packDomainMatches(currentDomain, r.domain)) return false;
                    return true;
                });
                if (!rules.length) return null;
                return JSON.stringify({
                    domain: currentDomain,
                    label: currentDomain,
                    note: '由用户在面板中导出；建议先在本站确认有效再提交',
                    hd: rules.filter(function (r) { return r.phase !== 'clean'; }).map(function (r, i) {
                        return { id: 'u' + (i + 1), name: r.label || '原图还原', loop: false, steps: [[r.pattern, r.flags, r.replace]] };
                    }),
                    clean: rules.filter(function (r) { return r.phase === 'clean'; }).map(function (r, i) {
                        return { id: 'c' + (i + 1), name: r.label || '地址清理', loop: false, steps: [[r.pattern, r.flags, r.replace]] };
                    })
                }, null, 1);
            }

            $('izUrlRuleShare').addEventListener('click', () => {
                const snippet = buildRuleSnippet();
                if (!snippet) { showSaveToast('还没有可导出的自定义规则'); return; }
                copyText(snippet).then(function (ok) {
                    showSaveToast(ok ? '规则片段已复制，可粘贴到 rules/ 目录或提交 Issue' : '复制失败，请手动复制');
                });
            });

            // 一键提交：打开 GitHub 新建 Issue 页面，标题与正文已自动填好（同时把片段复制到剪贴板兜底）
            $('izUrlRuleFeedback').addEventListener('click', () => {
                const snippet = buildRuleSnippet();
                if (!snippet) { showSaveToast('先在本站加一条规则（用「帮我找大图」）再提交'); return; }
                try { copyText(snippet); } catch (e) { }
                const title = '[规则] ' + currentDomain + ' 大图还原';
                const body = [
                    '### 站点', currentDomain, '',
                    '### 规则片段（面板导出，已在本站验证）', '```json', snippet, '```', '',
                    '### 环境',
                    '- 悬景版本：' + SCRIPT_VERSION,
                    '- 浏览器：' + navigator.userAgent, '',
                    '> 由面板「一键提交到官方」生成；提交前请确认规则在本站确实有效。'
                ].join('\n');
                const url = 'https://github.com/YDGG123/hover-image-zoom/issues/new'
                    + '?title=' + encodeURIComponent(title)
                    + '&body=' + encodeURIComponent(body);
                // 优先用 GM_openInTab（脚本沙箱里 window.open 常被拦截）
                let opened = false;
                try {
                    if (typeof GM_openInTab === 'function') { GM_openInTab(url, { active: true, insert: true }); opened = true; }
                } catch (e) { opened = false; }
                if (!opened) { try { opened = !!window.open(url, '_blank'); } catch (e) { opened = false; } }
                showSaveToast(opened ? '已打开 GitHub 提交页（内容已填好，规则片段也已复制）' : '未能自动打开：规则片段已复制，请手动打开 GitHub Issue');
            });
        }

        function wireTipBubble() {
            // 参数说明气泡
            const oldTip = document.getElementById('izTipBubble');
            if (oldTip) oldTip.remove();
            const tipBubble = document.createElement('div');
            tipBubble.id = 'izTipBubble';
            document.body.appendChild(tipBubble);

            const showTip = (icon) => {
                tipBubble.textContent = icon.dataset.tip;
                const r = icon.getBoundingClientRect();
                tipBubble.style.opacity = '0';
                tipBubble.style.display = 'block';
                const bw = tipBubble.offsetWidth, bh = tipBubble.offsetHeight;
                let top = r.top - bh - 10;
                if (top < 8) top = r.bottom + 10;
                let left = r.left + r.width / 2 - bw / 2;
                left = Math.max(8, Math.min(left, window.innerWidth - bw - 8));
                tipBubble.style.top = top + 'px';
                tipBubble.style.left = left + 'px';
                tipBubble.style.opacity = '1';
            };
            const hideTip = () => { tipBubble.style.opacity = '0'; };

            overlay.addEventListener('mouseover', (e) => {
                const icon = e.target.closest('.iz-tip-icon');
                if (icon) showTip(icon);
            });
            overlay.addEventListener('mouseout', (e) => {
                if (e.target.closest('.iz-tip-icon')) hideTip();
            });
        }

        function wireNumericParams() {
            function commitParam(key, val) {
                const def = COMMON_PARAM_DEFS.concat(FIXED_PARAM_DEFS).find(p => p.key === key);
                if (isNaN(val)) val = defaultConfig[key];
                // 把值对齐到「滑块步进」网格，保证数字框与滑块取值一致：步进取 min(定义步进, 1)，
                // 整数参数可用任意整数、小数参数保持 0.1 精度。
                if (def && def.step) {
                    const step = Math.min(Number(def.step) || 1, 1);
                    const base = (typeof def.min === 'number') ? def.min : 0;
                    val = Math.round((val - base) / step) * step + base;
                    val = Math.round(val * 1000) / 1000;
                }
                if (CONFIG_LIMITS[key]) {
                    const lim = CONFIG_LIMITS[key];
                    val = Math.max(lim[0], Math.min(lim[1], val));
                }
                config[key] = val;
                saveConfig();
                syncParamControls(key, val);
                notifyConfigSaved(key, val, def ? def.label : key);
            }
            overlay.querySelectorAll('.iz-slider').forEach(sl => {
                const key = sl.dataset.param;
                paintSlider(sl);
                sl.addEventListener('input', () => {
                    paintSlider(sl);
                    config[key] = parseFloat(sl.value);
                    syncParamControls(key, sl.value, sl);
                });
                sl.addEventListener('change', () => {
                    commitParam(key, parseFloat(sl.value));
                    const num = overlay.querySelector('.iz-param-num[data-param="' + key + '"]');
                    if (num) { num.classList.remove('pop'); void num.offsetWidth; num.classList.add('pop'); }
                    if (key === 'maxWidth' || key === 'maxHeight') syncSizeStep();
                });
            });
            overlay.querySelectorAll('.iz-param-num').forEach(num => {
                const key = num.dataset.param;
                const apply = () => {
                    commitParam(key, parseFloat(num.value));
                    if (key === 'maxWidth' || key === 'maxHeight') syncSizeStep();
                };
                num.addEventListener('change', apply);
                num.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); num.blur(); } });
            });
        }

        function wireSegments() {

            // ===== 分段控件（替代下拉框）=====
            function syncSeg(key, val) {
                const seg = overlay.querySelector('.iz-seg[data-seg="' + key + '"]');
                if (!seg) return;
                seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', String(b.dataset.val) === String(val)));
            }
            const zoomModesBox = $('iznZoomModes');
            if (zoomModesBox) {
                zoomModesBox.addEventListener('click', (e) => {
                    const btn = (e.target && e.target.closest) ? e.target.closest('.izn-mode') : null;
                    if (!btn) return;
                    config.zoomMode = btn.dataset.mode === 'fixed' ? 'fixed' : 'adaptive';
                    saveConfig();
                    syncZoomModes();
                    updateDetailState();
                    showSaveToast('已切到 ' + (config.zoomMode === 'fixed' ? '固定倍数' : '智能自适应') + ' 模式');
                });
            }
            const sizeStepsBox = $('iznSizeSteps');
            if (sizeStepsBox) {
                sizeStepsBox.addEventListener('click', (e) => {
                    const btn = (e.target && e.target.closest) ? e.target.closest('.izn-size') : null;
                    if (!btn || config.zoomMode === 'fixed') return;
                    const s = SIZE_STEPS[parseInt(btn.dataset.val, 10)];
                    if (!s) return;
                    config.maxWidth = s.w;
                    config.maxHeight = s.h;
                    saveConfig();
                    syncParamControls('maxWidth', s.w);
                    syncParamControls('maxHeight', s.h);
                    syncSizeStep();
                    showSaveToast('预览尺寸：' + s.name);
                });
            }
            // 规则区两个分段控件（urlScope / urlPhase）只作为「下一条规则」的默认值，
            // 由 readRuleScope 与保存时读取，无需落盘 —— 这里只负责切换选中态。
            overlay.querySelectorAll('.iz-seg[data-seg]').forEach(seg => {
                seg.addEventListener('click', (e) => {
                    const btn = (e.target && e.target.closest) ? e.target.closest('button[data-val]') : null;
                    if (!btn || !seg.contains(btn)) return;
                    seg.querySelectorAll('button').forEach(b => b.classList.toggle('on', b === btn));
                });
            });

            $('izHpToggleBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                toggleHomepageDisabled();
            });
            syncPlaces();
            overlay.__iznSyncPlaces = syncPlaces;
            overlay.querySelectorAll('#iznPlaces .izn-place').forEach(p => p.addEventListener('click', () => {
                config.previewPlacement = p.dataset.place;
                saveConfig();
                syncPlaces();
                const names = { center: '屏幕居中', around: '原图周围（不遮挡）' };
                showSaveToast(`显示位置：${names[config.previewPlacement]}（下次预览生效）`);
            }));
            syncTransitions();
            overlay.__iznSyncTransitions = syncTransitions;
            overlay.querySelectorAll('#iznTransitions .izn-place').forEach(p => p.addEventListener('click', () => {
                config.previewTransition = p.dataset.fx;
                saveConfig();
                syncTransitions();
                const names = { dock: '从原图弹出', spotlight: '从原图绽开', fade: '直接淡入' };
                showSaveToast('出现方式：' + (names[config.previewTransition] || config.previewTransition) + '（下次预览生效）');
            }));
        }

        function wireIznNav() {

            // ===== izn 导航 / 总览同步 / 总开关 =====
            const iznContent = $('iznContent');
            const VIEW_ORDER = ['overview', 'display', 'trigger', 'fixed', 'keys', 'rules', 'sitefit', 'history'];
            const viewScroll = Object.create(null);   // 每页记住自己的滚动位置
            let iznSwitchSeq = 0;                     // 连续切页时只让最后一次落地
            function iznGo(view, instant) {
                const target = overlay.querySelector('.izn-view[data-view="' + view + '"]');
                if (!target) return;
                const current = overlay.querySelector('.izn-view.on');
                const currentView = current ? current.dataset.view : '';
                if (currentView === view) {
                    if (overlay.__izSyncGlide) overlay.__izSyncGlide();
                    return;
                }
                if (iznContent && currentView) viewScroll[currentView] = iznContent.scrollTop;
                const from = VIEW_ORDER.indexOf(currentView);
                const to = VIEW_ORDER.indexOf(view);
                const dir = (from >= 0 && to >= 0) ? (to > from ? 'dir-next' : 'dir-prev') : '';
                // 先移动导航胶囊并强制一次布局，让 260ms 过渡在切页重排之前就开始计时
                overlay.querySelectorAll('.izn-nav-item').forEach(x => x.classList.toggle('on', x.dataset.view === view));
                if (instant) {
                    if (overlay.__izSyncGlide) overlay.__izSyncGlide(true);
                    overlay.querySelectorAll('.izn-view').forEach(v => v.classList.remove('on', 'dir-next', 'dir-prev'));
                    target.classList.add('on');
                    if (iznContent) iznContent.scrollTop = 0;
                    return;
                }
                if (overlay.__izSyncGlide) overlay.__izSyncGlide();
                // 先让胶囊拿到第一帧，再换页。否则新页面的重排会把过渡的起跑
                // 拖到布局结束之后，看起来就像「内容先到、胶囊后追」。
                const seq = ++iznSwitchSeq;
                setTimeout(function () {
                    if (seq !== iznSwitchSeq) return;
                    overlay.querySelectorAll('.izn-view').forEach(v => v.classList.remove('on', 'dir-next', 'dir-prev'));
                    target.classList.add('on');
                    if (dir) target.classList.add(dir);
                    if (iznContent) {
                        const y = viewScroll[view] || 0;
                        iznContent.scrollTop = y;
                    }
                }, 80);
            }
            overlay.querySelectorAll('.izn-nav-item').forEach(x => x.addEventListener('click', () => iznGo(x.dataset.view)));
            overlay.querySelectorAll('[data-izn-go]').forEach(b => b.addEventListener('click', () => iznGo(b.dataset.iznGo)));
            overlay.__iznGo = iznGo; overlay.__iznSync = iznSync;
            overlay.__izSyncAll = syncPanelFromState;
            // 关闭面板时清掉页内滚动记忆：下次打开从顶部开始，而不是停在上次的半截
            overlay.__izResetViewScroll = function () {
                Object.keys(viewScroll).forEach(function (k) { delete viewScroll[k]; });
                if (iznContent) iznContent.scrollTop = 0;
            };
            overlay.__izCancelSwitch = function () { iznSwitchSeq++; };

            // 总开关：isEnabled（image_zoom_enabled_<域名>），等效控制球。
            // 用 overlay 捕获阶段委托（点击目标无论被内部结构如何包裹都能命中）。
            overlay.addEventListener('click', (e) => {
                const wrap = (e.target && e.target.closest) ? e.target.closest('#iznMasterWrap') : null;
                if (!wrap) return;
                // ★ 卡片内的「快捷键」键帽是另一个交互目标（点它 = 改绑，不是切开关）。
                //   本监听挂在 capture 阶段，键帽自身在冒泡/target 阶段的 stopPropagation 拦不住它，只能在这里排除。
                if (e.target.closest && e.target.closest('.iz-key-cap')) return;
                e.stopPropagation();
                isEnabled = !isEnabled;
                storageSet('image_zoom_enabled_' + currentDomain, isEnabled);
                wrap.setAttribute('aria-checked', String(isEnabled));
                const tg = $('iznMasterToggle');
                if (tg) {
                    tg.classList.toggle('active', isEnabled);
                    // 只回显真正改变的那一个状态：开关本体扩散一圈，不伪造「下面全部变灰」
                    tg.classList.remove('iz-causal');
                    void tg.offsetWidth;
                    tg.classList.add('iz-causal');
                    setTimeout(function () { tg.classList.remove('iz-causal'); }, 520);
                }
                try { updateButtonState(); } catch (err) { }   // 同步 dock 球的颜色/状态点
                showSaveToast(isEnabled ? '已启用本网站图片放大' : '已停用本网站图片放大');
                if (!isEnabled) { try { zoomFSM.dispatch('RESET'); } catch (err) { } }
            }, true);

            // ===== 触发方式：「按住键才触发」开关 + 触发键改绑（总览区，非折叠）=====
            // 赋值给 createConfigPanel 作用域的钩子（而非声明局部函数）→ 让 syncPanelFromState 也能调用
            // 「触发方式」在**两处**都有（总览区 + 触发与交互区）：渲染与事件都按同一套 id 约定遍历，
            //   触发与交互区那份用 `2` 后缀（izHold2*）；两处共用同一份 holdTrigger 状态 → 天然双向同步。
            function eachHoldPane(fn) { ['', '2'].forEach(function (sfx) { fn(sfx); }); }
            renderHoldTrigger = function () {
                eachHoldPane(function (sfx) {
                    const tg = $('izHold' + sfx + 'Toggle');
                    const wrap = $('izHold' + sfx + 'Wrap');
                    const btn = $('izHold' + sfx + 'KeyBtn');
                    const cnt = $('izHold' + sfx + 'Count');
                    if (tg) tg.classList.toggle('active', !!holdTrigger.enabled);
                    if (wrap) wrap.setAttribute('aria-checked', String(!!holdTrigger.enabled));
                    if (btn && !btn.classList.contains('recording')) btn.textContent = displayKeyName(holdTrigger.key);
                    if (cnt) cnt.textContent = holdTrigger.enabled ? '按键触发' : '悬停触发';
                });
                renderKeymap();   // 键位区那份也要跟着变
            };
            renderHoldTrigger();
            eachHoldPane(function (sfx) {
                const el = $('izHold' + sfx + 'Wrap');
                if (!el) return;
                el.addEventListener('click', (e) => {
                    e.stopPropagation();
                    holdTrigger.enabled = !holdTrigger.enabled;
                    if (!holdTrigger.enabled) holdConsumeArmed();     // 关掉时清掉「预览模式」状态与已显示标记，避免残留
                    saveHoldTrigger();
                    renderHoldTrigger();
                    if (!holdTrigger.enabled) {
                        // 关掉后立即恢复正常悬停：在当前光标处复裁一次（若本来按着键，也顺手复位）
                        if (pointerInWindow && lastMouse.x >= 0) {
                            resolveCursorTarget(lastMouse.x, lastMouse.y, deepElementFromPoint(lastMouse.x, lastMouse.y));
                        }
                    }
                    // ★ 开启时**不**收起已弹出的预览：本功能语义是「只拦新建」，
                    //   已显示的预览照旧留着，等光标移开源图时自然收回。
                    showSaveToast('按键触发预览 ' + (holdTrigger.enabled ? '已开启' : '已关闭'));
                });
            });
            let holdKeyRecording = false;
            function stopHoldKeyRecord() {
                if (!holdKeyRecording) return;
                window.removeEventListener('keydown', onHoldKeyRecord, true);
                holdKeyRecording = false;
                ['izHoldKeyBtn', 'izHold2KeyBtn'].forEach(function (id) {
                    const b = $(id);
                    if (b) b.classList.remove('recording');
                });
            }
            // 触发键录制：与动作键不同，这里**允许** Control/Shift/Alt/Meta 等纯修饰键
            function onHoldKeyRecord(e) {
                if (!holdKeyRecording) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') { stopHoldKeyRecord(); renderHoldTrigger(); return; }
                if (['CapsLock', 'Dead', 'Unidentified'].indexOf(e.key) >= 0) return;
                holdTrigger.key = normalizeHoldTrigger({ key: e.key }).key;
                saveHoldTrigger();
                stopHoldKeyRecord();
                renderHoldTrigger();
                showSaveToast('触发键已设为「' + displayKeyName(holdTrigger.key) + '」');
            }
            function beginHoldKeyRecord(el) {
                if (!el) return;
                stopHoldKeyRecord();
                holdKeyRecording = true;
                el.classList.add('recording');
                el.textContent = '按下按键…';
                window.addEventListener('keydown', onHoldKeyRecord, true);
            }
            startHoldKeyRecord = beginHoldKeyRecord;   // ★ 键位区里那项「触发键」也走这条路径
            ['izHoldKeyBtn', 'izHold2KeyBtn'].forEach(function (id) {
                const el = $(id);
                if (el) el.addEventListener('click', (e) => { e.stopPropagation(); beginHoldKeyRecord(el); });
            });

            // ===== 总开关快捷键（键帽可改绑；装上即生效，无独立开关）=====
            renderMasterHotkey = function () {
                const btn = $('izMasterKeyBtn');
                if (btn && !btn.classList.contains('recording')) btn.textContent = displayKeyName(masterHotkey.key);
                renderKeymap();   // 键位区那份也要跟着变
            };
            renderMasterHotkey();
            let masterKeyRecording = false;
            function stopMasterKeyRecord() {
                if (!masterKeyRecording) return;
                window.removeEventListener('keydown', onMasterKeyRecord, true);
                masterKeyRecording = false;
                const b = $('izMasterKeyBtn');
                if (b) b.classList.remove('recording');
            }
            // 总开关快捷键录制：与触发键同规矩（允许 Control/Shift/Alt/Meta 等纯修饰键）
            function onMasterKeyRecord(e) {
                if (!masterKeyRecording) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') { stopMasterKeyRecord(); renderMasterHotkey(); return; }
                if (['CapsLock', 'Dead', 'Unidentified'].indexOf(e.key) >= 0) return;
                masterHotkey.key = normalizeMasterHotkey({ key: e.key }).key;
                saveMasterHotkey();
                stopMasterKeyRecord();
                renderMasterHotkey();
                showSaveToast('总开关快捷键已设为「' + displayKeyName(masterHotkey.key) + '」');
            }
            function beginMasterKeyRecord(el) {
                if (!el) return;
                stopMasterKeyRecord();
                masterKeyRecording = true;
                el.classList.add('recording');
                el.textContent = '按下按键…';
                window.addEventListener('keydown', onMasterKeyRecord, true);
            }
            startMasterKeyRecord = beginMasterKeyRecord;   // ★ 键位区里那项「总开关快捷键」也走这条路径
            const masterKeyBtnEl = $('izMasterKeyBtn');
            if (masterKeyBtnEl) masterKeyBtnEl.addEventListener('click', (e) => { e.stopPropagation(); beginMasterKeyRecord(masterKeyBtnEl); });

            $('izConflictWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.avoidClickConflict = !config.avoidClickConflict;
                conflictToggle.classList.toggle('active', config.avoidClickConflict);
                saveConfig();
                showSaveToast(`避免与点击放大功能冲突 ${config.avoidClickConflict ? '已开启' : '已关闭'}`);
            });

            $('izBlurDismissWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.blurDismiss = !config.blurDismiss;
                $('izBlurDismissToggle').classList.toggle('active', config.blurDismiss);
                saveConfig();
                showSaveToast(`窗口失焦时收起放大图 ${config.blurDismiss ? '已开启' : '已关闭（切换应用时保留预览）'}`);
            });

            $('izWheelZoomWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.wheelZoom = !config.wheelZoom;
                $('izWheelZoomToggle').classList.toggle('active', config.wheelZoom);
                saveConfig();
                showSaveToast(`滚轮控制放大图缩放 ${config.wheelZoom ? '已开启' : '已关闭（恢复上下移动）'}`);
            });

            $('izVideoHoverWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.videoHoverPreview = !config.videoHoverPreview;
                $('izVideoHoverToggle').classList.toggle('active', config.videoHoverPreview);
                saveConfig();
                if (!config.videoHoverPreview) videoPreviewModule.hide();
                showSaveToast(`视频悬停预览 ${config.videoHoverPreview ? '已开启' : '已关闭'}`);
            });

            $('izGalleryPreloadWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.galleryPreload = !config.galleryPreload;
                $('izGalleryPreloadToggle').classList.toggle('active', config.galleryPreload);
                saveConfig();
                showSaveToast(`图集邻图预加载 ${config.galleryPreload ? '已开启' : '已关闭'}`);
            });

            $('izCropBlackWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.autoCropBlackBars = !config.autoCropBlackBars;
                $('izCropBlackToggle').classList.toggle('active', config.autoCropBlackBars);
                saveConfig();
                showSaveToast(`自动裁掉纯黑边 ${config.autoCropBlackBars ? '已开启' : '已关闭（完整显示原图）'}`);
            });


            $('izImageInfoWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                config.showImageInfo = !config.showImageInfo;
                $('izImageInfoToggle').classList.toggle('active', config.showImageInfo);
                saveConfig();
                // 关闭时若正有放大图在显示，顺手把已渲染的浮层摘掉
                if (!config.showImageInfo) {
                    const live = document.querySelector('#izImageInfo');
                    if (live) live.remove();
                    const liveBar = document.querySelector('.hv-capbar');
                    if (liveBar) liveBar.remove();
                }
                showSaveToast(`图片信息栏 ${config.showImageInfo ? '已开启' : '已关闭'}`);
            });
        }

        function wireKeymap() {

            // 键位区：与其它折叠区完全一致的交互
            const keymapHeader = $('izKeymapHeader');
            const keymapBody = $('izKeymapBody');
            const keymapArrow = $('izKeymapArrow');
            const keymapHint = $('izKeymapHint');
            if (keymapHeader && keymapBody) {
                wireCollapseA11y(keymapHeader, keymapBody);
                keymapHeader.addEventListener('click', () => {
                    const isOpen = keymapBody.classList.contains('open');
                    keymapBody.classList.toggle('open');
                    keymapArrow.classList.toggle('open');
                    keymapHint.innerHTML = isOpen ? '点右侧按键即可改绑' : '点击收起';
                });
            }

            $('iznToFixedBtn').addEventListener('click', () => {
                config.zoomMode = 'fixed';
                saveConfig();
                syncZoomModes();
                updateDetailState();
                showSaveToast('已切到固定倍数模式');
            });

            $('izBiliWrap').addEventListener('click', (e) => {
                e.stopPropagation();
                const newState = !bilibiliVolumeModule.isEnabled;
                bilibiliVolumeModule.setEnabled(newState);
                biliToggle.classList.toggle('active', newState);
                showSaveToast(`B站播放器辅助 ${newState ? '已启用' : '已禁用'}`);
            });
            let keyRecording = null;
            config.keymap = normalizeKeymap(config.keymap);   // 兜底，避免旧配置缺字段
            function stopKeyRecord() {
                if (!keyRecording) return;
                window.removeEventListener('keydown', onKeyRecord, true);
                keyRecording = null;
            }
            // 录制：捕获阶段拦截，避免被面板自身的 Esc/其它快捷键吃掉
            function onKeyRecord(e) {
                if (!keyRecording) return;
                e.preventDefault();
                e.stopPropagation();
                if (e.key === 'Escape') { stopKeyRecord(); renderKeymap(); return; }
                if (['Control', 'Shift', 'Alt', 'Meta', 'CapsLock', 'Dead', 'Unidentified'].indexOf(e.key) >= 0) return;
                const k = e.key;
                // 一个键只归一个动作：先从其它动作里摘掉，避免同一个键绑两处
                // （若该键原本绑在别的动作上，提示去向，用户不会疑惑「原来的键怎么失效了」）
                // 本次动作的旧键先留存：让出者优先「接手旧键」（换键语义），其次才回退默认键。
                const oldKeysOfMover = (config.keymap[keyRecording] || []).slice();
                const stolen = [];
                Object.keys(config.keymap).forEach(function (a) {
                    if (a !== keyRecording) {
                        const before = (config.keymap[a] || []).length;
                        config.keymap[a] = (config.keymap[a] || []).filter(function (x) { return x !== k; });
                        if (config.keymap[a].length < before) stolen.push(a);
                    }
                });
                config.keymap[keyRecording] = [k];
                // 让出后若原动作变空（「未设置」）：
                //   ① 优先接手本次动作换下来的旧键（如 resetZoom 抢走 s → saveImage 得到 resetZoom 原来的 0）；
                //   ② 否则回退到它的默认键（前提：该默认键未被任何动作占用）。
                const usedKeys = new Set();
                Object.keys(config.keymap).forEach(function (a) {
                    (config.keymap[a] || []).forEach(function (x) { usedKeys.add(x); });
                });
                const restored = [];
                stolen.forEach(function (a) {
                    if ((config.keymap[a] || []).length) return;
                    // ① 换键：从本次动作的旧键里取一个仍空闲的
                    const sw = oldKeysOfMover.filter(function (x) { return x !== k && !usedKeys.has(x); });
                    if (sw.length) {
                        config.keymap[a] = [sw[0]];
                        usedKeys.add(sw[0]);
                        restored.push({ a: a, kind: 'swap', keys: [sw[0]] });
                        return;
                    }
                    // ② 退默认：默认键未被占用则用它
                    const free = (KEYMAP_DEFAULTS[a] || []).filter(function (x) { return !usedKeys.has(x); });
                    if (!free.length) return;
                    config.keymap[a] = free.slice();
                    free.forEach(function (x) { usedKeys.add(x); });
                    restored.push({ a: a, kind: 'default', keys: free.slice() });
                });
                saveConfig();
                saveGlobalKeymap(config.keymap);   // ★ 键位全局：同步写入全局键
                stopKeyRecord();
                renderKeymap();
                if (stolen.length) {
                    const nameOf = function (a) {
                        const d = KEYMAP_ACTION_DEFS.find(function (x) { return x.key === a; });
                        return d ? d.name : a;
                    };
                    let msg = '「' + k + '」已从「' + nameOf(stolen[0]) + '」移到当前动作';
                    const r0 = restored[0];
                    if (r0 && r0.kind === 'swap') {
                        msg += '；「' + nameOf(r0.a) + '」自动接手了原键 ' + r0.keys.map(displayKeyName).join(' / ');
                    } else if (r0) {
                        msg += '；「' + nameOf(r0.a) + '」已恢复默认键 ' + r0.keys.map(displayKeyName).join(' / ');
                    } else {
                        // 换键与默认键都不可用 → 无法自动回退；明确告知「去哪恢复」，避免用户不知原动作为何失效
                        const lost = stolen.filter(function (a) { return (config.keymap[a] || []).length === 0; });
                        if (lost.length) {
                            msg += '；「' + nameOf(lost[0]) + '」已失去快捷键，点它的键帽可重新设置';
                        }
                    }
                    showSaveToast(msg);
                }
            }
            if (keymapGrid) {
                renderKeymap();
                keymapGrid.addEventListener('click', function (e) {
                    const btn = (e.target && e.target.closest) ? e.target.closest('.iz-key-cap') : null;
                    if (!btn) return;
                    // ★ 两项「全局快捷键」不属于动作键位表（那套是 `config.keymap`，按站点存）：
                    //   走各自的录制路径，改完由 renderHoldTrigger / renderMasterHotkey 一并刷新三处键帽。
                    const g = btn.dataset.kmGlobal;
                    if (g) {
                        stopKeyRecord();
                        if (g === 'master') startMasterKeyRecord(btn);
                        else if (g === 'hold') startHoldKeyRecord(btn);
                        return;
                    }
                    stopKeyRecord();
                    keyRecording = btn.dataset.km;
                    btn.classList.add('recording');
                    btn.textContent = '按下按键…';
                    window.addEventListener('keydown', onKeyRecord, true);
                });
                // 恢复默认键位（只动键表，不动其它设置）
                const kmReset = $('izKeymapResetBtn');
                if (kmReset) kmReset.addEventListener('click', function () {
                    if (!confirm('把所有按键恢复为默认键位？')) return;
                    config.keymap = normalizeKeymap(null);
                    saveConfig();
                    saveGlobalKeymap(config.keymap);   // ★ 键位全局：默认键位也要落全局键
                    // ★ 两项「全局快捷键」一并复位（只动键，不动功能开关）
                    masterHotkey.key = MASTER_HOTKEY_DEFAULT.key;
                    saveMasterHotkey();
                    holdTrigger.key = HOLD_TRIGGER_DEFAULT.key;
                    saveHoldTrigger();
                    stopKeyRecord();
                    renderHoldTrigger();
                    renderMasterHotkey();
                    showSaveToast('已恢复默认键位');
                });
            }
        }

        // 诊断信息：把排障要看的环境事实汇成一段纯文本，用户复制粘贴即可，省去来回追问。
        function buildDiagnosticsText() {
            const L = (zh, en) => (isEnUI() ? en : zh);
            const pack = rulePackState.current || null;
            const meta = rulePackState.meta || {};
            let manager = '-';
            try {
                if (typeof GM_info !== 'undefined') {
                    manager = [GM_info.scriptHandler, GM_info.version].filter(Boolean).join(' ') || '-';
                }
            } catch (e) { }
            const lines = [];
            lines.push('===== HoverVista ' + L('诊断信息', 'diagnostics') + ' =====');
            lines.push(L('脚本版本', 'Version') + ': ' + SCRIPT_VERSION + (HV_DEBUG ? ' (debug)' : ''));
            lines.push(L('脚本管理器', 'Userscript manager') + ': ' + manager);
            lines.push(L('界面语言', 'UI language') + ': ' + getLang() + (globalPrefs.lang === 'zh' || globalPrefs.lang === 'en' ? ' (' + globalPrefs.lang + ')' : ' (auto)'));
            lines.push(L('浏览器', 'Browser') + ': ' + (navigator.userAgent || '-'));
            lines.push(L('当前网站', 'Site') + ': ' + currentDomain);
            lines.push(L('页面地址', 'Page') + ': ' + (function () { try { return location.origin + location.pathname; } catch (e) { return '-'; } })());
            lines.push(L('图片放大', 'Zoom enabled') + ': ' + (isEnabled ? L('已启用', 'yes') : L('已禁用', 'no')));
            lines.push(L('主页策略', 'Homepage') + ': ' + (isHomepageDisabled() ? L('主页不启用', 'excluded') : L('主页正常', 'normal')));
            lines.push(L('最近未触发', 'Last miss') + ': ' + (lastHoverMiss
                ? (trText(lastHoverMiss.reason) + (lastHoverMiss.target ? ' [' + lastHoverMiss.target + ']' : '') + ' · ' + new Date(lastHoverMiss.at).toISOString())
                : L('无记录', 'none')));
            lines.push(L('放大模式', 'Zoom mode') + ': ' + config.zoomMode);
            lines.push(L('预览尺寸', 'Preview size') + ': ' + config.maxWidth + ' × ' + config.maxHeight);
            lines.push(L('显示位置', 'Placement') + ': ' + config.previewPlacement);
            lines.push(L('出现方式', 'Transition') + ': ' + config.previewTransition);
            lines.push(L('规则包', 'Rule pack') + ': ' + (pack ? ('v' + (pack.version || '?')) : L('未加载', 'not loaded'))
                + (pack ? ' / ' + (meta.verified ? L('签名校验通过', 'signature ok') : L('未验证', 'unverified')) : '')
                + (meta.lastError ? ' / ' + L('上次失败', 'last error') + ': ' + meta.lastError : ''));
            let siteRuleCount = 0, siteRuleEnabled = 0;
            try {
                getCustomRules().forEach(function (r) {
                    const domains = String(r.domains || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
                    if (!domains.length || domains.some(function (d) { return currentDomain === d || currentDomain.endsWith('.' + d); })) {
                        siteRuleCount++;
                        if (r.enabled) siteRuleEnabled++;
                    }
                });
            } catch (e) { }
            lines.push(L('本站规则', 'Site rules') + ': '
                + L('站点规则 ', '') + siteRuleEnabled + '/' + siteRuleCount + L(' 条生效', ' enabled')
                + L(' / URL 规则 ', ' / URL rules ') + (config.userUrlRules || []).length + L(' 条', '')
                + L(' / 原图来源 ', ' / source rules ') + activeSourceRules.length + L(' 条', '')
                + L(' / 规则包', ' / pack') + ': ' + ((pack && pack.domains && pack.domains.indexOf(currentDomain) >= 0) ? 1 : 0));
            lines.push(L('键位', 'Keymap') + ': ' + (function () {
                try {
                    const km = config.keymap || {};
                    let n = 0;
                    Object.keys(KEYMAP_DEFAULTS).forEach(function (k) {
                        if ((km[k] || []).join(',') !== KEYMAP_DEFAULTS[k].join(',')) n++;
                    });
                    return n ? L('已自定义 ' + n + ' 项', n + ' customized') : L('默认', 'default');
                } catch (e) { return '-'; }
            })());
            lines.push(L('历史记录', 'History') + ': ' + getHistory().length + L(' 条', ' items'));
            lines.push(L('生成时间', 'Generated at') + ': ' + new Date().toISOString());
            return lines.join('\n');
        }

        // 轻量撤销条：清空历史这种「一点就没」的操作，给 5 秒反悔窗口，不弹原生确认
        function showUndoToast(message, onUndo) {
            let el = overlay.querySelector('.iz-undo-toast');
            if (!el) {
                el = document.createElement('div');
                el.className = 'iz-undo-toast';
                el.setAttribute('role', 'status');
                el.innerHTML = '<span class="iz-undo-msg"></span><button type="button" class="iz-undo-act"></button>';
                (overlay.querySelector('#izConfigPanel') || overlay).appendChild(el);
            }
            const msg = el.querySelector('.iz-undo-msg');
            const act = el.querySelector('.iz-undo-act');
            if (msg) msg.textContent = trText(String(message));
            if (act) act.textContent = isEnUI() ? 'Undo' : '撤销';
            clearTimeout(el._t);
            el.classList.remove('on');
            void el.offsetWidth;
            el.classList.add('on');
            el._t = setTimeout(function () { el.classList.remove('on'); }, 5000);
            if (act) act.onclick = function (e) {
                e.stopPropagation();
                clearTimeout(el._t);
                el.classList.remove('on');
                if (typeof onUndo === 'function') onUndo();
            };
        }

        function wireRestoreAndFeedback() {
            const resetBtn = $('izResetBtn');
            let resetArmed = false, resetTimer = null;
            function disarmReset() {
                if (resetTimer) { clearTimeout(resetTimer); resetTimer = null; }
                resetArmed = false;
                resetBtn.classList.remove('iz-armed');
                resetBtn.textContent = isEnUI() ? 'Reset this site' : '恢复本站默认';
            }
            resetBtn.addEventListener('click', () => {
                if (!resetArmed) {
                    resetArmed = true;
                    resetBtn.classList.add('iz-armed');
                    resetBtn.textContent = isEnUI() ? 'Click again to confirm' : '再点一次确认';
                    resetTimer = setTimeout(disarmReset, 3000);
                    return;
                }
                disarmReset();
                // ★ 键位表是全局配置（跨网站共享），不随「恢复本站默认」一起重置 ——
                //   否则用户在某站误点一次重置，所有网站的自定义键位都会丢。
                const keepKeymap = normalizeKeymap(config.keymap);
                config = { ...defaultConfig };
                config.keymap = keepKeymap;
                saveConfig();
                // 总开关（isEnabled / image_zoom_enabled_<域名>）独立持久化、不在 defaultConfig 里：
                // 恢复默认时须四处一起同步（存储 / 内存变量 / 面板开关 / dock 球），漏一处就状态不一致。
                isEnabled = true;
                storageSet('image_zoom_enabled_' + currentDomain, true);
                try { updateButtonState(); } catch (e) { }   // 同步 dock 球的颜色/状态点
                syncPanelFromState();                        // 面板全部控件（含总开关/出现方式/视频悬停/显示位置）
                updateDetailState();
                renderKeymap();       // 键位区跟随（全局键位未被改动，这里只是重绘）
                showToast('已恢复本站默认设置');
            });

            $('izExportBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                exportConfigToFile();
            });

            const izImportInput = $('izImportInput');
            $('izImportBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                izImportInput.click();
            });
            izImportInput.addEventListener('click', (e) => e.stopPropagation());
            izImportInput.addEventListener('change', (e) => {
                const file = e.target.files && e.target.files[0];
                importConfigFromFile(file, (res) => {
                    // 面板是照打开时的 config 渲染的，逐项同步容易漏；整块重建最稳，
                    // 「站点规则自定义」区也会按导入后的规则重新渲染。
                    const msg = '已导入 ' + res.ok + ' 项配置' + (res.skipped ? '，跳过 ' + res.skipped + ' 项' : '') + ' ✅';
                    closePanel();
                    // 提示必须等面板重建完成后再显示：showToast 在面板开着时会挂进 #izConfigPanel，而这里紧接着 remove 整个 overlay → 提示会随之消失。
                    setTimeout(() => { panelAbort.abort(); overlay.remove(); toggleConfigPanel(); showToast(msg); }, 320);
                });
                e.target.value = '';  // 清空以便连续导入同一个文件
            });

            // 轻量撤销条见 createConfigPanel 作用域的 showUndoToast

            function restoreFocus() {
                const back = overlay.__izReturnFocus;
                overlay.__izReturnFocus = null;
                if (back && back.focus && document.contains(back)) {
                    try { back.focus({ preventScroll: true }); } catch (e) { }
                }
            }
            overlay.__izRestoreFocus = restoreFocus;
            function closePanel() {
                restoreFocus();
                overlay.classList.remove('anim-in');
                overlay.classList.add('anim-out');
                setTimeout(() => {
                    if (!overlay.classList.contains('anim-out')) return;   // 关闭动画期间又被重新打开
                    overlay.style.display = 'none';
                    overlay.classList.remove('anim-out');
                    if (overlay.__izHideTransient) overlay.__izHideTransient();
                    setDockSuppressed(false);
                }, 220);
            }

            $('izCloseBtn').addEventListener('click', closePanel);
            $('izHelpBtn').addEventListener('click', (e) => { e.stopPropagation(); showHelpModal('usage'); });
            $('izChangelogBtn').addEventListener('click', (e) => { e.stopPropagation(); showHelpModal('changelog'); });

            // 复制诊断信息：环境和状态一次给全，报问题时粘贴即可
            $('izDiagBtn').addEventListener('click', (e) => {
                e.stopPropagation();
                copyText(buildDiagnosticsText()).then(function (ok) {
                    showSaveToast(ok
                        ? (isEnUI() ? 'Diagnostics copied ✅' : '诊断信息已复制，粘贴到反馈里即可 ✅')
                        : (isEnUI() ? 'Copy failed, please copy manually' : '复制失败，请手动复制'));
                });
            });

            // 界面语言：全局偏好，切换后整块重建面板（与导入配置同一路径，最稳）
            const langSeg = $('izLangSeg');
            if (langSeg) {
                const cur = (globalPrefs.lang === 'zh' || globalPrefs.lang === 'en') ? globalPrefs.lang : 'auto';
                langSeg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b.dataset.val === cur); });
                langSeg.addEventListener('click', function (e) {
                    const btn = e.target.closest('button[data-val]');
                    if (!btn || btn.dataset.val === cur) return;
                    globalPrefs.lang = btn.dataset.val;
                    saveGlobalPrefs();
                    const msg = getLang() === 'en' ? 'Language: English ✅' : '界面语言已切换 ✅';
                    // 固定浮层（控制球/介绍/说明弹窗）逐个还原后再按新语言重新翻译；面板走整块重建
                    document.querySelectorAll(I18N_ROOTS).forEach(function (el) { restoreI18nDeep(el); });
                    if (isEnUI()) applyI18nAll();
                    closePanel();
                    setTimeout(() => { panelAbort.abort(); overlay.remove(); toggleConfigPanel(); showToast(msg); }, 320);
                });
            }

            // 反馈问题：自动附小尺寸截图（若有预览过图片）+ 预填诊断信息的 GitHub Issue。
            // siteReport=true 时按“站点没放大”归类，带上最近一次未触发判断。
            function openFeedbackIssue(siteReport) {
                // 1) 截图落盘（本地，不上传任何服务器；GitHub 提交时用户自行拖入）
                let shotName = '';
                const shotData = ensurePreviewShotData();
                if (shotData) {
                    shotName = 'hv-feedback-screenshot.png';
                    try {
                        if (typeof GM_download === 'function') {
                            GM_download({ url: shotData, name: shotName, saveAs: false, onerror: function () { } });
                        } else {
                            downloadViaAnchor(shotData, shotName);
                        }
                    } catch (err) { shotName = ''; }
                }

                // 2) 预填 Issue：问题描述 + 复现步骤 + 完整诊断信息（不自动提交）
                const pageUrl = (function () {
                    try { return location.origin + location.pathname; } catch (e) { return currentDomain; }
                })();
                const title = siteReport
                    ? '[站点反馈] ' + currentDomain + ' · 悬停没放大'
                    : '[反馈] ';
                const body = [
                    '### 问题描述',
                    '',
                    siteReport
                        ? '（请描述：鼠标移到哪张图/哪个位置，预期看到什么，实际发生了什么）'
                        : '（请在这里描述遇到的问题）',
                    '',
                    '### 复现步骤',
                    '',
                    '1. 打开：' + pageUrl,
                    '2. 鼠标移到：',
                    '3. 实际结果：',
                    '',
                    '### 诊断信息',
                    '<details>',
                    '<summary>HoverVista 诊断信息（点击展开）</summary>',
                    '',
                    '```text',
                    buildDiagnosticsText(),
                    '```',
                    '',
                    '</details>',
                    '',
                    '### 附件',
                    shotName
                        ? '已自动保存截图 `' + shotName + '`（在浏览器下载目录），请把该图片拖进上面的编辑框一并提交。'
                        : '未能自动截图（最近没有预览过图片或图片受跨域保护），可自行截图后拖进编辑框。',
                    '',
                    '> 只提交公开页面；如果页面需要登录或含隐私，请把网址改成域名，或删掉敏感部分。'
                ].join('\n');
                const url = 'https://github.com/YDGG123/hover-image-zoom/issues/new'
                    + '?title=' + encodeURIComponent(title)
                    + '&body=' + encodeURIComponent(body)
                    + (siteReport ? '&labels=bug' : '');
                let opened = false;
                try {
                    if (typeof GM_openInTab === 'function') {
                        GM_openInTab(url, { active: true });
                        opened = true;
                    }
                } catch (err) { opened = false; }
                if (!opened) {
                    try { opened = !!window.open(url, '_blank'); } catch (err) { opened = false; }
                }
                if (!opened) {
                    copyText(buildDiagnosticsText());
                    showSaveToast('未能自动打开反馈页，诊断信息已复制，请手动新建 Issue');
                    return;
                }
                showSaveToast(shotName ? '已保存截图并打开反馈页' : '已打开反馈页');
            }

            const feedbackButtons = [$('izFeedbackBtn'), $('izSitefitReportBtn')].filter(Boolean);
            feedbackButtons.forEach(function (btn) {
                btn.addEventListener('click', function (e) {
                    e.stopPropagation();
                    openFeedbackIssue(btn.id === 'izSitefitReportBtn');
                });
            });

            $('izSaveBtn').addEventListener('click', function () {
                const btn = $('izSaveBtn');
                if (btn.dataset.busy) return;
                btn.dataset.busy = '1';
                const oldText = btn.textContent;
                btn.textContent = isEnUI() ? 'Saved ✓' : '已保存 ✓';
                btn.classList.add('is-saved');
                // 先让按钮落到完成态，再把面板收起来；关闭动画 220ms，总计约 600ms
                setTimeout(function () {
                    closePanel();
                    setTimeout(function () {
                        btn.textContent = oldText;
                        btn.classList.remove('is-saved');
                        delete btn.dataset.busy;
                    }, 260);
                }, 380);
            });

            overlay.addEventListener('click', (e) => {
                if (e.target === overlay) closePanel();
            });

            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && overlay.style.display === 'flex') closePanel();
            }, { signal: panelAbort.signal });

            // Tab 只在面板内循环，不跑回网页
            document.addEventListener('keydown', (e) => {
                if (e.key !== 'Tab' || overlay.style.display !== 'flex') return;
                const nodes = overlay.querySelectorAll('button,[href],input,select,textarea,[tabindex]:not([tabindex="-1"])');
                const list = Array.prototype.filter.call(nodes, function (el) {
                    return !el.disabled && el.offsetParent !== null;
                });
                if (!list.length) return;
                const first = list[0], last = list[list.length - 1];
                const active = document.activeElement;
                if (e.shiftKey) {
                    if (active === first || active === overlay || !overlay.contains(active)) { e.preventDefault(); last.focus(); }
                } else if (active === last || !overlay.contains(active)) {
                    e.preventDefault(); first.focus();
                }
            }, { signal: panelAbort.signal });

            // 键盘切页：←/→ 在八个分页间循环；输入框、滑杆、下拉里不抢键
            document.addEventListener('keydown', (e) => {
                if (overlay.style.display !== 'flex') return;
                if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
                if (e.altKey || e.ctrlKey || e.metaKey) return;
                const t = e.target;
                if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
                const items = Array.prototype.slice.call(overlay.querySelectorAll('.izn-nav-item'));
                if (!items.length) return;
                const cur = items.findIndex(function (x) { return x.classList.contains('on'); });
                const step = e.key === 'ArrowRight' ? 1 : -1;
                const next = items[(cur < 0 ? 0 : cur + step + items.length) % items.length];
                if (next && next.dataset.view) {
                    e.preventDefault();
                    overlay.__iznGo(next.dataset.view);
                }
            }, { signal: panelAbort.signal });
        }

        // ---- 按原顺序接线 ----
        wireSwitches();
        wireRulePack();
        wireUrlRules();
        wireHistory();
        wireAutoFind();
        wireAdvancedRegex();
        wireContribute();
        wireTipBubble();
        wireNumericParams();
        wireSegments();
        wireIznNav();
        wireKeymap();
        wireRestoreAndFeedback();

        refreshPanelHomepageSection();
        updateDetailState();

        // 关闭/隐藏时统一收尾：撤销条不跨次留存、方向类不带到下次、页内滚动归零
        overlay.__izHideTransient = function () {
            const undo = overlay.querySelector('.iz-undo-toast');
            if (undo) undo.classList.remove('on');
            overlay.querySelectorAll('.izn-view').forEach(function (v) {
                v.classList.remove('dir-next', 'dir-prev');
            });
            if (overlay.__izResetViewScroll) overlay.__izResetViewScroll();
        };
        return overlay;
    }

    function toggleConfigPanel() {
        let overlay = document.getElementById('izModalOverlay');
        if (!overlay) overlay = createConfigPanel();
        if (overlay.style.display === 'flex') {
            overlay.classList.remove('anim-in', 'anim-out');
            overlay.style.display = 'none';
            if (overlay.__izHideTransient) overlay.__izHideTransient();
            if (overlay.__izRestoreFocus) overlay.__izRestoreFocus();
            setDockSuppressed(false);
            return;
        }
        overlay.__izReturnFocus = document.activeElement;
        // 每次打开面板都把「总览」与「全部控件」校正为真实状态（统一入口见 syncPanelFromState）。
        if (overlay.__izCancelSwitch) overlay.__izCancelSwitch();
        clearPackDot();      // 进来就算「看过了」
        if (overlay.__iznGo) overlay.__iznGo('overview', true);
        const syncAll = () => { if (overlay.__izSyncAll) overlay.__izSyncAll(); else if (overlay.__iznSync) overlay.__iznSync(); };
        syncAll();
        setTimeout(syncAll, 80);
        refreshPanelHomepageSection();
        overlay.classList.remove('anim-out');
        overlay.classList.add('anim-in');
        overlay.style.display = 'flex';
        setDockSuppressed(true);
        if (overlay.__izSyncGlide) overlay.__izSyncGlide(true);
        requestAnimationFrame(function () { if (overlay.__izSyncGlide) overlay.__izSyncGlide(true); });
        setTimeout(() => { try { overlay.focus({ preventScroll: true }); } catch (e) { } }, 30);
        setTimeout(() => overlay.classList.remove('anim-in'), 340);
    }


    // 规则包状态原先只在「构建面板」与「手动更新/回滚」后渲染；自动更新完成后若面板正开着，
    // 就会一直显示打开那一刻的过期快照（如仍写着「本站无专属规则」）→ 留一个钩子让自动路径也能刷新。
    // 钩子属于模块作用域：createConfigPanel 里赋值、mainInit 的自动更新回调里调用。
    let refreshPackStatusIfOpen = function () { };
    // 面板里「固定当前版本」开关的渲染钩子：createConfigPanel 里赋值，renderPackStatus / 回滚后调用
    let renderPackPin = function () { };

    // 12. 主初始化
    // 颜色标记：🟢 性能/结构优化区 · 🟡 兼容性相关区（改动需重点测试）· 🔴 hover 放大核心链路（避免直接重构）。
    function mainInit() {
        loadConfig();
        loadHoldTrigger();   // ★ 按住键才触发（全局设置，与按站点配置分开存）
        loadMasterHotkey();  // ★ 总开关快捷键（全局设置）
        loadState();
        injectStyles();
        // ★ 调试钩子：仅在 URL 带 ?hvdebug=1 时暴露，用于端到端验证（如防盗链抓取），不影响正常使用
        try {
            if (/[?&]hvdebug=1/.test(location.search)) {
                // 用户脚本运行在沙箱里，挂到沙箱 window 上外部读不到 → 优先挂 unsafeWindow
                const dbgWin = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;
                dbgWin.__hvDebug = {
                    gmFetchBlobUrl, upgradeImgUrl, buildHdCandidates, sizeHintOf, probeCandidates, pickBestCandidate,
                    buildSizeVariants, collectElementSources, pickLargestSrcset, absUrl, SIZE_FAMILIES, LAZY_SRC_ATTRS,
                    collectDeclarativeSources, extractDeclarativeValue, packSourceRuleToInternal,
                    activeSourceRules: () => activeSourceRules.slice(),
                    isStripLikeImg,                                            // 细长条幅过滤（供端到端验证判据）
                    holdTrigger: () => holdTrigger,                            // ★ 按键才触发：当前设置（enabled/key）
                    holdArmed: () => holdArmed,                                // ★ 按键才触发：闸门此刻是否已打开（预览模式）
                    holdShownSession: () => holdShownSession,                  // ★ 按键才触发：本次许可是否已显示过预览（会话是否已开始）
                    masterHotkey: () => masterHotkey,                          // ★ 总开关快捷键：当前设置（key）
                    isEnabled: () => isEnabled,                                // ★ 本站总开关状态（快捷键用例校验用）
                    rulePackUrls: () => rulePackUrlCandidates(RULE_PACK_URL),   // 规则包取源顺序（主源 + 镜像）
                    rulePackFetchCount: () => rulePackFetchCount,                 // 本轮页面内对规则包取源的请求次数（0 = 未联网）
                    rulePackNeedsRefresh: () => rulePackNeedsRefresh(),           // 启动时是否判定为「需要后台重校验」
                    rulePackMeta: () => rulePackState.meta,                       // 元信息（含 revalidatedAt / 逐域时间戳）
                    rulePackDomains: () => ((rulePackState.current && rulePackState.current.domains) || []).map(function (d) { return d.domain; }),
                    probeCacheSize: () => PROBE_CACHE.size,                     // 探测结果缓存条目数
                    preloadInfo: () => ({ count: preloadCount, urls: Array.from(preloadSeen), suppressed: preloadSuppressed(), enabled: config.galleryPreload !== false }),
                    VERSION: SCRIPT_VERSION,
                    fsm: zoomFSM,                                    // 放大状态机（含 state getter）
                    get config() { return config; },                 // 当前网站配置（只读引用）
                    snapshot() {                                     // 运行时状态一键快照
                        return {
                            version: SCRIPT_VERSION,
                            state: zoomFSM.state,
                            hasActiveZoom: zoomFSM.hasActiveZoom(),
                            config: config
                        };
                    }
                };
            }
        } catch (e) { }
        // ★ UI 入口（dock 控制球/介绍面板/更新弹窗）只在顶层 frame 创建：
        // iframe 里再浮一个控制球既无必要，还会与顶层 UI 重叠、拦截鼠标事件。
        if (IS_TOP) {
            setupScriptMenu();
            if (!isDockHidden()) createDockButton();
            if (isEnabled) {
                const firstRun = !storageGet(INTRO_SEEN_KEY, false);
                setTimeout(showIntroPanel, 180);
                if (firstRun) {
                    // 第一次装：介绍已经把所有基础用法讲完，不再紧跟着弹更新说明；
                    // 直接记为已读，避免下次打开页面又补弹一次。
                    try { storageSet(UPDATE_SEEN_KEY, true); } catch (e) { }
                } else {
                    setTimeout(showUpdateNotice, 260);
                }
            }
        }
        // ★ frame 被卸载（SPA 路由/iframe 移除）时释放仲裁心跳，别让别的 frame 等 TTL
        window.addEventListener('pagehide', () => arbiterStopRenew());

        // ★ 全局 mousemove：坐标权威源（停稳裁决器/心跳/TIMER_FIRE 使用）。
        // 直接写入不节流——handler 本身只有三次赋值，开销可忽略；
        // 停稳裁决器通过 debounce 自身控制频率，无需在此节流。
        document.addEventListener('mousemove', (e) => {
            const x = e.clientX, y = e.clientY;
            const wasResumeBlocked = resumeBlockedUntilMouseMove;
            // ★ 关键修复：切回窗口时浏览器可能补发 mousemove，甚至坐标会发生微小变化。
            // 在恢复保护期间，只接受真正带有物理指针位移的 mousemove。
            // movementX/movementY 是浏览器提供的本次指针位移量；切回窗口产生的补发事件通常为 0。
            const physicalMouseMove = Number(e.movementX || 0) !== 0 || Number(e.movementY || 0) !== 0;
            const movedAfterResume = !wasResumeBlocked || physicalMouseMove;

            // ★ 恢复保护期间，浏览器可能补发“假 mousemove”。
            // 这类事件不仅不能解除保护，也不应污染 lastMouse 的权威坐标；
            // 否则切回窗口时旧坐标可能被补发事件覆盖，后续停稳裁决/心跳会误判。
            if (!wasResumeBlocked || physicalMouseMove) {
                lastMouse.x = x;
                lastMouse.y = y;
                lastMouse.t = Date.now();
                if (hoverWaitIndicator && hoverWaitIndicator.classList.contains('show')) {
                    positionHoverWaitIndicator(x + WAIT_OFFSET_X, y + WAIT_OFFSET_Y);
                }
                pointerInWindow = true;
                browserWindowFocused = true;
            }

            // ★ 切换应用后的恢复保护：没有真实鼠标位移就一直保持阻塞。
            // 防止 Alt+Tab / Finder / 文件管理器切回时自动补发事件再次触发放大。
            if (movedAfterResume) {
                resumeBlockedUntilMouseMove = false;
            }
        }, { passive: true });

        window.addEventListener('resize', debounce(() => {
            invalidateLightboxState();
            // ★ 进出浏览器全屏本身就会改变视口尺寸，会触发 resize。这不是「用户调了窗口大小」，
            //   不能因此把正在看的图收掉（否则一按 F 进全屏，半秒后图自己没了）。
            if (document.fullscreenElement || document.webkitFullscreenElement) return;
            let fsOn = false;
            try { fsOn = zoomFSM.isFsActive(); } catch (e) { }
            if (fsOn) return;
            if (fsExitHoldAt && Date.now() - (fsExitHoldAt.at || 0) < 1500) return;
            if (isEnabled) zoomFSM.dispatch('DISMISS');
        }, 250));

        setupLightboxObserver();
        if (isEnabled) initImages();
        bilibiliVolumeModule.init();         setupGlobalHoverStream(); // ★ mouseover 流 + 停稳裁决器 双保险
        setupHoldTrigger();                  // ★ 按住键才触发：按住闸门键才允许触发，松开即收起
        setupLockPointerDismiss();
        setupFullscreenBlankDismiss();           // ★ 锁定的鼠标解除：任意鼠标键按下即收起
        setupMasterHotkey();                 // ★ 总开关快捷键：按一下启用 / 停用本站
        videoPreviewModule.init();           // ★ 视频悬停预览：滚动/失焦/变形即关闭
        setupHeartbeat();         // ★ 持续复核（PENDING/ACTIVE，带失败容忍，后台页暂停）
        setupBgRuleProxy();
        setupAutoBackgroundHover();
        // ★ 规则包：先用本地缓存立刻生效，再按需后台更新（失败静默降级，不影响基本功能）
        loadRulePackFromStorage();
        // ★ 本地已有「本站命中」且未过期的规则包时不再联网（rulePackNeedsRefresh）：
        //   云端规则不常变，每开一页都探一次既浪费流量，也会让首屏悬停落在「包还没就绪」的窗口里。
        //   需要立刻取新的场景仍有手动「↻ 立即更新」。
        if (config.rulePackAuto && rulePackNeedsRefresh()) {
            setTimeout(function () {
                updateRulePack(false).then(function (r) {
                    refreshPackStatusIfOpen();
                    try { announceRulePackUpdate(r); } catch (e) { }
                });
            }, 1500);
        }
        keymapModule.init();   // ★ 键位系统：Esc 关闭 / +/- 缩放 / 0 原始尺寸
        startObserver();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', mainInit);
    } else {
        mainInit();
    }
})();
