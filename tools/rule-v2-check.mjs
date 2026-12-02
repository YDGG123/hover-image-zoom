#!/usr/bin/env node
/**
 * HoverVista Rule Schema v2 checker
 *
 * 用法：
 *   node tools/rule-v2-check.mjs
 *   node tools/rule-v2-check.mjs --public
 *
 * 不依赖第三方库。只校验 rules/pilot/ 下的 v2 样板，不碰线上 rules/index.json。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const rulesDir = path.join(root, 'rules');
const dirIndex = process.argv.indexOf('--dir');
const pilotDir = dirIndex >= 0 && process.argv[dirIndex + 1]
  ? path.resolve(root, process.argv[dirIndex + 1])
  : path.join(rulesDir, 'pilot');
const sourcesPath = path.join(rulesDir, 'SOURCES.json');
const publicMode = process.argv.includes('--public');

const errors = [];
const warnings = [];
const seenRuleIds = new Map();

function fail(message) {
  errors.push(message);
}

function warn(message) {
  warnings.push(message);
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    fail(`${path.relative(root, file)}: JSON 解析失败：${err.message}`);
    return null;
  }
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value, max = Infinity) {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isValidHttpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function checkRegex(pattern, flags, where) {
  if (typeof pattern !== 'string') {
    fail(`${where}: pattern 必须是字符串`);
    return;
  }
  if (typeof flags !== 'string' || !/^[dgimsuvy]*$/.test(flags)) {
    fail(`${where}: flags 非法：${String(flags)}`);
    return;
  }
  try {
    new RegExp(pattern, flags);
  } catch (err) {
    fail(`${where}: 正则无法编译：${err.message}`);
  }
}

function checkRuleId(id, origin, where) {
  if (!isNonEmptyString(id, 64) || !/^[a-z0-9][a-z0-9._-]{1,63}$/.test(id)) {
    fail(`${where}: id 非法：${String(id)}`);
    return;
  }
  if (origin === 'first-party' && !id.startsWith('hv-')) {
    fail(`${where}: first-party 规则 id 必须以 hv- 开头：${id}`);
  }
  if (seenRuleIds.has(id)) {
    fail(`${where}: 规则 id 重复：${id}（已在 ${seenRuleIds.get(id)} 出现）`);
  } else {
    seenRuleIds.set(id, where);
  }
}

function checkUrlRules(list, origin, where) {
  if (!Array.isArray(list)) {
    fail(`${where}: 必须是数组`);
    return 0;
  }
  if (list.length > 64) fail(`${where}: 规则数超过 64`);
  for (let i = 0; i < list.length; i += 1) {
    const rule = list[i];
    const at = `${where}[${i}]`;
    if (!isObject(rule)) {
      fail(`${at}: 必须是对象`);
      continue;
    }
    checkRuleId(rule.id, origin, at);
    if (!Array.isArray(rule.steps) || rule.steps.length < 1 || rule.steps.length > 60) {
      fail(`${at}: steps 必须是 1..60 个三元组`);
      continue;
    }
    if (rule.match !== undefined) {
      if (typeof rule.match !== 'string' || rule.match.length > 500) {
        fail(`${at}: match 必须是 <=500 字符的字符串`);
      } else {
        checkRegex(rule.match, '', `${at}.match`);
      }
    }
    rule.steps.forEach((step, j) => {
      const stepAt = `${at}.steps[${j}]`;
      if (!Array.isArray(step) || step.length !== 3 || step.some((v) => typeof v !== 'string')) {
        fail(`${stepAt}: 必须是 [pattern, flags, replace] 三个字符串`);
        return;
      }
      checkRegex(step[0], step[1], stepAt);
    });
  }
  return list.length;
}

function checkSourceRules(list, origin, where) {
  if (list === undefined) return 0;
  if (!Array.isArray(list)) {
    fail(`${where}: 必须是数组`);
    return 0;
  }
  if (list.length > 5) fail(`${where}: source 规则最多 5 条`);
  for (let i = 0; i < list.length; i += 1) {
    const rule = list[i];
    const at = `${where}[${i}]`;
    if (!isObject(rule)) {
      fail(`${at}: 必须是对象`);
      continue;
    }
    checkRuleId(rule.id, origin, at);
    if (!isNonEmptyString(rule.selector, 200)) {
      fail(`${at}: selector 必须是 1..200 字符`);
    }
    if (rule.scope !== 'self' && rule.scope !== 'closest' && rule.scope !== 'document') {
      fail(`${at}: scope 必须是 self / closest / document`);
    }
    if (rule.scope === 'document' && !isNonEmptyString(rule.target, 200)) {
      fail(`${at}: document scope 必须提供 1..200 字符的 target`);
    }
    if (rule.target !== undefined && !isNonEmptyString(rule.target, 200)) {
      fail(`${at}: target 必须是 1..200 字符`);
    }
    if (typeof rule.attr !== 'string' || !/^[A-Za-z_:][-A-Za-z0-9_:.]{0,63}$/.test(rule.attr)) {
      fail(`${at}: attr 非法：${String(rule.attr)}`);
    }
    if (!isObject(rule.extract) || typeof rule.extract.type !== 'string') {
      fail(`${at}: extract 必须是对象且含 type`);
    } else if (rule.extract.type === 'json') {
      if (!isNonEmptyString(rule.extract.path, 100)) fail(`${at}: json.path 必须是 1..100 字符`);
    } else if (rule.extract.type === 'urlParam') {
      if (!isNonEmptyString(rule.extract.name, 100)) fail(`${at}: urlParam.name 必须是 1..100 字符`);
      if (rule.extract.decode !== undefined && ![0, 1, 2].includes(rule.extract.decode)) {
        fail(`${at}: urlParam.decode 必须是 0..2`);
      }
    } else if (rule.extract.type !== 'raw') {
      fail(`${at}: extract.type 必须是 raw/json/urlParam`);
    }
    if (rule.maxLength !== undefined) {
      if (!Number.isInteger(rule.maxLength) || rule.maxLength < 1 || rule.maxLength > 16384) {
        fail(`${at}: maxLength 必须是 1..16384 的整数`);
      }
    }
  }
  return list.length;
}

function checkProvenance(prov, sources, where) {
  if (!isObject(prov)) {
    fail(`${where}: provenance 必须是对象`);
    return null;
  }
  const allowedOrigins = ['first-party', 'upstream', 'legacy', 'permission'];
  if (!allowedOrigins.includes(prov.origin)) {
    fail(`${where}: origin 非法：${String(prov.origin)}`);
  }
  if (!isNonEmptyString(prov.sourceRef, 80)) {
    fail(`${where}: sourceRef 必须是 1..80 字符`);
  } else if (!sources.sources || !sources.sources[prov.sourceRef]) {
    fail(`${where}: sourceRef 不在 rules/SOURCES.json：${prov.sourceRef}`);
  }
  if (!isNonEmptyString(prov.license, 80)) {
    fail(`${where}: license 必须是 1..80 字符`);
  }
  if (!['pass', 'fail', 'untested'].includes(prov.verified)) {
    fail(`${where}: verified 必须是 pass/fail/untested`);
  }
  if (prov.verified === 'pass') {
    if (!isNonEmptyString(prov.verifiedAt, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(prov.verifiedAt)) {
      fail(`${where}: verified=pass 时必须提供 YYYY-MM-DD 的 verifiedAt`);
    }
    if (!Array.isArray(prov.evidence) || prov.evidence.length === 0) {
      fail(`${where}: verified=pass 时至少需要一条 evidence`);
    }
  }
  if (prov.evidence !== undefined) {
    if (!Array.isArray(prov.evidence) || prov.evidence.length > 10) {
      fail(`${where}: evidence 必须是 0..10 条数组`);
    } else {
      prov.evidence.forEach((url, i) => {
        if (!isValidHttpUrl(url)) fail(`${where}.evidence[${i}]: 必须是 http(s) URL`);
      });
    }
  }
  if (prov.sourceUrl !== undefined && !isValidHttpUrl(prov.sourceUrl)) {
    fail(`${where}: sourceUrl 必须是 http(s) URL`);
  }
  const source = prov.sourceRef && sources.sources ? sources.sources[prov.sourceRef] : null;
  if (source) {
    if (source.origin !== prov.origin) {
      fail(`${where}: origin 与 SOURCES.json 不一致：${prov.origin} != ${source.origin}`);
    }
    if (source.license !== prov.license) {
      fail(`${where}: license 与 SOURCES.json 不一致：${prov.license} != ${source.license}`);
    }
    if (publicMode && source.allowedInPublicPack !== true) {
      fail(`${where}: 来源 ${prov.sourceRef} 不允许进入公共包`);
    }
    if (publicMode && prov.origin === 'legacy') {
      fail(`${where}: legacy 规则不允许进入公共包`);
    }
  }
  return source;
}

if (!fs.existsSync(sourcesPath)) {
  fail('rules/SOURCES.json 不存在');
}

const sources = fs.existsSync(sourcesPath) ? readJson(sourcesPath) : null;
if (sources) {
  if (sources.schemaVersion !== 1) fail('rules/SOURCES.json: schemaVersion 必须是 1');
  if (!isObject(sources.sources)) {
    fail('rules/SOURCES.json: sources 必须是对象');
  } else {
    for (const [key, source] of Object.entries(sources.sources)) {
      const at = `SOURCES.${key}`;
      if (!isObject(source)) {
        fail(`${at}: 必须是对象`);
        continue;
      }
      if (!['first-party', 'upstream', 'legacy', 'permission'].includes(source.origin)) {
        fail(`${at}: origin 非法`);
      }
      if (!isNonEmptyString(source.license, 80)) fail(`${at}: license 必须是字符串`);
      if (typeof source.allowedInPublicPack !== 'boolean') {
        fail(`${at}: allowedInPublicPack 必须是布尔值`);
      }
      if (source.origin === 'legacy' && source.allowedInPublicPack !== false) {
        fail(`${at}: legacy 来源必须 allowedInPublicPack=false`);
      }
      if (source.url !== undefined && !isValidHttpUrl(source.url)) {
        fail(`${at}: url 必须是 http(s) URL`);
      }
    }
  }
}

const files = fs.existsSync(pilotDir)
  ? fs.readdirSync(pilotDir).filter((name) => name.endsWith('.json')).sort()
  : [];

if (files.length === 0) {
  fail(`${path.relative(root, pilotDir)} 下没有 v2 规则文件`);
}

let ruleCount = 0;
for (const name of files) {
  const file = path.join(pilotDir, name);
  const data = readJson(file);
  if (!data) continue;
  const where = path.relative(root, file).replaceAll('\\', '/');
  if (data.schemaVersion !== 2) fail(`${where}: schemaVersion 必须是 2`);
  if (!isNonEmptyString(data.domain, 255)) fail(`${where}: domain 非法`);
  if (!sources) continue;
  const source = checkProvenance(data.provenance, sources, `${where}.provenance`);
  const origin = data.provenance && data.provenance.origin;
  if (!Array.isArray(data.hd)) fail(`${where}: hd 必须是数组`);
  if (!Array.isArray(data.clean)) fail(`${where}: clean 必须是数组`);
  if (Array.isArray(data.hd)) ruleCount += checkUrlRules(data.hd, origin, `${where}.hd`);
  if (Array.isArray(data.clean)) ruleCount += checkUrlRules(data.clean, origin, `${where}.clean`);
  if (data.source !== undefined) ruleCount += checkSourceRules(data.source, origin, `${where}.source`);
  if (source && publicMode && data.provenance.verified !== 'pass') {
    fail(`${where}: 公共包中的规则必须 verified=pass`);
  }
}

if (warnings.length) {
  for (const message of warnings) console.warn(`WARN ${message}`);
}
if (errors.length) {
  for (const message of errors) console.error(`FAIL ${message}`);
  console.error(`\n规则 v2 校验失败：${errors.length} 个问题`);
  process.exitCode = 1;
} else {
  console.log(`规则 v2 校验通过：${files.length} 个文件，${ruleCount} 条规则${publicMode ? '（public gate）' : ''}`);
}
