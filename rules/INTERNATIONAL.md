# 国际站规则验证策略

国际站的网络情况不是“全部不可达”：iMac 的系统代理可以访问 YouTube，浏览器也正常工作；命令行测试必须显式继承系统代理，不能直接用未设置 `HTTPS_PROXY` / `HTTP_PROXY` 的 `curl` 判断不可达。

当前规则库已验证 37 站；本文件关注国际/跨区站点，已登记 32 个（原 30 个 + `apple.com`）：

- 已验证：32 站（含 YouTube 封面、Imgur、Behance、GitHub 头像、Pinterest、Unsplash、Pexels、Pixabay、Bluesky、GIPHY、Dribbble、Flickr、Reddit、Wikimedia Commons、Wallhaven、BOOTH、Pixivision、Bangumi、腾讯视频、pixiv 头像、Apple 首页横幅、The Movie Database）。新增的 `acfun.cn`、`bgm.tv`、`chii.in`、`51miz.com`、`ctrip.com` 为国内站，不并入本文件统计。
- 候选规则：GitHub blob/source 两条已收口为 `fail`（source 无放大收益、blob 503 阻断）；站点层面无待验证候选。
- 暂缓：3 站（京东、搜狐、ArtStation）。

## 发布边界

- 候选规则只放 `rules/candidates/`，保持 `verified: untested`。
- 不因为“规则结构合法”或“来源是 MIT”就把候选搬进 `rules/pilot/`。
- 公共包只接受 `verified: pass`；国际站候选不参与当前公共包。
- 当前 32 个国际/跨区已验证站点足够支撑第一版 v2 试点；国内站另计，剩余候选不阻塞发布。

## 什么才算验证通过

`verified: pass` 至少需要：

1. 真实页面可打开并采集到页面上实际使用的图片 URL；页面直连失败时，至少拿到页面实际输出（Jina Reader 文本或站点的 submission JSON），不能只凭猜测；
2. 规则改写后的 URL 返回 200，且内容类型是图片；
3. 改写后尺寸大于原图，或至少等于站点公开的最大尺寸；
4. 在规则文件中记录测试页面和 `verifiedAt`。

页面被 403/Cloudflare 阻断、但规则只处理独立 CDN 域名时，允许用上游插件给出的 canonical CDN 样张做降级验证：必须同时验证改写前后两个 URL 都返回图片、尺寸有提升或等于站点上限，并在 `note` 明确写“站点页不可达，CDN 直测”。这种降级验证不能用于依赖页面 DOM 的 `source` 规则，也不能对外说成页面级验证。

两类补充路径已经实际用于本轮：

- **Jina Reader 页面文本**：站点 TLS 失败但 Reader 能取到页面内容时，用页面里出现的图片 URL 作为页面证据，再对 CDN 做前后尺寸对比；Flickr 走的是这条路径。`note` 写“Jina Reader 页面取样”，不写“页面 DOM 直读”。
- **站点 submission JSON**：页面被 Cloudflare 阻断，但公开归档保留原页面数据时，用其中的 `preview.resolutions` 作为页面实际使用的缩略图尺寸，再对比原图宿主；Reddit 走的是这条路径。`note` 写“PullPush 归档的 Reddit submission JSON”，不写“官方 API”。

两条路径都必须保留原始页面/数据 URL、改写前后图片 URL 和尺寸，且只能证明对应规则，不自动推广到同站其他 DOM 规则。

## 在 iMac 上跑国际站

1. 先确认系统代理可用；命令行测试时显式设置 `HTTPS_PROXY` / `HTTP_PROXY`（值取 macOS 系统代理配置）。
2. 打开目标页面，采集 `img.currentSrc || img.src`；YouTube 这类 SPA 可以直接用视频页 HTML 里的 `i.ytimg.com` 缩略图字段。
3. 对每个候选规则执行同样的改写，抓取改写前后的尺寸。
4. 把页面 URL、样张 URL、改写前后尺寸写进对应 JSON 的 `evidence` 和 `note`。
5. 先在候选目录跑 `node tools/rule-v2-check.mjs --dir rules/candidates`，再移入 `rules/pilot/` 跑 `--public`。

不要在 `vm` 上直接判断国际站不可达：`vm` 没有 iMac 的系统代理，结果会受出口影响。

## 当前状态

| 站点 | 状态 | 下一步 |
|---|---|---|
| YouTube 封面 | 已验证 `pass` | 视频页 480×360 → maxresdefault 1280×720 |
| Imgur | 已验证 `pass` | 435×534 → 1062×1306、435×580 → 1536×2048 |
| Behance | 已验证 `pass`（CDN 直测） | 1400×934 → 2048×1367、200×112 → 3840×2160；站点页 403 |
| GitHub | 头像 `pass` | 60×60 → 460×460；blob/source 已测不通过，未入 pilot |
| The Movie Database | 已验证 `pass` | `media.themoviedb.org/t/p/<尺寸段>/` → `/p/original/`；3 张 128×128 → 358×626 / 1192×837 / 2560×1440 |
| Pinterest | 已验证 `pass` | 736×736 → 1100×1100；550×550 保持 550×550；避免 originals 扩展名 403 |
| Reddit | 已验证 `pass`（Reddit submission JSON 取样） | preview 640/960/1080 → i.redd.it 950/1064/1408/4096；页面仍被 Cloudflare 403 |
| ArtStation | 暂缓 | Jina 项目 JSON + CDN 实测：large/4k 均 1920×1080，original 403；无提升 |
| Flickr | 已验证 `pass` | Jina Reader 页面取样；缩略图 75×75 → `_b` 576×1024 |
| pixiv 头像 | 已验证 `pass`（仅头像） | 首页 4 张 50×50 → 400×400 / 640×640 / 400×400 / 610×609；作品页 403，未验证 |
| Apple 首页横幅 | 已验证 `pass` | 3 张 1250×668 → 3000×1600；只处理 `is1-ssl.mzstatic.com` 的 `1250x668sr` |

## 扩展站点

| 站点 | 状态 | 验证结果 |
|---|---|---|
| Unsplash | 已验证 `pass`（CDN 直测） | 2000×3000 → 4672×7008；站点页 401 |
| Pexels | 已验证 `pass`（CDN 直测） | 501×750 → 3874×5803；站点页 403 |
| Pixabay | 已验证 `pass`（CDN 直测） | 427×640 → 853×1280；站点页 403 |
| Bluesky | 已验证 `pass` | 1000×1000 → 2400×2400 |
| GIPHY | 已验证 `pass` | 100×100/200×200 → 480×480 |
| Dribbble | 已验证 `pass`（CDN 直测） | 1200×900 → 1600×1200；站点页 202 空响应 |
| Wikimedia Commons | 已验证 `pass` | Commons API 取样；960×640 → 3000×2000；去 `/thumb/` 与尺寸前缀 |
| Wallhaven | 已验证 `pass` | 首页缩略图 300×200 → 原图 3840×1634 / 3840×2160 / 2074×1166 / 4928×3280；5 张中 1 张源站 404 |
| BOOTH | 已验证 `pass` | 首页 300×300 → 736×1024 / 1024×1024 / 736×1024；去 `booth.pximg.net/c/<参数>/` |
| Pixivision | 已验证 `pass` | 首页 1200×630 → 2881×4074 / 2809×3745 / 1500×2122；去 `i.pximg.net/c/<裁切参数>/`，需 Referer |
| Bangumi | 已验证 `pass` | 首页 100×100 → 1400×1390 / 1200×1200 / 699×1000；去 `lain.bgm.tv/r/<尺寸>/` |
| 腾讯视频 | 已验证 `pass` | 首页 175×245 → 770×1080 / 770×1080 / 906×1271；只处理 ≤3 位尺寸小封面，保留 1920×800 大图 |

矩阵总表见 `pilot/TEST-MATRIX.md`。
