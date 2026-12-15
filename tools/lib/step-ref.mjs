/**
 * 替换串（String.prototype.replace 的第二个参数）行为解析（零依赖）
 *
 * 目的：规则里的 `replace` 最终交给浏览器原生的 replace 执行，所以判定必须
 * 对齐 ECMAScript 的 GetSubstitution，而不是凭「看起来像分组引用」猜。
 *
 * 实测常见误区（Node/V8 与浏览器一致）：
 *   "$1800"  → 分组 1 + 字面量 "800"      （两位组号越界，自动回退成一位）
 *   "${1}800"→ 原样输出 "${1}800"          （JS 不支持花括号写法，会拼出垃圾地址）
 *   "$0"     → 原样输出 "$0"
 *   "$4"     → 分组不足 4 时原样输出 "$4"
 *
 * 因此本模块把问题分成两类：
 *   error —— 浏览器会把 `$...` 原样留在结果里（或整段丢失），是真正的坏规则；
 *   style —— 运行时结果正确、只是写法含糊（如 $1800），可选优化，不必强改。
 */

/** 数一条正则里有几个「可引用」的捕获组（不含 (?:…)、(?=…)、(?<=…) 这类） */
export function countCaptureGroups(pattern) {
  let n = 0;
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') {
      const close = pattern.indexOf(']', i);
      if (close > 0) { i = close; continue; }
      continue;
    }
    if (c !== '(') continue;
    if (pattern[i + 1] !== '?') { n++; continue; }
    // (?<name>…) 是命名捕获，可以引用；(?<=…)(?<!…) 是断言
    if (pattern[i + 2] === '<' && pattern[i + 3] !== '=' && pattern[i + 3] !== '!') n++;
  }
  return n;
}

/**
 * 一次性算出捕获组总数与「命名组 → 组号」映射。
 * 命名组也占用编号，所以必须按出现顺序累计，不能只看名字列表。
 * @returns {{count: number, named: Record<string, number>}}
 */
export function captureGroupMap(pattern) {
  let count = 0;
  const named = {};
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') {
      const close = pattern.indexOf(']', i);
      if (close > 0) { i = close; continue; }
      continue;
    }
    if (c !== '(') continue;
    if (pattern[i + 1] !== '?') { count++; continue; }
    if (pattern[i + 2] === '<' && pattern[i + 3] !== '=' && pattern[i + 3] !== '!') {
      count++;
      const close = pattern.indexOf('>', i + 3);
      if (close > 0) named[pattern.slice(i + 3, close)] = count;
    }
  }
  return { count, named };
}

const SEVERITY = {
  'brace-syntax': 'error',
  'zero-group': 'error',
  overflow: 'error',
  'unknown-named': 'error',
  'match-prefix': 'warn',
  'match-suffix': 'warn',
  ambiguous: 'style',
};

/**
 * 解析替换串。
 * @param {string} replace  规则里的替换串
 * @param {object} opts
 * @param {number} opts.groupCount     捕获组数量
 * @param {Record<string, number>} [opts.namedGroups] 命名组 → 组号
 * @param {string[]} [opts.captures]   用于推演结果的捕获值（selftest 用），缺省用占位符
 * @returns {{issues: Array, errors: Array, styles: Array, rendered: string}}
 */
export function analyzeReplacement(replace, opts = {}) {
  const rep = typeof replace === 'string' ? replace : '';
  const G = Number(opts.groupCount) || 0;
  const named = opts.namedGroups && typeof opts.namedGroups === 'object' ? opts.namedGroups : {};
  const caps = Array.isArray(opts.captures) ? opts.captures : null;
  const capOf = (n) => (caps ? String(caps[n - 1] ?? '') : `\u0001${n}\u0002`);

  const issues = [];
  let rendered = '';

  for (let i = 0; i < rep.length; i++) {
    const c = rep[i];
    if (c !== '$' || i === rep.length - 1) { rendered += c; continue; }
    const next = rep[i + 1];

    if (next === '$') { rendered += '$'; i++; continue; }
    if (next === '&') { rendered += caps ? (opts.wholeMatch ?? caps.join('')) : '\u0000match\u0000'; i++; continue; }
    if (next === '`') {
      issues.push({ kind: 'match-prefix', severity: SEVERITY['match-prefix'], raw: '$`', at: i });
      rendered += '$`'; i++; continue;
    }
    if (next === "'") {
      issues.push({ kind: 'match-suffix', severity: SEVERITY['match-suffix'], raw: "$'", at: i });
      rendered += "$'"; i++; continue;
    }

    // $<name>
    if (next === '<') {
      const close = rep.indexOf('>', i + 2);
      if (close < 0) { rendered += c; continue; }
      const raw = rep.slice(i, close + 1);
      const name = rep.slice(i + 2, close);
      if (Object.prototype.hasOwnProperty.call(named, name)) { rendered += capOf(named[name]); }
      else {
        issues.push({ kind: 'unknown-named', severity: SEVERITY['unknown-named'], raw, at: i, name });
        // 正则里存在命名组时，未知名字会被替换成空字符串（内容静默丢失）；
        // 完全没命名组时，$< 不被识别，原样输出。两种情况都是坏规则。
        rendered += Object.keys(named).length ? '' : raw;
      }
      i = close;
      continue;
    }

    // ${...}：JS 原生 replace 不认，整段原样输出
    if (next === '{') {
      const close = rep.indexOf('}', i + 2);
      const end = close < 0 ? rep.length - 1 : close;
      const raw = rep.slice(i, end + 1);
      issues.push({ kind: 'brace-syntax', severity: SEVERITY['brace-syntax'], raw, at: i });
      rendered += raw;
      i = end;
      continue;
    }

    // $数字
    if (next >= '0' && next <= '9') {
      let digits = '';
      let j = i + 1;
      while (j < rep.length && rep[j] >= '0' && rep[j] <= '9') { digits += rep[j]; j++; }

      if (digits[0] === '0') {
        issues.push({ kind: 'zero-group', severity: SEVERITY['zero-group'], raw: '$' + digits, at: i, group: 0 });
        rendered += '$' + digits;
        i = j - 1;
        continue;
      }

      const d2 = digits.length >= 2 ? Number(digits.slice(0, 2)) : null;
      const d1 = Number(digits[0]);

      if (d2 !== null && d2 <= G) {
        rendered += capOf(d2) + digits.slice(2);
        i = j - 1;
        continue;
      }
      // 只有一位数字且组号存在：完全干净，不算含糊
      if (digits.length === 1 && d1 <= G) {
        rendered += capOf(d1);
        i = j - 1;
        continue;
      }
      if (d1 <= G) {
        issues.push({
          kind: 'ambiguous', severity: SEVERITY.ambiguous,
          raw: '$' + digits, at: i, group: d1, literal: digits.slice(1),
        });
        rendered += capOf(d1) + digits.slice(1);
        i = j - 1;
        continue;
      }
      issues.push({ kind: 'overflow', severity: SEVERITY.overflow, raw: '$' + digits, at: i, group: d1, groupCount: G });
      rendered += '$' + digits;
      i = j - 1;
      continue;
    }

    // 其它 $x 一律按字面量
    rendered += c;
  }

  return {
    issues,
    errors: issues.filter((x) => x.severity === 'error'),
    styles: issues.filter((x) => x.severity === 'style'),
    warns: issues.filter((x) => x.severity === 'warn'),
    rendered,
  };
}