# 20 站试点矩阵

状态说明：

- `样板`：已有第一方 v2 文件，在 `rules/pilot/`，尚未进入线上 `rules/index.json`。
- `待重写`：当前规则仍是 PhotoShow 4.92.2 legacy，不能直接发布。
- `待重测`：已有旧版真实回归结果，但 v2 规则还没重新跑。
- `暂缓`：登录墙、接口复杂或规则收益不明确，先不做。

国际站的网络限制和验证边界见 `../INTERNATIONAL.md`。

| # | 站点 | 测试地址 | 当前状态 | 目标规则来源 |
|---:|---|---|---|---|
| 1 | Bing 图片 | https://cn.bing.com/images/search?q=cat | 样板 `pass` | 第一方 `source` |
| 2 | 百度图片 | https://image.baidu.com/search/index?tn=baiduimage&word=猫 | 样板 `pass` | 第一方 `source` |
| 3 | 知乎 | https://www.zhihu.com/question/19550225 | 样板 `pass` | 第一方 `hd` |
| 4 | 豆瓣 | https://www.douban.com/ | 样板 `pass` | 第一方 `hd`（仅 view/pview） |
| 5 | 淘宝 | https://s.taobao.com/search?q=杯子 | 样板 `pass`（仅 CDN 后缀） | 第一方 `hd` |
| 6 | 1688 | https://s.1688.com/selloffer/offer_search.htm?keywords=杯子 | 样板 `pass`（仅 CDN 后缀） | 第一方 `hd` |
| 7 | GitHub | https://github.com/YDGG123/hover-image-zoom | 头像 `pass`（60×60 → 460×460）；blob/source 仍在候选 | Hover Zoom+ MIT（头像去 query） |
| 8 | B 站 | https://www.bilibili.com/ | 样板 `pass`；真实首页 13 张命中，抽检 672×378 → 2558×1439 | 第一方 `hdslb.com` 后缀规则 |
| 9 | 京东 | https://search.jd.com/Search?keyword=杯子&enc=utf-8 | 暂缓；旧版真实回归通过，但 `n1/s1200` 已是 1200×1200，未找到更大原图 | 独立 `360buyimg.com` 尺寸段 |
| 10 | 微博 | https://m.weibo.cn/ | 样板 `pass`；匿名移动端取样 480×928 → 720×1392、360×839 → 750×1748、头像 180×180 → 1080×1080 | Hover Zoom+ MIT（`sinaimg`） |
| 11 | 小红书 | https://www.xiaohongshu.com/explore | 样板 `pass`；登录后探索页取样 640×853 → 1080×1440、640×1138 → 1080×1920、头像 60×60 → 545×545 | 第一方 `sns-img-qc` 原图 |
| 12 | 搜狐 | https://www.sohu.com/ | 待重写；实测原图比缩略图更小，候选已撤回 | 重新取样 `itc.cn` |
| 13 | 站酷 | https://www.zcool.com.cn/ | 样板 `pass`；真实首页 520×390 → 1200×900 / 1322×991 | 第一方 `img.zcool.cn` 处理段 |
| 14 | ArtStation | https://www.artstation.com/ | 暂缓；Jina 项目 JSON + CDN 实测，`large/4k` 均 1920×1080，`original/` 403，无提升 | 暂缓 `original/` |
| 15 | Behance | https://www.behance.net/ | 样板 `pass`（CDN 直测）；1400×934 → 2048×1367、200×112 → 3840×2160；站点页 403 | Hover Zoom+ MIT（`source/`） |
| 16 | Flickr | https://www.flickr.com/ | `pass`；Jina Reader 页面取样 + CDN 直测，75×75 → 576×1024 | 第一方（缩略图 → `_b`） |
| 17 | Imgur | https://imgur.com/ | 样板 `pass`；435×534 → 1062×1306、435×580 → 1536×2048 | Hover Zoom+ MIT（去 `_d` 与 query） |
| 18 | Reddit | https://www.reddit.com/ | `pass`（Reddit submission JSON 取样）；preview 640/960/1080 → i 950/1064/1408/4096；页面仍 403 | Hover Zoom+ MIT（preview → i） |
| 19 | YouTube 封面 | https://www.youtube.com/watch?v=dQw4w9WgXcQ | 样板 `pass`；页面含 hqdefault/maxresdefault，480×360 → 1280×720 | 第一方 `i.ytimg.com` 封面规则 |
| 20 | Pinterest | https://www.pinterest.com/ | 样板 `pass`；页面 srcset 含 736x/1200x，736×736 → 1100×1100；550×550 保持 550×550 | Hover Zoom+ MIT（尺寸段 → `1200x`） |

## 扩展站点（20 站主清单外）

| 站点 | 测试地址 | 当前状态 | 目标规则来源 |
|---|---|---|---|
| Unsplash | https://unsplash.com/ | `pass`（CDN 直测）；2000×3000 → 4672×7008；站点页 401 Cloudflare | Hover Zoom+ MIT（去 query） |
| Pexels | https://www.pexels.com/ | `pass`（CDN 直测）；501×750 → 3874×5803；站点页 403 Cloudflare | Hover Zoom+ MIT（去尺寸后缀与 query） |
| Pixabay | https://pixabay.com/ | `pass`（CDN 直测）；427×640 → 853×1280；站点页 403 Cloudflare | Hover Zoom+ MIT（后缀 → 1280） |
| Bluesky | https://bsky.app/profile/bsky.app | `pass`；1000×1000 → 2400×2400 | Hover Zoom+ MIT（fullsize） |
| GIPHY | https://giphy.com/ | `pass`；100×100/200×200 → 480×480 | Hover Zoom+ MIT（预览 → giphy） |
| Dribbble | https://dribbble.com/ | `pass`（CDN 直测）；1200×900 → 1600×1200；站点页 202 空响应 | Hover Zoom+ MIT（去预览后缀与 query） |
| Wikimedia Commons | https://commons.wikimedia.org/ | `pass`；Commons API 取样，960×640 → 3000×2000 | 第一方（去 `/thumb/` 与尺寸前缀） |
| Wallhaven | https://wallhaven.cc/ | `pass`；首页 5 张缩略图，300×200 → 3840×1634 / 3840×2160 / 2074×1166 / 4928×3280；1 张源站原图 404 | 第一方（`th` small/lg → `w` full jpg） |
| BOOTH | https://booth.pm/ja | `pass`；首页 3 张 300×300 → 736×1024 / 1024×1024 / 736×1024 | 第一方（`booth.pximg.net` 去 `/c/` 参数） |
| Pixivision | https://www.pixivision.net/zh/ | `pass`；首页 3 张 1200×630 → 2881×4074 / 2809×3745 / 1500×2122；CDN 需 Referer | 第一方（`i.pximg.net` 去 `/c/` 裁切参数） |
| Bangumi | https://bangumi.tv/ | `pass`；首页 3 张 100×100 → 1400×1390 / 1200×1200 / 699×1000 | 第一方（`lain.bgm.tv` 去 `/r/` 尺寸前缀） |
| 腾讯视频 | https://v.qq.com/ | `pass`；首页 3 张小封面 175×245 → 770×1080 / 770×1080 / 906×1271 | 第一方（`tv.puui.qpic.cn` 小封面去 `_pic_` 尺寸段） |

## 决策

1. 不把剩余待重写站点一次性塞进 `rules/pilot/`，避免重演“批量导入、未逐站实测”。
2. 每个站点先在真实页面取样，规则标 `verified: pass` 后才进入 `--public` 校验。
3. Hover Zoom+ 规则按 MIT 使用，`SOURCES.json` 记录 `sourceRef: hoverzoom`、commit、源文件；不复制函数型逻辑。
4. 优先做 7–12（GitHub、B站、京东、微博、小红书、搜狐），再做图片站 14–20。
5. 20 站里没有 `jd.com` 独立域名文件，旧包用品牌键 `jd`；v2 是否保留品牌键，等京东规则重写时再定。
