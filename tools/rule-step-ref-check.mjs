#!/usr/bin/env node
/**
 * 规则替换串校验（零依赖）
 *
 * 用法：
 *   node tools/rule-step-ref-check.mjs            # 扫描 + 报告
 *   node tools/rule-step-ref-check.mjs --selftest # 先与真实引擎交叉验证，再扫描
 *   node tools/rule-step-ref-check.mjs --gate     # 端到端验证：坏规则必须被拦、好规则必须放行
 *   node tools/rule-step-ref-check.mjs --quiet    # 只打印汇总（供 CI 用）
 *   node tools/rule-step-ref-check.mjs --dir a --dir b  # 指定扫描目录（--gate 用）
 *
 * 校验对象：rules/ 下所有规则文件（含 pilot、candidates）里 `steps[2]` 的替换串。
 *
 * 判定口径完全对齐浏览器原生 String.replace：
 *   error —— 浏览器会把 `$...` 原样写进地址（花括号写法、$0、越界组号、未知名分组）；
 *   style —— 结果正确只是写法含糊（如 $1800 = 分组1 + "800"），只提示不阻断；
 *   warn  —— $` / $' 会把前后文拼进地址，极罕见，单独提示。
 *
 * 任何 error 都以退出码 1 结束，供 CI 使用。
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { captureGroupMap, analyzeReplacement } from './lib/step-ref.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const doSelftest = argv.includes('--selftest');
const doGate = argv.includes('--gate');
const quiet = argv.includes('--quiet');
const dirArgs = [];
for (let i = 0; i < argv.length; i++) if (argv[i] === '--dir' && argv[i + 1]) dirArgs.push(argv[++i]);

// ────────────────────────── 自测：与真实引擎逐条对拍 ──────────────────────────
function selftest() {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const cases = [
    'plain', '', '$1', '$2', '$9', '$0', '$00', '$$', '$&', '$1$2', '$12', '$10', '$18',
    '$1800', '$1700b', '$12000', '$11', '$110', '$1$', '$', '$a', '$_', 'a$', '$1n1/s1200x1200_$2',
    '${1}', '${1}800', '${12}', '$<nope>', '$<g1>', 'pre_$1_post', '$1$1', '$99', '$9$98',
  ];
  let checks = 0;
  const fails = [];

  for (let G = 0; G <= 9; G++) {
    const pattern = G === 0 ? 'x' : Array.from({ length: G }, (_, i) => `(${letters[i]})`).join('');
    const sample = G === 0 ? 'x' : letters.slice(0, G);
    const caps = G === 0 ? [] : letters.slice(0, G).split('');
    const { count, named } = captureGroupMap(pattern);
    if (count !== G) fails.push(`G=${G} 组数识别错误：${count}`);

    for (const rep of cases) {
      const engine = sample.replace(new RegExp(pattern), rep);
      const got = analyzeReplacement(rep, { groupCount: G, namedGroups: named, captures: caps, wholeMatch: sample }).rendered;
      checks++;
      if (engine !== got) fails.push(`G=${G} rep=${JSON.stringify(rep)} 引擎=${JSON.stringify(engine)} 推演=${JSON.stringify(got)}`);
    }
  }

  // 命名分组：编号必须按出现顺序，不能只看名字
  const namedPattern = '(x)(?<g1>a)(?<g2>b)';
  const { count: nc, named: nm } = captureGroupMap(namedPattern);
  checks++;
  if (nc !== 3 || nm.g1 !== 2 || nm.g2 !== 3) fails.push(`命名组映射错误：count=${nc} named=${JSON.stringify(nm)}`);

  const namedSample = 'xab';
  for (const rep of ['$<g1>-$<g2>', '$<zz>', '$2-$<g1>', '${g1}', '$<g1>$1']) {
    const engine = namedSample.replace(new RegExp(namedPattern), rep);
    const got = analyzeReplacement(rep, { groupCount: nc, namedGroups: nm, captures: ['x', 'a', 'b'], wholeMatch: namedSample }).rendered;
    checks++;
    if (engine !== got) fails.push(`命名 rep=${JSON.stringify(rep)} 引擎=${JSON.stringify(engine)} 推演=${JSON.stringify(got)}`);
  }

  // 分类断言：这些必须被判 error / style / 干净
  const expectError = ['$0', '$00', '${1}', '${1}800', '$<nope>'];
  const expectStyle = ['$12', '$1800', '$1700b', '$12000'];
  const expectClean = ['$1', '$2', '$$', 'plain', '$a', 'a$'];
  const G3 = { groupCount: 3, captures: ['a', 'b', 'c'], wholeMatch: 'abc' };
  for (const rep of expectError) {
    checks++;
    if (!analyzeReplacement(rep, G3).errors.length) fails.push(`应判 error 却放行：${rep}`);
  }
  for (const rep of expectStyle) {
    checks++;
    if (!analyzeReplacement(rep, G3).styles.length || analyzeReplacement(rep, G3).errors.length) fails.push(`应判 style：${rep}`);
  }
  for (const rep of expectClean) {
    const r = analyzeReplacement(rep, G3);
    checks++;
    if (r.errors.length || r.styles.length) fails.push(`应判干净：${rep}（${JSON.stringify(r.issues)}）`);
  }

  // 花括号必须被明确判死：这是旧报告曾经推荐过的错误改法
  checks++;
  if (analyzeReplacement('${1}700b', G3).errors[0]?.kind !== 'brace-syntax') fails.push('${1}700b 未判 brace-syntax');

  if (fails.length) {
    console.error(`✗ 自测失败 ${fails.length} 项（共 ${checks} 项）`);
    for (const f of fails.slice(0, 20)) console.error('  - ' + f);
    process.exit(1);
  }
  console.log(`✓ 自测通过：${checks} 项与浏览器原生 replace 逐字一致`);
}

if (doSelftest) selftest();

// ────────────────────────── 端到端闸门自测 ──────────────────────────
// 证明这道检查真的会拦人：坏规则必须退出码 1，好规则必须退出码 0。
function gateCheck() {
  const self = fileURLToPath(import.meta.url);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'hv-stepgate-'));
  const rule = (steps) => ({
    domain: 'probe.test', label: 'probe', hd: [{ id: 'probe-1', name: '原图还原', steps }], source: [], clean: [],
  });
  const cases = [
    {
      name: '越界组号必须拦',
      steps: [['(//x\\.test/.+_)\\d+(\\.jpg)', '', '$3$2']],
      want: 1,
    },
    {
      name: '花括号写法必须拦',
      steps: [['(//x\\.test/.+_)\\d+(\\.jpg)', '', '${1}800$2']],
      want: 1,
    },
    {
      name: '$0 必须拦',
      steps: [['(//x\\.test/.+_)\\d+(\\.jpg)', '', '$0$2']],
      want: 1,
    },
    {
      name: '未知命名分组必须拦',
      steps: [['(//x\\.test/.+_)\\d+(\\.jpg)', '', '$<nope>$2']],
      want: 1,
    },
    {
      name: '$1800 这类安全写法必须放行',
      steps: [['(//x\\.test/.+_)\\d+(\\.jpg)', '', '$1800$2']],
      want: 0,
    },
    {
      name: '普通多分组写法必须放行',
      steps: [['(//x\\.test/.+_)\\d+(\\.jpg)', '', '$1$2'], ['//thumb/', '/big/']],
      want: 0,
    },
  ];

  let failed = 0;
  for (const c of cases) {
    const dir = fs.mkdtempSync(path.join(base, 'case-'));
    fs.writeFileSync(path.join(dir, 'probe.test.json'), JSON.stringify(rule(c.steps), null, 2));
    let code = 0;
    try {
      execFileSync(process.execPath, [self, '--dir', dir, '--quiet'], { stdio: 'pipe' });
    } catch (e) {
      code = typeof e.status === 'number' ? e.status : 1;
    }
    if (code !== c.want) {
      failed++;
      console.error(`  ✗ ${c.name}：期望退出码 ${c.want}，实际 ${code}`);
    }
  }
  fs.rmSync(base, { recursive: true, force: true });
  if (failed) {
    console.error(`✗ 闸门自测失败 ${failed} 项（共 ${cases.length} 项）`);
    process.exit(1);
  }
  console.log(`✓ 闸门自测通过：${cases.length} 个用例的拦截/放行都符合预期`);
}

if (doGate) gateCheck();

// ────────────────────────── 扫描规则文件 ──────────────────────────
const dirs = dirArgs.length ? dirArgs : ['rules', 'rules/pilot', 'rules/candidates'];
// rules/<domain>.json 是 pilot 的逐字节副本；同名时只扫 pilot，避免同一份规则被算两次
const pilotAbs = path.join(root, 'rules/pilot');
const pilotNames = (!dirArgs.length && fs.existsSync(pilotAbs))
  ? new Set(fs.readdirSync(pilotAbs).filter((f) => f.endsWith('.json')))
  : new Set();
const seen = new Set();
const errors = [];
const styles = [];
const warns = [];
let files = 0;
let steps = 0;

for (const dir of dirs) {
  const abs = path.isAbsolute(dir) ? dir : path.join(root, dir);
  if (!fs.existsSync(abs)) continue;
  const isTopRules = abs === path.join(root, 'rules');
  for (const name of fs.readdirSync(abs).filter((f) => f.endsWith('.json'))) {
    if (isTopRules && pilotNames.has(name)) continue;
    const file = path.join(abs, name);
    if (seen.has(file)) continue;
    seen.add(file);
    let json;
    try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (!json || typeof json !== 'object') continue;
    const hasRules = ['hd', 'source', 'clean'].some((k) => Array.isArray(json[k]));
    if (!hasRules) continue; // index.json / SOURCES.json / highlights.json 之类不是规则文件
    files++;
    for (const phase of ['hd', 'source', 'clean']) {
      const list = Array.isArray(json[phase]) ? json[phase] : [];
      list.forEach((rule, ri) => {
        const ruleSteps = Array.isArray(rule.steps) ? rule.steps : [];
        ruleSteps.forEach((step, si) => {
          if (!Array.isArray(step) || typeof step[0] !== 'string') return;
          if (typeof step[2] !== 'string') return;
          steps++;
          const { count, named } = captureGroupMap(step[0]);
          const r = analyzeReplacement(step[2], { groupCount: count, namedGroups: named });
          const where = {
            file: path.relative(root, file),
            phase,
            ruleId: rule.id || `#${ri}`,
            step: si,
            groupCount: count,
            replace: step[2].length > 120 ? step[2].slice(0, 117) + '…' : step[2],
          };
          for (const issue of r.errors) errors.push({ ...where, ...issue });
          for (const issue of r.styles) styles.push({ ...where, ...issue });
          for (const issue of r.warns) warns.push({ ...where, ...issue });
        });
      });
    }
  }
}

const describe = (x) => {
  const map = {
    'brace-syntax': '花括号写法不被支持，会原样拼出 ${…}',
    'zero-group': '$0 不是分组引用，会原样留下',
    overflow: '引用了不存在的分组，会原样留下',
    'unknown-named': '引用了不存在的命名分组，会原样留下',
    ambiguous: '写法含糊但结果正确（一位组号 + 数字字面量）',
    'match-prefix': '$` 会把匹配前的整段内容拼进地址',
    'match-suffix': "$' 会把匹配后的整段内容拼进地址",
  };
  return `${map[x.kind] || x.kind}：${x.raw}`;
};

if (!quiet) {
  for (const x of errors) console.log(`✗ ${x.file} · ${x.ruleId} · step${x.step}（${x.groupCount} 组） ${describe(x)}`);
  for (const x of warns) console.log(`! ${x.file} · ${x.ruleId} · step${x.step}（${x.groupCount} 组） ${describe(x)}`);
  for (const x of styles.slice(0, 12)) console.log(`· ${x.file} · ${x.ruleId} · step${x.step}（${x.groupCount} 组） ${describe(x)}`);
  if (styles.length > 12) console.log(`· …另有 ${styles.length - 12} 处同类写法省略`);
  console.log('');
}

console.log(`扫描 ${files} 个规则文件 / ${steps} 个替换串`);
console.log(`真问题（error）: ${errors.length}；写法提示（style）: ${styles.length}；风险提示（warn）: ${warns.length}`);

if (errors.length) {
  console.error(`FAIL 有 ${errors.length} 处替换串会被浏览器原样吐出，必须先修`);
  process.exit(1);
}
console.log('PASS 替换串全部符合浏览器原生行为');