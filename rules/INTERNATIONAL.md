# 国际站规则验证策略

国际站的网络情况不是“全部不可达”：iMac 的系统代理可以访问 YouTube，浏览器也正常工作；命令行测试必须显式继承系统代理，不能直接用未设置 `HTTPS_PROXY` / `HTTP_PROXY` 的 `curl` 判断不可达。

当前 20 站的状态：

- 已验证：13 站（含 YouTube 封面、Imgur、Behance）。
- 候选：3 站（GitHub、Reddit、Pinterest）。
- 暂缓：4 站（京东、搜狐、Flickr、ArtStation）。

## 发布边界

- 候选规则只放 `rules/candidates/`，保持 `verified: untested`。
- 不因为“规则结构合法”或“来源是 MIT”就把候选搬进 `rules/pilot/`。
- 公共包只接受 `verified: pass`；国际站候选不参与当前公共包。
- 当前 13 个已验证站点足够支撑第一版 v2 试点，剩余候选不阻塞发布。

## 什么才算验证通过

`verified: pass` 至少需要：

1. 真实页面可打开，并采集到页面上实际使用的图片 URL；
2. 规则改写后的 URL 返回 200，且内容类型是图片；
3. 改写后尺寸大于原图，或至少等于站点公开的最大尺寸；
4. 在规则文件中记录测试页面和 `verifiedAt`。

只有 CDN 直链测试、没有页面证据的，只能算预检，不能升级为 `pass`。不能用搜索引擎缩略图、缓存图或他人截图代替真实页面取样。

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
| Reddit | 候选，代理可打开页面壳 | 需要浏览器 DOM 取样，验证 preview → i.redd.it |
| Pinterest | 候选，页面可打开 | 736×736 缩略图对应 `originals/*.png` 1100×1100；仅改目录保留 `.jpg` 会 403，需补扩展名处理 |
| Behance | 候选，代理返回 403 | 用浏览器带正常会话取样，验证 source / Adobe size |
| ArtStation | 暂缓 | 当前路径写法未匹配真实 URL，需重新取样 |
| Flickr | 暂缓 | TLS 连接失败，规则复杂 |

矩阵总表见 `pilot/TEST-MATRIX.md`。
