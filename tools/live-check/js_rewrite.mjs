#!/usr/bin/env node
/**
 * 地址改写的「计算器」：给规则和一批 URL，按脚本运行时的方式算出改写结果。
 *
 * 存在的意义：探针（Python）不能自己用 Python 正则模拟 JS 的 replace，
 * 分组引用语义（$1 / $18 回退 / ${} 不支持）差一点就会把结论判反。
 * 这里直接跑真的 String.prototype.replace，和脚本、和浏览器完全一致。
 *
 * 用法（stdin 进、stdout 出）：
 *   echo '{"steps":[[".+_\\\\d+","",  "$1800"]],"loop":false,"urls":["…"]}' | node js_rewrite.mjs
 * 输出：{"results":[{"url":"…","rewritten":"…","applied":true}]}
 */

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { buf += d; });
process.stdin.on('end', () => {
  let payload;
  try {
    payload = JSON.parse(buf);
  } catch (e) {
    process.stdout.write(JSON.stringify({ error: 'bad-json: ' + e.message, results: [] }));
    return;
  }

  const rawSteps = Array.isArray(payload.steps) ? payload.steps : [];
  const urls = Array.isArray(payload.urls) ? payload.urls : [];
  const loop = payload.loop === true;

  // step 允许 [pattern, flags, replace] 或 [pattern, replace]
  const steps = [];
  for (const st of rawSteps) {
    if (!Array.isArray(st) || typeof st[0] !== 'string') continue;
    const is3 = st.length > 2;
    const pattern = st[0];
    const flags = is3 ? (typeof st[1] === 'string' ? st[1] : '') : '';
    const replace = is3 ? (typeof st[2] === 'string' ? st[2] : '') : (typeof st[1] === 'string' ? st[1] : '');
    try {
      steps.push([new RegExp(pattern, flags.replace(/[^gimsuy]/g, '')), replace]);
    } catch {
      // 正则编译不了就跳过，和脚本加载规则时的行为一致
    }
  }

  const results = urls.map((url) => {
    const input = String(url);
    let u = input;
    let prev;
    do {
      prev = u;
      for (const [re, rep] of steps) {
        try { u = u.replace(re, rep); } catch { /* 单条失败不影响其它 */ }
      }
    } while (loop && u !== prev);
    return { url: input, rewritten: u, applied: u !== input };
  });

  process.stdout.write(JSON.stringify({ results, stepCount: steps.length }));
});