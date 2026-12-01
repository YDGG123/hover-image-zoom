#!/usr/bin/env node
/**
 * Legacy 规则发布闸门
 *
 * 用法：
 *   node tools/legacy-check.mjs
 *   node tools/legacy-check.mjs --strict
 *   node tools/legacy-check.mjs --dir rules-v2 --strict
 *
 * 只比对 SHA-256，不读取/输出规则正文。
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'legacy/photoshow-4.92.2/MANIFEST.json');
const strict = process.argv.includes('--strict');
const dirIndex = process.argv.indexOf('--dir');
const rulesDir = dirIndex >= 0 && process.argv[dirIndex + 1]
  ? path.resolve(root, process.argv[dirIndex + 1])
  : path.join(root, 'rules');

if (!fs.existsSync(manifestPath)) {
  console.error(`FAIL legacy manifest 不存在：${path.relative(root, manifestPath)}`);
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const entries = manifest.domains || {};
let legacy = 0;
let rewritten = 0;
let missing = 0;
const legacyDomains = [];
const missingDomains = [];

for (const [domain, entry] of Object.entries(entries)) {
  const file = path.join(rulesDir, `${domain}.json`);
  if (!fs.existsSync(file)) {
    missing += 1;
    missingDomains.push(domain);
    continue;
  }
  const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if (hash === entry.sha256) {
    legacy += 1;
    legacyDomains.push(domain);
  } else {
    rewritten += 1;
  }
}

console.log(`legacy manifest: ${Object.keys(entries).length} 个域`);
console.log(`当前目录: ${path.relative(root, rulesDir) || '.'}`);
console.log(`未改写 legacy: ${legacy}`);
console.log(`已改写: ${rewritten}`);
console.log(`缺失: ${missing}`);

if (legacyDomains.length) {
  const preview = legacyDomains.slice(0, 20).join(', ');
  console.log(`legacy 示例: ${preview}${legacyDomains.length > 20 ? ' …' : ''}`);
}
if (missingDomains.length) {
  const preview = missingDomains.slice(0, 20).join(', ');
  console.log(`缺失示例: ${preview}${missingDomains.length > 20 ? ' …' : ''}`);
}

if (strict && (legacy > 0 || missing > 0)) {
  console.error('FAIL 公共发布闸门：仍有未改写的 legacy 规则或缺失文件');
  process.exit(1);
}

console.log(strict ? 'PASS 公共发布闸门' : 'REPORT 非严格模式，未阻断');
