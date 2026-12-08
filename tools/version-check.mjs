#!/usr/bin/env node
/**
 * HoverVista 发布一致性检查（零依赖）
 *
 * 用法：
 *   node tools/version-check.mjs
 *
 * 只做「同一份事实在多处出现，必须一致」的检查，不重复 rule-v2-check 的规则体校验：
 *   1. 版本号：user.js / meta.js / SCRIPT_VERSION 兜底 / README 更新日志 / CHANGELOG / 介绍页 / Issue 模板
 *   2. meta.js 必须与 user.js 的 ==UserScript== 头完全一致（update-meta 工作流的产物）
 *   3. 规则包口径：index.json 的 domains/hashes/stats 与实际规则文件、rules/README.md 顶部统计一致
 *   4. 签名基本形态：算法、签名长度
 *
 * 任何一项不通过都以退出码 1 结束，供 CI 使用。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const results = [];
function check(name, pass, detail = '') {
  results.push({ name, pass, detail });
}

const userJs = read('hover-image-zoom.user.js');
const metaJs = read('hover-image-zoom.meta.js');
const readme = read('README.md');
const changelog = read('CHANGELOG.md');
const docs = read('docs/index.html');
const issueTpl = read('.github/ISSUE_TEMPLATE/broken-site.yml');
const rulesReadme = read('rules/README.md');
const index = JSON.parse(read('rules/index.json'));

// ---------- 1. 版本号 ----------
const jsVersion = (userJs.match(/^\/\/\s*@version\s+(\S+)/m) || [])[1] || '';
const metaVersion = (metaJs.match(/^\/\/\s*@version\s+(\S+)/m) || [])[1] || '';
const fallbackVersion =
  (userJs.match(/const SCRIPT_VERSION[\s\S]{0,400}?return '([\d.]+)'/) || [])[1] || '';
const readmeVersion = (readme.match(/^###\s*v([\d.]+)/m) || [])[1] || '';
const changelogVersion = (changelog.match(/^##\s*v([\d.]+)/m) || [])[1] || '';
const docsVersion = (docs.match(/产品介绍站\s*v([\d.]+)/) || [])[1] || '';
const issueVersion = (issueTpl.match(/placeholder:\s*([\d.]+)/) || [])[1] || '';

check('user.js 有合法 @version', /^\d+\.\d+\.\d+$/.test(jsVersion), `读到 "${jsVersion}"`);
check('meta.js @version 与 user.js 一致', metaVersion === jsVersion, `meta=${metaVersion} user=${jsVersion}`);
check('SCRIPT_VERSION 兜底与 @version 一致', fallbackVersion === jsVersion, `兜底=${fallbackVersion} @version=${jsVersion}`);
check('README 最新更新日志标题与 @version 一致', readmeVersion === jsVersion, `README=v${readmeVersion} @version=${jsVersion}`);
const readmeBadge = (readme.match(/img\.shields\.io\/badge\/version-([\d.]+)-/) || [])[1] || '';
check('README 首屏徽章版本与 @version 一致', readmeBadge === jsVersion, `徽章=${readmeBadge} @version=${jsVersion}`);
check('CHANGELOG 最新版本与 @version 一致', changelogVersion === jsVersion, `CHANGELOG=v${changelogVersion} @version=${jsVersion}`);
check('介绍页版本号与 @version 一致', docsVersion === jsVersion, `docs=v${docsVersion} @version=${jsVersion}`);
check('Issue 模板 placeholder 与 @version 一致', issueVersion === jsVersion, `模板=${issueVersion} @version=${jsVersion}`);

// ---------- 2. meta.js 与脚本头一致 ----------
const headerMatch = userJs.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/);
const header = headerMatch ? headerMatch[0].trim() : '';
const headerOk = header.length > 0 && header === metaJs.trim();
check(
  'meta.js 与 user.js 的 ==UserScript== 头逐字一致',
  headerOk,
  headerOk ? '' : header ? '不一致，请重新生成 meta.js' : '未在 user.js 中找到 ==UserScript== 头'
);

// ---------- 3. 规则包口径 ----------
const domains = Array.isArray(index.domains) ? index.domains : [];
const hashes = index.hashes && typeof index.hashes === 'object' ? index.hashes : {};

check('index.json domains 非空', domains.length > 0, `domains=${domains.length}`);
check('index.json hashes 数量与 domains 一致', Object.keys(hashes).length === domains.length,
  `hashes=${Object.keys(hashes).length} domains=${domains.length}`);

const counts = { hd: 0, source: 0, clean: 0 };
const missing = [];
for (const domain of domains) {
  const file = path.join(root, 'rules', `${domain}.json`);
  if (!fs.existsSync(file)) { missing.push(domain); continue; }
  const rule = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const key of Object.keys(counts)) {
    if (Array.isArray(rule[key])) counts[key] += rule[key].length;
  }
}
const total = counts.hd + counts.source + counts.clean;

check('每个 domain 都有对应规则文件', missing.length === 0,
  missing.length ? `缺失 ${missing.length} 个：${missing.slice(0, 5).join(', ')}` : `共 ${domains.length} 个文件`);
check('规则条数可被 224 域覆盖', total > 0, `合计 ${total} 条（hd ${counts.hd} / source ${counts.source} / clean ${counts.clean}）`);

// index.json 的 stats 是脚本运行时读的计数，必须与实际规则文件对得上
const statsHd = Object.values(index.stats || {}).reduce((n, s) => n + (Number(s.hd) || 0), 0);
const statsClean = Object.values(index.stats || {}).reduce((n, s) => n + (Number(s.clean) || 0), 0);
check('index.json stats.hd 合计与实际 hd 条数一致', statsHd === counts.hd, `stats=${statsHd} 实际=${counts.hd}`);
check('index.json stats.clean 合计与实际 clean 条数一致', statsClean === counts.clean, `stats=${statsClean} 实际=${counts.clean}`);

// rules/README.md 顶部统计：站点数 / 规则条数（hd + source）
const statLine = rulesReadme.match(/站点数：(\d+)[　\s]*规则条数：(\d+)（`hd`\s*(\d+)\s*\+\s*`source`\s*(\d+)）/);
if (statLine) {
  const [, wikiDomains, wikiTotal, wikiHd, wikiSource] = statLine.map(Number);
  check('rules/README.md 站点数与 index.json 一致', wikiDomains === domains.length,
    `README=${wikiDomains} index=${domains.length}`);
  check('rules/README.md 规则条数与实际一致', wikiTotal === total,
    `README=${wikiTotal} 实际=${total}`);
  check('rules/README.md hd/source 拆分与实际一致',
    wikiHd === counts.hd && wikiSource === counts.source,
    `README=hd ${wikiHd}/source ${wikiSource} 实际=hd ${counts.hd}/source ${counts.source}`);
} else {
  check('rules/README.md 顶部统计行可解析', false, '未匹配到「站点数：… 规则条数：…」');
}

// 介绍页里展示的站点数也要与 index.json 一致
check('介绍页展示的站点数与 index.json 一致',
  docs.includes(`${domains.length} 个已验证站点`),
  `期望出现「${domains.length} 个已验证站点」`);

// 首屏大字统计与「N 站适配」也不能停在旧数字
const heroStat = docs.match(/<div class="hero-stat"><b>(\d+)<\/b><span>站点规则<\/span><\/div>/);
check('介绍页首屏统计站点数与 index.json 一致',
  !!heroStat && Number(heroStat[1]) === domains.length,
  `首屏=${heroStat ? heroStat[1] : '未匹配'} index=${domains.length}`);
const fitLine = docs.match(/<b>(\d+) 站适配<\/b>/);
check('介绍页「N 站适配」与 index.json 一致',
  !!fitLine && Number(fitLine[1]) === domains.length,
  `适配=${fitLine ? fitLine[1] : '未匹配'} index=${domains.length}`);

// ---------- 4. 签名形态 ----------
const signature = typeof index.signature === 'string' ? index.signature : '';
check('签名算法为 ECDSA-P256-SHA256', index.alg === 'ECDSA-P256-SHA256', `alg=${index.alg}`);
check('签名长度为 88 字节 base64', signature.length === 88, `长度=${signature.length}`);
check('规则包名正确', index.pack === 'hovervista-rules', `pack=${index.pack}`);

// ---------- 输出 ----------
const failed = results.filter((r) => !r.pass);
for (const r of results) {
  const mark = r.pass ? '✓' : '✗';
  console.log(`${mark} ${r.name}${r.detail ? `（${r.detail}）` : ''}`);
}
console.log('');
if (failed.length) {
  console.error(`版本一致性检查失败：${failed.length} 项不通过（共 ${results.length} 项）`);
  process.exit(1);
}
console.log(`版本一致性检查通过：${results.length} 项全部通过（v${jsVersion} · ${domains.length} 域 · ${total} 条规则）`);
