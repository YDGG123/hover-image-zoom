#!/usr/bin/env node
/**
 * 从 README.md 生成 Greasy Fork 的「附加信息」同步版：docs/readme-gf.md
 *
 * 为什么要单独生成一份：
 *   - Greasy Fork 用 Redcarpet + Sanitize 渲染，HTML 块里的 Markdown 不会被解析，
 *     直接把 GitHub 的 <details> + Markdown 搬过去，折叠区会原样吐出 "### v5.9.5"、"**加粗**"。
 *   - Greasy Fork 不开启自动链接，裸 URL 不会变成可点链接。
 *
 * 规则：
 *   1. 只保留最新一版在折叠区外（原样沿用 README 的最新版本段落）；
 *   2. 折叠区（<details>）内改用原生 HTML 列表，一个版本一行，取该版本的一句话摘要；
 *   3. 裸 URL 转成 Markdown 链接。
 *
 * 用法：node tools/build-mirror-docs.mjs [--check]
 *   --check 只校验不写文件，生成结果与现有文件不一致时退出码为 1（CI 用）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = path.join(root, 'README.md');
const outPath = path.join(root, 'docs', 'readme-gf.md');
const checkOnly = process.argv.includes('--check');

const lines = fs.readFileSync(srcPath, 'utf8').split('\n');

// ---- 1. 定位更新日志里的折叠区（README 里只有这一处） ----
const start = lines.indexOf('<details>');
const end = lines.indexOf('</details>');
if (start === -1 || end === -1 || end < start) {
    console.error('未找到 <details>…</details> 折叠区，README 结构可能变了');
    process.exit(1);
}

// ---- 2. 解析各版本：标题 + 一句话摘要 ----
const body = lines.slice(start + 2, end);
const versions = [];
let cur = null;
for (const line of body) {
    const h = line.match(/^###\s+(.+)$/);
    if (h) {
        if (cur) versions.push(cur);
        cur = { head: h[1].trim(), quote: '', bullets: [] };
        continue;
    }
    if (!cur) continue;
    if (line.startsWith('> ') && !cur.quote && cur.bullets.length === 0) {
        cur.quote = line.slice(2).trim();
    } else if (line.startsWith('- ')) {
        cur.bullets.push(line.slice(2).trim());
    }
}
if (cur) versions.push(cur);
if (!versions.length) {
    console.error('折叠区里没有解析到版本，README 结构可能变了');
    process.exit(1);
}

const stripInline = (s) =>
    s
        .replace(/\*\*(.+?)\*\*/g, '$1')
        .replace(/`(.+?)`/g, '<code>$1</code>')
        .replace(/\[(.+?)\]\((.+?)\)/g, '$1');

const clip = (s, max = 100) => {
    if (s.length <= max) return s;
    const cut = s.slice(0, max);
    for (const sep of ['。', '；', '，']) {
        const at = cut.lastIndexOf(sep);
        if (at > 0) return cut.slice(0, at).replace(/[，；,;\s]+$/, '') + '…';
    }
    return cut.replace(/[，；,;\s]+$/, '') + '…';
};

const items = versions.map((v) => {
    const m = v.head.match(/^(v[\w.]+(?:\s*[～~]\s*v?[\w.]+)?)/);
    const ver = m ? m[1] : v.head;
    const rest = v.head.slice(ver.length).replace(/^[\s—-]+/, '');
    const desc = clip(stripInline(v.quote || rest || v.bullets[0] || ''));
    return desc
        ? `  <li><strong>${ver}</strong> — ${desc}</li>`
        : `  <li><strong>${ver}</strong></li>`;
});

const block = ['<details>', '<summary>查看更新历史</summary>', '', '<ul>', ...items, '</ul>', '', '</details>'];

// ---- 3. 替换折叠区 ----
const out = [...lines.slice(0, start), ...block, ...lines.slice(end + 1)];

// ---- 4. 裸 URL 转 Markdown 链接（GF 不自动识别） ----
const outText = out
    .map((line) => {
        if (/^\s*</.test(line)) return line; // HTML 行（img 等）不动
        return line.replace(/(?<![(<\[])(https?:\/\/[^\s<>()（）]+)/g, (url) => {
            let tail = '';
            const m = url.match(/[。，、；！？]+$/);
            if (m) {
                tail = m[0];
                url = url.slice(0, -tail.length);
            }
            const label = url.replace(/^https?:\/\//, '');
            return `[${label}](${url})${tail}`;
        });
    })
    .join('\n');

const prev = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null;
if (checkOnly) {
    if (prev !== outText) {
        console.error('docs/readme-gf.md 与 README.md 不同步，请运行 node tools/build-mirror-docs.mjs');
        process.exit(1);
    }
    console.log(`docs/readme-gf.md 与 README 同步（${versions.length} 个历史版本）`);
    process.exit(0);
}

if (prev !== outText) {
    fs.writeFileSync(outPath, outText);
    console.log(`已生成 docs/readme-gf.md（${versions.length} 个历史版本，${outText.length} 字符）`);
} else {
    console.log(`docs/readme-gf.md 无需改动（${versions.length} 个历史版本）`);
}
