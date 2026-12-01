#!/usr/bin/env node
// Legacy rule triage: classify the 325 PhotoShow-derived rule files by what can be
// structurally tested, what is already superseded by a verified v2 pilot, and what is
// outright dead. This is a static/self-test report, not a real-page verification.
//
// The regex-to-sample generator is adapted from the project probe
// `hv-rulepack-generic.mjs`; it only builds a string that the pattern should match.

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const MANIFEST = join(ROOT, 'legacy/photoshow-4.92.2/MANIFEST.json');
const PILOT_DIR = join(ROOT, 'rules/pilot');
const CANDIDATE_DIR = join(ROOT, 'rules/candidates');
const OUT_JSON = join(ROOT, 'legacy/TRIAGE.json');
const OUT_MD = join(ROOT, 'legacy/TRIAGE.md');

// ── regex → a string it should match (adapted from hv-rulepack-generic.mjs) ──
function grow(s, i, add) {
  if (s[i] === '+') { add(); add(); return s[i + 1] === '?' ? i + 2 : i + 1; }
  if (s[i] === '*') { add(); add(); add(); return s[i + 1] === '?' ? i + 2 : i + 1; }
  if (s[i] === '?') return i + 1;
  if (s[i] === '{') {
    const c = s.indexOf('}', i);
    if (c > 0) {
      const m = /^(\d+)(?:,(\d*))?$/.exec(s.slice(i + 1, c));
      const n = m ? parseInt(m[1], 10) : 1;
      for (let k = 0; k < Math.min(n || 1, 4); k++) add();
      return s[c + 1] === '?' ? c + 2 : c + 1;
    }
  }
  return i;
}
function skipQuant(s, i) {
  if (s[i] === '+' || s[i] === '*') return s[i + 1] === '?' ? i + 2 : i + 1;
  if (s[i] === '?') return i + 1;
  if (s[i] === '{') { const c = s.indexOf('}', i); if (c > 0) return s[c + 1] === '?' ? c + 2 : c + 1; }
  return i;
}
function firstAlternative(body) {
  let d = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') { const k = body.indexOf(']', i); if (k > 0) { i = k; continue; } }
    if (c === '(') d++;
    else if (c === ')') d--;
    else if (c === '|' && d === 0) return body.slice(0, i);
  }
  return body;
}
function matchParen(s, start) {
  let d = 0;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') { const k = s.indexOf(']', i); if (k > 0) { i = k; continue; } }
    if (c === '(') d++;
    else if (c === ')') { d--; if (d === 0) return i; }
  }
  return -1;
}
function sampleFromRegex(re, depth = 0) {
  if (depth > 24) return 'a';
  let out = '', i = 0;
  while (i < re.length) {
    const c = re[i];
    if (c === '|') break;
    if (c === '\\') {
      const n = re[i + 1];
      if (n === 'b' || n === 'B') {
        if (n === 'b' && /[a-z0-9_]$/i.test(out)) out += '-';
        i += 2; continue;
      }
      if (n === 'd' || n === 'D') { out += '1'; i += 2; i = grow(re, i, () => { out += '1'; }); continue; }
      if (n === 'w' || n === 'W') { out += 'a'; i += 2; i = grow(re, i, () => { out += 'a'; }); continue; }
      if (n === 's' || n === 'S') { out += '-'; i += 2; i = grow(re, i, () => { out += '-'; }); continue; }
      if (n >= '1' && n <= '9') { out += 'a'; i += 2; continue; }
      out += n; i += 2; continue;
    }
    if (c === '[') {
      const close = re.indexOf(']', i);
      if (close < 0) { i++; continue; }
      const cls = re.slice(i + 1, close);
      out += cls.includes('^') ? 'a' : (cls[0] === '\\' ? (cls[1] === 'd' ? '1' : 'a') : cls[0]);
      i = grow(re, close + 1, () => { out += 'a'; });
      continue;
    }
    if (c === '(') {
      const end = matchParen(re, i);
      if (end < 0) { i++; continue; }
      const inner = re.slice(i + 1, end);
      const isLook = inner.startsWith('?=') || inner.startsWith('?!') || inner.startsWith('?<');
      if (!isLook) out += sampleFromRegex(firstAlternative(inner.startsWith('?:') ? inner.slice(2) : inner), depth + 1);
      i = skipQuant(re, end + 1);
      continue;
    }
    if (c === '^' || c === '$') { i++; continue; }
    if (c === '.') { out += 'a'; i++; i = grow(re, i, () => { out += 'a'; }); continue; }
    i++;
    if (re[i] === '?') { i = skipQuant(re, i); continue; }
    out += c;
    i = grow(re, i, () => { out += c; });
  }
  return out;
}

function sampleUrl(pat) {
  let s;
  try { s = sampleFromRegex(pat); } catch { return null; }
  if (!s) return null;
  if (/^https?:\/\//.test(s)) return s;
  if (s.startsWith('//')) return 'https:' + s;
  return 'https://example.com/' + s.replace(/^\/+/, '');
}

function countGroups(pat) {
  let n = 0;
  for (let i = 0; i < pat.length; i++) {
    const c = pat[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') { const k = pat.indexOf(']', i); if (k > 0) { i = k; continue; } }
    if (c === '(') {
      if (pat[i + 1] !== '?') n++;
      else if (pat[i + 2] === '<' && pat[i + 3] !== '=' && pat[i + 3] !== '!') n++;
    }
  }
  return n;
}
function replacementRefs(rep) {
  const refs = [];
  for (let i = 0; i < rep.length; i++) {
    if (rep[i] !== '$') continue;
    if (rep[i + 1] === '{') {
      const m = /^\{(\d+)\}/.exec(rep.slice(i + 1));
      if (m) refs.push(Number(m[1]));
      continue;
    }
    const m = /^\$(\d{1,2})/.exec(rep.slice(i));
    if (m) refs.push(Number(m[1]));
  }
  return refs;
}
const hasAmbiguousRef = (rep) => /\$[1-9]\d/.test(rep);

const norm = (s) => String(s || '').replace(/^https?:/, '').replace(/\/+$/, '');
function fileDomain(f) { return f.replace(/\.json$/, ''); }
function loadJson(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } }

const manifest = loadJson(MANIFEST);
if (!manifest) throw new Error('manifest missing: ' + MANIFEST);
const pilot = new Set(readdirSync(PILOT_DIR).filter((f) => f.endsWith('.json')).map(fileDomain));
const candidates = new Set(readdirSync(CANDIDATE_DIR).filter((f) => f.endsWith('.json')).map(fileDomain));

// Domains safe to name in the human report. The JSON keeps the full inventory.
const REPORT_ALLOW = new Set([
  '9gag.com', '4chan.org', '500px.com', '123rf.com', 'aliexpress', 'alibaba.com', 'alicdn.com',
  'alibaba-inc.com', 'alimama.com', 'etao.com', 'goofish.com', 'fliggy.com', 'tmall', 'amazon.com',
  'apple.com', 'bestbuy.com', 'bestbuy.ca', 'booth.pm', 'civitai.com', 'curseforge.com',
  'deviantart.com', 'discord.com', 'dlsite.com', 'ebay', 'epicgames.com', 'etsy.com',
  'fanart.tv', 'fandango.com', 'github.com', 'google', 'instagram.com', 'linkedin.com',
  'medium.com', 'newegg', 'ozon.ru', 'perplexity.ai', 'pixiv.net', 'pixivision.net',
  'plurk.com', 'qzone.qq.com', 'rottentomatoes.com', 'sciencedirect.com', 'smzdm.com',
  'target.com', 'tuniu.com', 'twitch.tv', 'v.qq.com', 'wallhaven.cc', 'wattpad.com',
  'xiaomi.com', 'mi.com', 'y.qq.com', 'booking.com', 'ctrip.com', 'dianping.com',
  'duitang.com', 'fengniao.com', 'jandan.net', 'bgm.tv', 'bangumi.tv', 'chii.in',
  'acfun.cn', 'cnu.cc', 'dgtle.com', '58pic.com', '699pic.com', '51miz.com', '51yuansu.com',
  'znzmo.com', 'znztv.com', 'artstation.com', 'bsky.app', 'imgur.com', 'pinterest.com',
  'reddit.com', 'tumblr.com', 'twitter.com', 'vimeo.com', 'youtube.com', 'zhihu.com',
  'douban.com', 'taobao.com', '1688.com', 'jd', 'weibo.com', 'xiaohongshu.com', 'zcool.com.cn',
]);

// Domains already sampled against real pages/CDN and found to have no reproducible
// benefit. Keep them out of the next-test queue so a batch does not get re-run by
// accident; they can be reconsidered only after the site or CDN changes.
const TESTED_NO_BENEFIT = new Set([
  '123rf.com', '500px.com', '58pic.com', '699pic.com', '9gag.com', 'alibaba-inc.com',
  'alibaba.com', 'alimama.com', 'aliexpress', 'bestbuy.ca', 'bestbuy.com', 'booking.com',
  'cnu.cc', 'deviantart.com', 'dgtle.com', 'dianping.com', 'duitang.com', 'epicgames.com', 'etao.com',
  'etsy.com', 'fandango.com', 'fanart.tv', 'fengniao.com', 'fliggy.com', 'goofish.com',
  'jandan.net', 'mi.com', 'ozon.ru', 'plurk.com', 'qzone.qq.com', 'rottentomatoes.com',
  'smzdm.com', 'target.com', 'tumblr.com', 'tuniu.com', 'twitch.tv', 'xiaomi.com',
  'y.qq.com', 'znzmo.com', 'znztv.com',
]);

const pilotTotal = pilot.size;
const summary = {
  generatedAt: new Date().toISOString().slice(0, 10),
  legacyDomains: 0,
  legacyRules: 0,
  hdRules: 0,
  sourceRules: 0,
  cleanRules: 0,
  pilotTotal,
  pilotOverlap: 0,
  pilotDomains: 0,
  candidateDomains: 0,
  structuralDomains: 0,
  structuralRules: 0,
  noopRules: 0,
  inconclusiveRules: 0,
  invalidRules: 0,
  replacementRiskSteps: 0,
  groupOverflowSteps: 0,
  brandKeys: 0,
  domOnlyDomains: 0,
  noRuleDomains: 0,
  testedNoBenefitDomains: [...TESTED_NO_BENEFIT].filter((d) => Boolean(manifest.domains[d])).length,
};
const domains = [];
const priority = [];

for (const [domain, meta] of Object.entries(manifest.domains)) {
  const j = loadJson(join(ROOT, meta.file));
  if (!j) continue;
  const hd = Array.isArray(j.hd) ? j.hd : [];
  const source = Array.isArray(j.source) ? j.source : [];
  const clean = Array.isArray(j.clean) ? j.clean : [];
  summary.legacyDomains++;
  summary.hdRules += hd.length;
  summary.sourceRules += source.length;
  summary.cleanRules += clean.length;
  summary.legacyRules += hd.length + source.length + clean.length;
  if (!domain.includes('.')) summary.brandKeys++;
  if (hd.length === 0 && source.length > 0) summary.domOnlyDomains++;
  if (hd.length + source.length + clean.length === 0) summary.noRuleDomains++;

  const ruleRows = [];
  let domStructural = 0, domNoop = 0, domInconclusive = 0, domInvalid = 0;
  let domRisk = 0, domOverflow = 0;

  for (const r of hd) {
    const steps = Array.isArray(r.steps) ? r.steps : [];
    let matched = false, changed = false, invalid = false, inconclusive = false;
    let risk = false, overflow = false;
    if (!steps.length) invalid = true;
    for (const st of steps) {
      if (!Array.isArray(st) || typeof st[0] !== 'string') { invalid = true; continue; }
      let rx;
      try { rx = new RegExp(st[0], st[1] || ''); } catch { invalid = true; continue; }
      const groups = countGroups(st[0]);
      const refs = replacementRefs(st[2] || '');
      if (hasAmbiguousRef(st[2] || '')) risk = true;
      if (refs.some((n) => n > groups)) overflow = true;
      const sample = sampleUrl(st[0]);
      if (sample == null || !rx.test(sample)) { inconclusive = true; continue; }
      matched = true;
      let out;
      try { out = sample.replace(rx, st[2] || ''); } catch { invalid = true; continue; }
      if (out !== sample) changed = true;
    }
    let status;
    if (invalid) status = 'invalid';
    else if (risk || overflow) status = 'replacement-risk';
    else if (changed) status = 'structural-pass';
    else if (matched) status = 'no-op';
    else status = inconclusive ? 'inconclusive' : 'no-op';

    if (status === 'structural-pass') { domStructural++; summary.structuralRules++; }
    else if (status === 'no-op') { domNoop++; summary.noopRules++; }
    else if (status === 'invalid') { domInvalid++; summary.invalidRules++; }
    else if (status === 'inconclusive') { domInconclusive++; summary.inconclusiveRules++; }
    if (risk || overflow) { domRisk++; domOverflow += overflow ? 1 : 0; summary.replacementRiskSteps++; }
    summary.groupOverflowSteps += overflow ? 1 : 0;

    ruleRows.push({
      id: r.id || null,
      name: r.name || '',
      match: r.match || null,
      steps: steps.length,
      status,
      replacementRisk: risk,
      groupOverflow: overflow,
    });
  }

  let status;
  if (pilot.has(domain)) status = 'verified-pilot';
  else if (candidates.has(domain)) status = 'candidate';
  else if (domStructural > 0) status = 'structural-pass';
  else if (domNoop > 0) status = 'no-op';
  else if (domInvalid > 0) status = 'invalid';
  else status = 'inconclusive';

  if (status === 'verified-pilot') { summary.pilotDomains++; summary.pilotOverlap++; }
  else if (status === 'candidate') summary.candidateDomains++;
  else if (status === 'structural-pass') summary.structuralDomains++;

  const row = {
    domain,
    label: j.label || domain,
    status,
    brandKey: !domain.includes('.'),
    hd: hd.length,
    source: source.length,
    clean: clean.length,
    structural: domStructural,
    noop: domNoop,
    inconclusive: domInconclusive,
    invalid: domInvalid,
    replacementRisk: domRisk,
    groupOverflow: domOverflow,
    rules: ruleRows,
  };
  domains.push(row);

  const DEFERRED = new Set(['jd', 'artstation.com', 'sohu.com', 'flickr.com', '4chan.org', 'civitai.com', 'dlsite.com']);
  if (REPORT_ALLOW.has(domain) && !pilot.has(domain) && !DEFERRED.has(domain) && !TESTED_NO_BENEFIT.has(domain) && domain.includes('.') && domStructural > 0) {
    priority.push(row);
  }
}

priority.sort((a, b) => (b.structural - a.structural) || (b.hd - a.hd) || a.domain.localeCompare(b.domain));

const out = { summary, priority: priority.map((r) => ({ domain: r.domain, label: r.label, hd: r.hd, structural: r.structural, noop: r.noop, replacementRisk: r.replacementRisk })), domains };
writeFileSync(OUT_JSON, JSON.stringify(out, null, 2) + '\n');

const pct = (n, d) => d ? ((n / d) * 100).toFixed(1) + '%' : '0%';
const md = [];
md.push('# Legacy 规则可用性分层');
md.push('');
md.push('> 这是 **静态/结构自测**，不是线上验证。`structural-pass` 只说明规则能匹配自己生成的样本并把 URL 改掉；不能据此说它在真实站点上一定可用。');
md.push('');
md.push('## 先说结论');
md.push('');
md.push(`- 仓库里仍是 **${summary.legacyDomains} 个 legacy 域 / ${summary.legacyRules} 条 legacy 规则**；真正经过真实页面/CDN 验证的 pilot 站点有 **${summary.pilotTotal} 个**，其中 **${summary.pilotOverlap} 个**与 legacy 同名，其余是新增站点。`);
md.push(`- **${summary.structuralRules} 条**规则（${summary.structuralDomains} 个域）通过结构自测，是“可以先拿真实页面抽测”的候选，不是“已经可用”。`);
md.push(`- **${summary.noopRules} 条**规则匹配样本但改不出不同 URL，属于死规则或仅作占位；**${summary.inconclusiveRules} 条**规则连样本都构造不出，暂不下结论。`);
md.push(`- **${summary.replacementRiskSteps} 条**规则存在 \`$1\` 后紧跟数字的替换风险（例如 \`$1700b\` 可能被当成 \`$17\`），其中 **${summary.groupOverflowSteps} 条**引用了不存在的分组；这类规则应优先改成 \`\${1}700b\` 再测。`);
md.push('');
md.push('## 已通过真实验证的站点');
md.push('');
md.push([...pilot].sort().map((d) => `\`${d}\``).join('、') + '。');
md.push('');
md.push('GitHub 目前只有头像规则通过，blob/source 两条仍在候选；Wallhaven 的 5 张样本中 4 张原图返回 200，另 1 张为源站 404，规则命中本身正常。其余站点都至少有一条 `hd` 或 `source` 规则完成页面/CDN 验证。');
md.push('');
md.push('## 分层统计');
md.push('');
md.push('| 指标 | 数量 |');
md.push('|---|---:|');
md.push(`| legacy 域 | ${summary.legacyDomains} |`);
md.push(`| legacy 规则 | ${summary.legacyRules} |`);
md.push(`| 其中 hd / source / clean | ${summary.hdRules} / ${summary.sourceRules} / ${summary.cleanRules} |`);
md.push(`| 已有 v2 pilot 验证 | ${summary.pilotTotal} 站（${summary.pilotOverlap} 个与 legacy 同名） |`);
md.push(`| 结构自测通过 | ${summary.structuralRules} 条 / ${summary.structuralDomains} 域 |`);
md.push(`| 匹配但无变化（死规则） | ${summary.noopRules} 条 |`);
md.push(`| 样本构造不出（未下结论） | ${summary.inconclusiveRules} 条 |`);
md.push(`| 正则/结构非法 | ${summary.invalidRules} 条 |`);
md.push(`| 替换表达式风险 | ${summary.replacementRiskSteps} 条（分组越界 ${summary.groupOverflowSteps} 条） |`);
md.push(`| 品牌式键（无 TLD） | ${summary.brandKeys} 域 |`);
md.push(`| 只有 source / 无 hd | ${summary.domOnlyDomains} 域 |`);
md.push('');
md.push('## 优先真实抽测（按结构通过条数排序，排除已 pilot、品牌键、暂缓与敏感域）');
md.push('');
md.push('| 域 | 规则数 | 结构通过 | 死规则 | 替换风险 |');
md.push('|---|---:|---:|---:|---:|');
for (const r of priority.slice(0, 35)) {
  md.push(`| \`${r.domain}\` | ${r.hd} | ${r.structural} | ${r.noop} | ${r.replacementRisk} |`);
}
md.push('');
md.push('这些只是下一批抽测队列。每个域至少要在真实页面取 3 张图，验证改写后 200、内容类型为图片、尺寸更大；通过后才进 `rules/pilot/`。');
md.push('');
md.push('## 已真实抽测但未得到收益');
md.push('');
md.push('以下域名已经用真实页面/CDN 取样，但没有达到“至少 3 张样本、至少 2 张改写后面积变大”的门槛，暂不进入下一批重复抽测。只有站点结构或 CDN 参数变化时才重新考虑。');
md.push('');
md.push([...TESTED_NO_BENEFIT].filter((d) => manifest.domains[d]).sort().map((d) => `\`${d}\``).join('、') + '。');
md.push('');
md.push('这包含 2026-12-01 两批 20 站批测中的 33 个未通过站，以及此前确认的 Jandan、SMZDM、Twitch、Ozon、Tuniu、Rotten Tomatoes、Fandango 方向。');
md.push('');
md.push('## 不能直接用的类别');
md.push('');
md.push('- **`no-op`**：正则能匹配样本，但替换后 URL 不变；先不要投入验证。');
md.push('- **`replacement-risk`**：`$1` 后紧跟数字，容易错组；先修成 `${1}` 再测。');
md.push('- **`inconclusive`**：样本生成器造不出匹配串，可能规则本身没问题，但必须用真实页面 URL 才能判断。');
md.push('- **品牌式键**：如 `jd`、`tmall`、`ebay` 等没有 TLD 的域，必须先确认运行时域名匹配范围。');
md.push('- **source-only**：依赖页面 DOM 选择器，不能用 CDN 直测替代。');
md.push('');
md.push('## 复现');
md.push('');
md.push('```bash');
md.push('node tools/legacy-triage.mjs');
md.push('```');
md.push('');
md.push(`完整逐域结果在 \`legacy/TRIAGE.json\`；其中包含规则级状态，便于下一轮按域抽测。`);
writeFileSync(OUT_MD, md.join('\n') + '\n');

console.log(`legacy 域: ${summary.legacyDomains}`);
console.log(`legacy 规则: ${summary.legacyRules} (hd ${summary.hdRules} / source ${summary.sourceRules} / clean ${summary.cleanRules})`);
console.log(`pilot 已验证域: ${summary.pilotDomains}`);
console.log(`结构自测通过: ${summary.structuralRules} 条 / ${summary.structuralDomains} 域`);
console.log(`死规则: ${summary.noopRules}；未下结论: ${summary.inconclusiveRules}；非法: ${summary.invalidRules}`);
console.log(`替换风险: ${summary.replacementRiskSteps} 条（分组越界 ${summary.groupOverflowSteps}）`);
console.log(`写出: legacy/TRIAGE.json, legacy/TRIAGE.md`);
