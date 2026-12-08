#!/usr/bin/env node
/**
 * HoverVista 规则包构建 / 签名（零依赖）
 *
 * 用法：
 *   node tools/build-rulepack.mjs                  # 只构建：同步 rules/<domain>.json 与 payload，不写 index.json
 *   node tools/build-rulepack.mjs --sign key.pem   # 构建 + ECDSA P-256 签名，写入 rules/index.json
 *   node tools/build-rulepack.mjs --dry            # 只算不落盘（对比口径用）
 *
 * 口径（与 tools/version-check.mjs、客户端一致）：
 *   - domains 只取 rules/pilot 里 provenance.verified === 'pass' 的 v2 文件，按域名排序
 *   - rules/<domain>.json 是 pilot 文件的逐字节副本，hashes[domain] = 该文件 UTF-8 文本的 SHA-256
 *   - stats[domain] = { clean, hd }（客户端与校验脚本只读这两项）
 *   - 签名对象 = 去掉 signature 后的整包 JSON（JSON.stringify 原样），ECDSA P-256/SHA-256，raw r||s 的 base64
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pilotDir = path.join(root, 'rules', 'pilot');
const rulesDir = path.join(root, 'rules');
const indexFile = path.join(rulesDir, 'index.json');

const argv = process.argv.slice(2);
const dry = argv.includes('--dry');
const signIdx = argv.indexOf('--sign');
const keyPath = signIdx >= 0 ? path.resolve(argv[signIdx + 1] || '') : '';
const sigIdx = argv.indexOf('--signature');
const givenSignature = sigIdx >= 0 ? String(argv[sigIdx + 1] || '').trim() : '';
const payloadFile = process.env.RULEPACK_PAYLOAD || '/tmp/hovervista-rulepack-payload.json';

// --signature：私钥在别的机器上，只把 88 字符签名带回来写 index.json（复用已生成的 payload）
if (givenSignature) {
  if (givenSignature.length !== 88) throw new Error(`签名 base64 长度应为 88，实际 ${givenSignature.length}`);
  const payloadText = fs.readFileSync(payloadFile, 'utf8');
  const obj = JSON.parse(payloadText);
  delete obj.signature;
  if (JSON.stringify(obj) !== payloadText) throw new Error('payload 文件不是标准 JSON.stringify 结果，签名字节会对不上');
  fs.writeFileSync(indexFile, `${JSON.stringify({ ...obj, signature: givenSignature }, null, 1)}\n`);
  console.log(`rules/index.json 已写入（复用 ${payloadFile}），签名 ${givenSignature}`);
  process.exit(0);
}

const sha256 = (s) => crypto.createHash('sha256').update(Buffer.from(s, 'utf8')).digest('hex');

function nextVersion(now = new Date()) {
  const cst = new Date(now.getTime() + 8 * 3600 * 1000);
  const day = `${cst.getUTCFullYear()}${String(cst.getUTCMonth() + 1).padStart(2, '0')}${String(cst.getUTCDate()).padStart(2, '0')}`;
  let seq = 1;
  if (fs.existsSync(indexFile)) {
    try {
      const prev = String(JSON.parse(fs.readFileSync(indexFile, 'utf8')).version || '');
      if (prev.slice(0, 8) === day) seq = Number(prev.slice(8)) + 1 || 1;
    } catch { /* 旧包坏了就从头计数 */ }
  }
  return Number(`${day}${String(seq).padStart(2, '0')}`);
}

function cstIso(now = new Date()) {
  const cst = new Date(now.getTime() + 8 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${cst.getUTCFullYear()}-${p(cst.getUTCMonth() + 1)}-${p(cst.getUTCDate())}T${p(cst.getUTCHours())}:${p(cst.getUTCMinutes())}:${p(cst.getUTCSeconds())}+08:00`;
}

const files = fs.readdirSync(pilotDir).filter((f) => f.endsWith('.json')).sort();
const entries = [];
const skipped = [];
for (const name of files) {
  const domain = name.replace(/\.json$/, '');
  const text = fs.readFileSync(path.join(pilotDir, name), 'utf8');
  let obj;
  try { obj = JSON.parse(text); } catch { skipped.push(`${domain}: JSON 解析失败`); continue; }
  if (obj.schemaVersion !== 2) { skipped.push(`${domain}: schemaVersion !== 2`); continue; }
  if (!obj.provenance || obj.provenance.verified !== 'pass') { skipped.push(`${domain}: verified !== pass`); continue; }
  if (obj.domain !== domain) { skipped.push(`${domain}: domain 字段为 ${JSON.stringify(obj.domain)}，与文件名不一致`); continue; }
  entries.push({
    domain,
    text,
    hd: Array.isArray(obj.hd) ? obj.hd.length : 0,
    source: Array.isArray(obj.source) ? obj.source.length : 0,
    clean: Array.isArray(obj.clean) ? obj.clean.length : 0,
  });
}
entries.sort((a, b) => (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0));

const domains = entries.map((e) => e.domain);
const hashes = {};
const stats = {};
let hd = 0, source = 0, clean = 0;
for (const e of entries) {
  hashes[e.domain] = sha256(e.text);
  stats[e.domain] = { clean: e.clean, hd: e.hd };
  hd += e.hd; source += e.source; clean += e.clean;
}

// 「本版新增」清单：手写 rules/highlights.json（含中文名，发版后清空）+ 与上一版 index 的自动差集
const highlightsFile = path.join(rulesDir, 'highlights.json');
let curatedItems = [];
let curatedNote = '';
if (fs.existsSync(highlightsFile)) {
  try {
    const h = JSON.parse(fs.readFileSync(highlightsFile, 'utf8'));
    if (Array.isArray(h.items)) curatedItems = h.items;
    if (typeof h.note === 'string') curatedNote = h.note.trim().slice(0, 120);
  } catch {
    console.warn('rules/highlights.json 解析失败，按空处理');
  }
}
let prevDomains = [];
try {
  const prev = JSON.parse(execFileSync('git', ['show', 'HEAD:rules/index.json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
  if (Array.isArray(prev.domains)) prevDomains = prev.domains;
} catch { /* 首次构建 / 不在 git 仓库里：当作没有基线 */ }
const autoAdded = prevDomains.length ? domains.filter((d) => prevDomains.indexOf(d) < 0) : [];
const seen = new Set();
const highlights = [];
for (const it of curatedItems) {
  const domain = String((it && it.domain) || '').trim().toLowerCase();
  if (!domain || domains.indexOf(domain) < 0 || seen.has(domain)) continue;
  const label = String((it && it.label) || '').trim().slice(0, 24) || domain;
  seen.add(domain);
  highlights.push({ domain, label });
}
for (const d of autoAdded) {
  if (seen.has(d)) continue;
  seen.add(d);
  highlights.push({ domain: d, label: d });
}
while (highlights.length > 12) highlights.pop();

const payload = {
  pack: 'hovervista-rules',
  version: nextVersion(),
  updatedAt: cstIso(),
  domains,
  hashes,
  stats,
  highlights,
  highlightNote: curatedNote,
  alg: 'ECDSA-P256-SHA256',
};
const payloadText = JSON.stringify(payload);

console.log(`规则源：${files.length} 个文件，可用 ${entries.length} 个域`);
if (skipped.length) console.log(`跳过：\n  ${skipped.join('\n  ')}`);
console.log(`条数：hd ${hd} / source ${source} / clean ${clean}（合计 ${hd + source + clean}）`);
console.log(`version=${payload.version} updatedAt=${payload.updatedAt}`);
console.log(`本版新增：${highlights.length ? highlights.map((h) => `${h.domain}${h.label === h.domain ? '' : `（${h.label}）`}`).join('、') : '无'}${curatedNote ? `　备注：${curatedNote}` : ''}`);
console.log(`payload ${payloadText.length} 字节，sha256=${sha256(payloadText)}`);

if (dry) {
  console.log('--dry：不落盘');
  process.exit(0);
}

// 1. 同步 rules/<domain>.json（逐字节副本，哈希才可能与 pilot 对上）
let copied = 0;
for (const e of entries) {
  const target = path.join(rulesDir, `${e.domain}.json`);
  const prev = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  if (prev !== e.text) { fs.writeFileSync(target, e.text); copied++; }
}
console.log(`同步 rules/<domain>.json：写入 ${copied} 个（其余已一致）`);

// 2. 落 payload（签名要在持有私钥的机器上做）
fs.writeFileSync(payloadFile, payloadText);
console.log(`payload 已写入 ${payloadFile}`);

// 3. 签名
if (!keyPath) {
  console.log('未指定 --sign <key.pem>：rules/index.json 未改动');
  console.log(`签名步骤：对上面 ${payloadText.length} 字节原文做 ECDSA P-256/SHA-256，取 raw r||s 的 base64（88 字符）`);
  process.exit(0);
}
const key = crypto.createPrivateKey(fs.readFileSync(keyPath));
const sig = crypto.sign('sha256', Buffer.from(payloadText, 'utf8'), { key, dsaEncoding: 'ieee-p1363' });
const signature = Buffer.from(sig).toString('base64');
if (signature.length !== 88) throw new Error(`签名 base64 长度应为 88，实际 ${signature.length}`);

// 4. 自检：用私钥导出的公钥回验
const pub = crypto.createPublicKey(key);
if (!crypto.verify('sha256', Buffer.from(payloadText, 'utf8'), { key: pub, dsaEncoding: 'ieee-p1363' }, sig)) {
  throw new Error('签名回验失败');
}
fs.writeFileSync(indexFile, `${JSON.stringify({ ...payload, signature }, null, 1)}\n`);
console.log(`rules/index.json 已写入，签名 ${signature}`);
