#!/usr/bin/env node
/**
 * 从 README.md 生成 Greasy Fork 的「附加信息」同步版：docs/readme-gf.md
 *
 * 为什么不能直接把 README.md 贴到 Greasy Fork：
 *   - Greasy Fork 用 Redcarpet + Sanitize 渲染，和 GitHub README 不是一套格式；
 *   - 不认 GitHub 的 <details> / <summary> 折叠块，HTML 块里的 Markdown 也不会被解析；
 *   - 不自动把裸 URL 变成链接；
 *   - 相对链接会指向 Greasy Fork 页面，而不是仓库。
 *
 * 所以这里生成一份纯 Markdown 版本：
 *   - 不带 details / summary / 其它 raw HTML；
 *   - 链接全部绝对化；
 *   - 更新日志只留最新版，完整历史指向 GitHub 的 CHANGELOG.md。
 *
 * 用法：node tools/build-mirror-docs.mjs [--check]
 *   --check 只校验不写文件，生成结果与现有文件不一致时退出码为 1（CI 用）。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = path.join(root, 'README.md');
const changelogPath = path.join(root, 'CHANGELOG.md');
const outPath = path.join(root, 'docs', 'readme-gf.md');
const checkOnly = process.argv.includes('--check');

const REPO = 'https://github.com/YDGG123/hover-image-zoom';
const SITE = 'https://ydgg123.github.io/hover-image-zoom/';
const CHANGELOG = `${REPO}/blob/main/CHANGELOG.md`;
// GF 描述里用的演示图兜底：README 的 hero 若不是绝对地址，就用这张
// （介绍页首屏那段「浏览器窗口里悬停放大」，与站点首页一致）。
const HERO_GF = `${REPO.replace('github.com', 'cdn.jsdelivr.net/gh')}@main/ocs/images/readme-hero-home.gif`;

if (!fs.existsSync(changelogPath)) {
    console.error('未找到 CHANGELOG.md，README 的更新历史链接会失效');
    process.exit(1);
}

let text = fs.readFileSync(srcPath, 'utf8');

// ---- 1. GitHub 专属的居中 Hero 图 → GF 可用的 Markdown 图片 ----
// GF 不接受 <p align="center">，也不认相对路径；换成线上可访问的演示图。
// 演示图本身就是「打开在线演示」那页的首屏演示，不再额外加一行文字链接。
text = text.replace(/<p\s+align="center">([\s\S]*?)<\/p>\n?/i, (_m, inner) => {
    const alt = (inner.match(/\salt="([^"]*)"/i) || [, '演示：鼠标停一下，缩略图变成高清图'])[1];
    // README 里已经是绝对地址（jsDelivr）就直接沿用，避免两边各写一份路径
    const src = (inner.match(/\ssrc="(https?:\/\/[^"]+)"/i) || [])[1] || HERO_GF;
    return `![${alt}](${src})\n`;
});

// ---- 1b. 表格 → 两段列表（GF 的 Markdown 不支持 table，会挤成一团）----
text = text.replace(/(^|\n)(\|[^\n]*\|\n\|[-\s:|]+\|\n(?:\|[^\n]*\|\n?)+)/g, (_m, lead, block) => {
    const rows = block.trim().split('\n')
        .map((line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()));
    const header = rows[0];
    const body = rows.slice(2);
    if (header.length === 2) {
        const col = (i) => body.map((r) => `- ${r[i]}`).join('\n');
        return `${lead}**${header[0]}**\n\n${col(0)}\n\n**${header[1]}**\n\n${col(1)}\n`;
    }
    return `${lead}${body.map((r) => `- ${r.join('：')}`).join('\n')}\n`;
});

// ---- 2. 链接绝对化：相对路径在 GF 会指到 greasyfork.org ----
text = text.replace(/\]\((docs\/[^)]+)\)/g, `](${REPO}/blob/main/$1)`);
text = text.replace(/\[查看更新历史 →\]\(CHANGELOG\.md\)/g, `[查看更新历史 →](${CHANGELOG})`);
text = text.replace(/\]\((?!https?:\/\/|mailto:|#)([^)]+)\)/g, `](${REPO}/blob/main/$1)`);

// ---- 3. 裸 URL 转 Markdown 链接（GF 不自动识别），跳过代码块 ----
let inFence = false;
const linked = text.split('\n').map((line) => {
    if (/^\s*```/.test(line)) {
        inFence = !inFence;
        return line;
    }
    if (inFence) return line;
    return line.replace(/(?<![(<\[])(https?:\/\/[^\s<>()（）]+)/g, (raw) => {
        let url = raw;
        let tail = '';
        const m = url.match(/[。，、；！？]+$/);
        if (m) {
            tail = m[0];
            url = url.slice(0, -tail.length);
        }
        const label = url.replace(/^https?:\/\//, '');
        return `[${label}](${url})${tail}`;
    });
});

const outText = `${linked.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;

// ---- 4. 出稿前守住 GF 的格式边界 ----
const visible = outText.replace(/`[^`]*`/g, '');
const forbidden = [
    ['<details>', /<details[\s>]/i],
    ['<summary>', /<summary[\s>]/i],
    ['<p>', /<p[\s>]/i],
    ['<ul>', /<ul[\s>]/i],
    ['<li>', /<li[\s>]/i],
    ['<strong>', /<strong[\s>]/i],
    ['<code>', /<code[\s>]/i],
    ['align 属性', /\balign=/i],
    ['相对 docs 链接', /\]\(docs\//],
];
const bad = forbidden.filter(([, re]) => re.test(visible)).map(([name]) => name);
if (bad.length) {
    console.error(`生成的 Greasy Fork 版本仍含不兼容内容：${bad.join('、')}`);
    process.exit(1);
}
if (!outText.includes(CHANGELOG)) {
    console.error('生成的 Greasy Fork 版本没有指向 CHANGELOG.md 的绝对链接');
    process.exit(1);
}
const latest = (text.match(/^###\s*v([\d.]+)/m) || [])[1] || '';
if (latest && !outText.includes(`### v${latest}`)) {
    console.error(`生成的 Greasy Fork 版本没有保留最新版 v${latest}`);
    process.exit(1);
}

const prev = fs.existsSync(outPath) ? fs.readFileSync(outPath, 'utf8') : null;
if (checkOnly) {
    if (prev !== outText) {
        console.error('docs/readme-gf.md 与 README.md 不同步，请运行 node tools/build-mirror-docs.mjs');
        process.exit(1);
    }
    console.log(`docs/readme-gf.md 与 README 同步（GF 纯 Markdown · 最新版 v${latest}）`);
    process.exit(0);
}

if (prev !== outText) {
    fs.writeFileSync(outPath, outText);
    console.log(`已生成 docs/readme-gf.md（GF 纯 Markdown · 最新版 v${latest} · ${outText.length} 字符）`);
} else {
    console.log(`docs/readme-gf.md 无需改动（GF 纯 Markdown · 最新版 v${latest}）`);
}
