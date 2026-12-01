# 国际站规则验证策略

当前 20 站里，国际站不能在 `vm` 或 iMac 的当前网络下完成页面级验证：

- ArtStation、Behance、Pinterest、Flickr：代理 502 / 连接超时。
- YouTube、Reddit、Imgur：TLS EOF / 连接超时。
- iMac 本地网络同样全部超时，不是云端单点问题。

## 发布边界

- 国际站规则只放 `rules/candidates/`，保持 `verified: untested`。
- 不因为“规则结构合法”或“来源是 MIT”就把候选搬进 `rules/pilot/`。
- 公共包只接受 `verified: pass`；国际站候选不参与当前公共包。
- 当前 10 个已验证站点足够支撑第一版 v2 试点，国际站不阻塞发布。

## 什么才算验证通过

`verified: pass` 至少需要：

1. 真实页面可打开，并采集到页面上实际使用的图片 URL；
2. 规则改写后的 URL 返回 200，且内容类型是图片；
3. 改写后尺寸大于原图，或至少等于站点公开的最大尺寸；
4. 在规则文件中记录测试页面和 `verifiedAt`。

只有 CDN 直链测试、没有页面证据的，只能算预检，不能升级为 `pass`。不能用搜索引擎缩略图、缓存图或他人截图代替真实页面取样。

## 有国际出口时怎么跑

优先顺序：YouTube → Imgur → Reddit → Pinterest → Behance；ArtStation、Flickr 暂缓。

1. 在一台能访问国际站的机器上打开目标页面，采集 `img.currentSrc || img.src`。
2. 对每个候选规则执行同样的改写，抓取改写前后的尺寸。
3. 把页面 URL、样张 URL、改写前后尺寸写进对应 JSON 的 `evidence` 和 `note`。
4. 先在候选目录跑 `node tools/rule-v2-check.mjs --dir rules/candidates`，再移入 `rules/pilot/` 跑 `--public`。

可用出口：

- iMac 上已配置且可用的可信代理；
- 香港/新加坡等地的云主机；
- 手机热点或漫游网络。

登录墙仍然按浏览器接管流程处理，不保存账号密码；登录只用于取样，不改变站点规则。

## 当前状态

| 站点 | 状态 | 下一步 |
|---|---|---|
| YouTube 封面 | 候选，TLS 阻断 | 有出口后先做缩略图直链预检，再补页面证据 |
| Imgur | 候选，TLS 阻断 | 有出口后验证去 query |
| Reddit | 候选，TLS 阻断 | 有出口后验证 preview → i.redd.it |
| Pinterest | 候选，代理 502 | 有出口后验证 originals |
| Behance | 候选，代理 502 | 有出口后验证 source / Adobe size |
| ArtStation | 暂缓 | 现有路径写法未匹配真实 URL，需重新取样 |
| Flickr | 暂缓 | 规则复杂，页面不可达 |

矩阵总表见 `pilot/TEST-MATRIX.md`。
