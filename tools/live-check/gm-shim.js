/**
 * 极简 GM_* 垫片：把油猴 API 映射到页面 localStorage / fetch，
 * 供 tools/live-check 在无头 Chromium 里跑真实站点时使用。
 *
 * 只实现 hover-image-zoom.user.js 实际用到的接口：
 *   GM_getValue / GM_setValue / GM_deleteValue / GM_listValues
 *   GM_registerMenuCommand / GM_unregisterMenuCommand
 *   GM_addStyle / GM_info / GM_openInTab / GM_setClipboard
 *   GM_download / GM_xmlhttpRequest
 *
 * 注意：这是测试替身，不是油猴实现。GM_xmlhttpRequest 走 fetch，
 * 因此需要浏览器带 --disable-web-security 才能模拟脚本特权跨域。
 */
(() => {
  const store = window.localStorage;
  const PREFIX = 'gm:';

  window.GM_getValue = (key, fallback) => {
    const raw = store.getItem(PREFIX + key);
    if (raw === null) return fallback;
    try { return JSON.parse(raw); } catch (e) { return raw; }
  };
  window.GM_setValue = (key, value) => store.setItem(PREFIX + key, JSON.stringify(value));
  window.GM_deleteValue = (key) => store.removeItem(PREFIX + key);
  window.GM_listValues = () => Object.keys(store)
    .filter((k) => k.startsWith(PREFIX))
    .map((k) => k.slice(PREFIX.length));

  window.GM_registerMenuCommand = () => 0;
  window.GM_unregisterMenuCommand = () => {};
  window.GM_addStyle = (css) => {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
    return style;
  };
  window.GM_info = {
    script: {
      name: '悬景 · HoverVista',
      version: '0.0.0-live-check',
      namespace: 'https://github.com/YDGG123/hover-image-zoom',
    },
    scriptHandler: 'live-check-shim',
    version: '0.0.0-live-check',
  };
  window.GM_openInTab = (url) => {
    const win = window.open(url, '_blank');
    return { close() { try { win && win.close(); } catch (e) {} } };
  };
  window.GM_setClipboard = (text) => {
    try { navigator.clipboard.writeText(text); } catch (e) {}
  };
  window.GM_download = (options) => {
    try {
      const a = document.createElement('a');
      a.href = options.url;
      a.download = options.name || '';
      a.target = '_blank';
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch (e) {}
  };

  window.GM_xmlhttpRequest = (options) => {
    const controller = new AbortController();
    const timeout = Number(options.timeout) || 0;
    const timer = timeout
      ? setTimeout(() => {
          controller.abort();
          if (options.ontimeout) options.ontimeout({ status: 0, statusText: 'timeout' });
        }, timeout)
      : null;

    fetch(options.url, {
      method: options.method || 'GET',
      headers: options.headers || {},
      body: options.data,
      signal: controller.signal,
      credentials: 'include',
    })
      .then(async (res) => {
        if (timer) clearTimeout(timer);
        const responseHeaders = [...res.headers.entries()]
          .map(([k, v]) => `${k}: ${v}`)
          .join('\r\n');
        let response;
        let responseText = '';
        if (options.responseType === 'blob') {
          response = await res.blob();
        } else if (options.responseType === 'arraybuffer') {
          response = await res.arrayBuffer();
        } else {
          responseText = await res.text();
          response = responseText;
        }
        if (options.onload) {
          options.onload({
            status: res.status,
            statusText: res.statusText,
            responseHeaders,
            response,
            responseText,
            finalUrl: res.url,
          });
        }
      })
      .catch((err) => {
        if (timer) clearTimeout(timer);
        const aborted = String(err && err.name) === 'AbortError';
        if (aborted) {
          if (options.ontimeout) options.ontimeout({ status: 0, statusText: 'timeout' });
        } else if (options.onerror) {
          options.onerror({ status: 0, statusText: String(err) });
        }
      });

    return { abort() { controller.abort(); } };
  };
})();
