# Hover Zoom+ 332 插件全量核查

本目录记录 Hover Zoom+ 上游 `332` 个插件（commit `08e71e44472a8f874c944895e390f9c1b1bdcc8e`）的逐插件处置结果。目标是让每个插件都有明确结论，而不是把未验证规则直接塞进公共包。

## 结论

| 处置 | 数量 | 含义 |
|---|---:|---|
| `verified-pass` | 28 | 本轮新验证并写入 rules/pilot |
| `batch1-pass` | 1 | 第一批已验证并写入 rules/pilot |
| `existing-pilot` | 22 | 已有第一方 pilot 覆盖，未重复导入 |
| `batch1-no-benefit` | 18 | 第一批 20 站中未通过 |
| `blocked` | 38 | 页面 403/TLS/空壳，无法取样 |
| `no-match` | 56 | 页面可读，但没有命中该插件的图片路径 |
| `insufficient` | 2 | 命中样本 1–2 张，不足以判定 |
| `fail` | 2 | 命中 3 张以上，但不足 2 张变大 |
| `rejected-quality` | 4 | 达到基本门槛，但样本中出现原图更小，主动拒绝 |
| `manual` | 89 | 站点插件依赖 DOM/API/函数，不能由 URL 重写表达 |
| `global-manual` | 28 | 全站插件依赖 DOM/API/函数，不能由 URL 重写表达 |
| `global-cdn` | 25 | 全站 CDN 插件有 URL 重写，但 v2 没有跨站作用域 |
| `excluded-sensitive` | 17 | 成人/敏感站点，按策略不取样 |
| `deferred` | 1 | 暂缓站点 |
| `default-manual` | 1 | default.js 直接链接处理，不属于站点规则 |

合计 **332**。其中真正写入 `rules/pilot` 的 Hover Zoom+ 站点规则为 **29 个域**：第一批 `themoviedb.org`，加本轮 **28 个**。

## 本轮新增的 28 个域

| 域 | 插件 | 规则 |
|---|---|---|
| `allocine.fr` | `allocine.js` | 1 条 `hd`；见 `rules/pilot/allocine.fr.json` |
| `aol.com` | `aol.js` | 1 条 `hd`；见 `rules/pilot/aol.com.json` |
| `blu-ray.com` | `bluray.js` | 1 条 `hd`；见 `rules/pilot/blu-ray.com.json` |
| `ebay.com` | `ebay.js` | 1 条 `hd`；见 `rules/pilot/ebay.com.json` |
| `escapistmagazine.com` | `escapistmagazine.js` | 1 条 `hd`；见 `rules/pilot/escapistmagazine.com.json` |
| `events-gallery.ch` | `events-gallery_ch.js` | 1 条 `hd`；见 `rules/pilot/events-gallery.ch.json` |
| `flipkart.com` | `flipkart.js` | 1 条 `hd`；见 `rules/pilot/flipkart.com.json` |
| `fubiz.net` | `fubiz.js` | 1 条 `hd`；见 `rules/pilot/fubiz.net.json` |
| `funnyjunk.com` | `funnyjunk.js` | 1 条 `hd`；见 `rules/pilot/funnyjunk.com.json` |
| `goodreads.com` | `goodreads.js` | 1 条 `hd`；见 `rules/pilot/goodreads.com.json` |
| `ldlc.com` | `ldlc.js` | 1 条 `hd`；见 `rules/pilot/ldlc.com.json` |
| `listal.com` | `listal.js` | 1 条 `hd`；见 `rules/pilot/listal.com.json` |
| `lostfilm.info` | `lostfilm.js` | 1 条 `hd`；见 `rules/pilot/lostfilm.info.json` |
| `lostfilm.tv` | `lostfilmtv.js` | 1 条 `hd`；见 `rules/pilot/lostfilm.tv.json` |
| `meetup.com` | `meetup.js` | 1 条 `hd`；见 `rules/pilot/meetup.com.json` |
| `myanimelist.net` | `myanimelist.js` | 1 条 `hd`；见 `rules/pilot/myanimelist.net.json` |
| `nofrag.com` | `nofrag.js` | 1 条 `hd`；见 `rules/pilot/nofrag.com.json` |
| `photo-forum.net` | `photo-forum.js` | 1 条 `hd`；见 `rules/pilot/photo-forum.net.json` |
| `photoforum.ru` | `photoforum.js` | 1 条 `hd`；见 `rules/pilot/photoforum.ru.json` |
| `photopost.cz` | `photopost.js` | 1 条 `hd`；见 `rules/pilot/photopost.cz.json` |
| `pic2.me` | `pic2me.js` | 1 条 `hd`；见 `rules/pilot/pic2.me.json` |
| `picturepush.com` | `picturepush.js` | 1 条 `hd`；见 `rules/pilot/picturepush.com.json` |
| `pokellector.com` | `pokellector.js` | 1 条 `hd`；见 `rules/pilot/pokellector.com.json` |
| `spinchat.com` | `spinchat.js` | 1 条 `hd`；见 `rules/pilot/spinchat.com.json` |
| `stocksnap.io` | `stocksnap.js` | 1 条 `hd`；见 `rules/pilot/stocksnap.io.json` |
| `tenor.com` | `tenor.js` | 1 条 `hd`；见 `rules/pilot/tenor.com.json` |
| `viewbug.com` | `viewbug.js` | 1 条 `hd`；见 `rules/pilot/viewbug.com.json` |
| `wykop.pl` | `wykop.js` | 1 条 `hd`；见 `rules/pilot/wykop.pl.json` |

## 方法

1. 从 `manifest.json` 的 `content_scripts` 还原 `插件文件 → 站点 matches` 映射；`_a.js` 归为全站插件，`default.js` 单独归类。
2. 静态解析 `hoverZoom.urlReplace(res, selector, search, replace, parentFilter)`，把纯 URL 重写调用转成 v2 `steps`；函数式 `prepareImgLinks`、`prepareLink`、DOM 选择器、API 调用不强行改写。
3. 每个站点抓首页，提取 `img/src`、`srcset`、`data-src`、背景图、`a[href]`、`og:image`；对每条规则实际改写并下载前后图，用图片尺寸判定。
4. 判定门槛：至少 3 张可测样本，至少 2 张改写后面积变大；命中但不足 3 张记 `insufficient`，不写成 `pass`。
5. 先跑云主机直连，再跑 iMac 代理（`127.0.0.1:7897`）复核被墙/被反爬站点；两边的结果都保留在 `verification.json`。

## 没有进入公共包的部分

- **38 个 blocked**：403、429、TLS 失败或空壳页。它们不是规则失败，本轮无法取得页面证据。
- **56 个 no-match / 2 fail / 2 insufficient**：首页没有命中样本，或样本不足以证明放大。
- **4 个 rejected-quality**：达到基本门槛，但样本里有原图更小，主动拒绝：`airbnb.com`、`rottentomatoes.com`、`cgcookie.com`、`myspace.com`。
- **1 个 booru 排除**：`twibooru.org` 尺寸门槛通过，但站点为 booru 内容库，按敏感站点策略排除。
- **89 个站点插件 + 28 个全站插件**：依赖 DOM 结构、`prepareLink`、XHR/fetch、`chrome.runtime.sendMessage` 或视频逻辑；当前 v2 只有 URL 重写和声明式 source，不能无损表达。
- **25 个全站 CDN 插件**：有 URL 重写，但 v2 规则按 `domain` 加载，没有“所有站点”作用域；硬塞进某个站点会误伤。需要先定全局规则作用域，不能这一轮偷跑。
- **17 个成人/敏感站点**：按策略不取样、不入库。
- **22 个 existing-pilot**：已有第一方规则覆盖，不重复导入；避免同一 URL 被两条规则抢改写。

## 文件

- `catalog.json`：332 个插件逐条状态、manifest 域名、urlReplace 调用、失败原因。
- `verification.json`：本轮 130 个可迁移站点插件的逐规则样本、HTTP 页面结果和前后尺寸。
- `RESULTS.md`：130 个候选站点的人类可读结果表。

## 边界

只验证当次首页/插件注释样本，不自动推广到详情页；`blocked` 只代表当次网络环境，不代表站点永久不可用。PhotoShow 4.92.2 的 672 条 legacy 仍是 `NOASSERTION`，本轮没有把它们混进公共包。
