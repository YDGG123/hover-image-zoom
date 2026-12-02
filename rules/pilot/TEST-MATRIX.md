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
| 7 | GitHub | https://github.com/YDGG123/hover-image-zoom | 头像 `pass`（60×60 → 460×460）；blob/source 已测：source 无放大收益、blob 503 阻断，均未入 pilot | Hover Zoom+ MIT（头像去 query） |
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
| AcFun | https://www.acfun.cn/ | `pass`；首页 3 张 100×100 → 500×500 / 1024×1024 / 446×445 | 第一方（`imgs.aixifan.com` 去 `imageView2` query） |
| bgm.tv | https://bgm.tv/ | `pass`；首页 4 张 400×570 → 1366×1948 / 480×678 / 1086×1536 / 2908×4096 | 第一方（`lain.bgm.tv` 去 `/r/` 尺寸前缀） |
| chii.in | https://chii.in/ | `pass`；与 bgm.tv 同 CDN，4 张同上 | 第一方（`lain.bgm.tv` 去 `/r/` 尺寸前缀） |
| pixiv.net | https://www.pixiv.net/ | 头像 `pass`；4 张 50×50 → 400×400 / 640×640 / 400×400 / 610×609；作品页 403 | 第一方（头像 `_50` → 原图） |
| 51miz | https://www.51miz.com/ | `pass`；3 张 280×140 → 6000×3000 / 7087×3543 / 1153×575 | 第一方（`imgs-qn.51miz.com` 去 `imageMogr2` query） |
| Apple | https://www.apple.com/ | `pass`；3 张 1250×668 → 3000×1600 | 第一方（`is1-ssl.mzstatic.com` 首页横幅放大） |
| 携程 | https://www.ctrip.com/ | `pass`；3 张 160×160 → 4000×2667 / 1920×1280 / 2500×1667 | 第一方（`dimg04.c-ctrip.com` 去 `_C_160_160`） |
| The Movie Database | https://www.themoviedb.org/ | `pass`；3 张 128×128 → 358×626 / 1192×837 / 2560×1440；另 1 张 1920×600 → 2560×1440 | Hover Zoom+ MIT（`/p/<尺寸段>/` → `/p/original/`） |

## 2026-12-01 20 站批测

对 legacy 优先队列中的 20 个域名做首页取样，每站按 legacy `hd` 规则实际改写并下载前后图片；判定要求至少 3 张样本，至少 2 张改写后面积变大。结果只代表当次首页/样本路径，不自动推广到同站详情页。

| 站点 | 首页图片数 | 结果 | 说明 |
|---|---:|---|---|
| `bgm.tv` | 63 | **pass** | `lain.bgm.tv/r/400/pic/cover/...` 去 `/r/`；4 张 400×570 → 1366×1948、480×678、1086×1536、2908×4096 |
| `chii.in` | 63 | **pass** | 与 bgm.tv 同 CDN；同上 4 张通过 |
| `pixiv.net` | 40 | **pass（仅头像）** | `user-profile/..._50.jpg` 去 `_50`；4 张 50×50 → 400×400、640×640、400×400、610×609；作品页 403 未验证 |
| `acfun.cn` | 79 | **pass** | `imgs.aixifan.com/...?imageView2/...` 去 query；3 张 100×100 → 500×500、1024×1024、446×445；批量脚本因 CDN 抓取异常记为 0/0，人工复核通过 |
| `alibaba.com` | 105 | fail | `ps-alibaba.com-6` 0/4；`_1200x1200` 把 1428×360 压成 1200×303，规则方向不成立 |
| `699pic.com` | 167 | no-match | 首页 167 张几乎全是 `st-static.699pic.com` UI 图，legacy 规则只匹配 `video_cover/`、`images/...!`，无内容图样本 |
| `tumblr.com` | 117 | no-match | 页面用 `64.media.tumblr.com/.../s1280x1920/...`，legacy 规则要求 `_<数字>` 后缀；去掉尺寸目录返回 404，未找到可用原图路径 |
| `fengniao.com` | 250 | insufficient | 仅 2 张原图 200；去 query 后 403，疑似 `auth_key` 失效，不能算通过 |
| `dgtle.com` | 21 | fail | `ps-dgtle.com-1` 0/4；2000×1124 被改成 1800×1012，反而变小 |
| `plurk.com` | 160 | fail | `ps-plurk.com-1/2/5` 改写后 404；旧规则路径已失效 |
| `alimama.com` | 1 | insufficient | 只有 1 张图，样本不足 |
| `goofish.com` | 1 | insufficient | 只有 1 张图，样本不足 |
| `znzmo.com` | 2 | no-match | 2 张图，legacy 规则不匹配 |
| `znztv.com` | 2 | no-match | 2 张图，legacy 规则不匹配 |
| `y.qq.com` | 4 | no-match | 只有 UI 图标，没有内容图 |
| `alibaba-inc.com` | 0 | no-match | 首页 13KB，图片由 JS 渲染 |
| `fliggy.com` | 0 | no-match | 首页 7KB，图片由 JS 渲染 |
| `mi.com` | 0 | no-match | 首页 8.5KB，图片由 JS 渲染 |
| `xiaomi.com` | 0 | no-match | 首页 8.5KB，图片由 JS 渲染 |
| `cnu.cc` | — | no-match | 请求返回 `000`，未取得页面 |

批次结论：4 个站点具备可复现的原图收益，已写入 `rules/pilot`；其余 16 个没有把未验证规则塞进 pilot。`acfun.cn` 的规则已按 3 张人工复核样本登记，后续如 CDN 抓取异常复现，优先检查 Referer/防盗链而不是放宽判定。

## 2026-12-01 20 站批测（第二批）

同样按首页取样、legacy `hd` 规则实际改写、下载前后图片；判定门槛为至少 3 张样本、至少 2 张改写后面积变大。本批从 `legacy/TRIAGE.md` 的剩余队列中选 20 个域，结果如下。

| 站点 | 首页图片数 | 结果 | 说明 |
|---|---:|---|---|
| `51miz.com` | 502 | **pass** | `imgs-qn.51miz.com` 去 `?imageMogr2/...`；3 张 280×140 → 6000×3000、7087×3543、1153×575 |
| `apple.com` | 87 | **pass** | `is1-ssl.mzstatic.com` 的 `1250x668sr` → `3000x1600sr`；3 张 1250×668 → 3000×1600 |
| `ctrip.com` | 52 | **pass** | `dimg04.c-ctrip.com` 去 `_C_160_160`；3 张 160×160 → 4000×2667、1920×1280、2500×1667 |
| `123rf.com` | 41 | inconclusive | `next-images.123rf.com` 代理带 `url=` 时返回 400，原图 200；没有可比的前后基准 |
| `58pic.com` | 109 | inconclusive | 原预览图 401，追加 `!w1024_nowater` 后 200、1024×2216；不能证明改写前可用 |
| `deviantart.com` | 96 | fail | 旧头像规则 `a.deviantart.net/avatars-big` 0/4；页面已直接用 `avatars-big`，规则无法再放大 |
| `target.com` | 5 | no-match | 首页只有 `assets.targetimg1.com` 的 favicon 类静态图，没有商品图 |
| `duitang.com` | 8 | no-match | 去掉 `x-image-process` 后仍为 132×132 / 60×60，没有收益 |
| `500px.com` | 0 | no-match | 首页 3.4KB，图片由 JS 渲染 |
| `9gag.com` | 1 | no-match | 首页只有 1 张 OG 图 |
| `bestbuy.com` | 0 | no-match | 请求返回 `000` |
| `bestbuy.ca` | 0 | no-match | 首页 403 |
| `etsy.com` | 0 | no-match | 首页 403 |
| `booking.com` | 0 | no-match | 首页 202，无图片内容 |
| `dianping.com` | 0 | no-match | 首页 2.9KB，图片由 JS 渲染 |
| `epicgames.com` | 0 | no-match | 首页 403 |
| `fanart.tv` | 0 | no-match | 首页 403 |
| `qzone.qq.com` | 6 | no-match | 只有 qzonestyle / qzs 静态图，没有内容图 |
| `etao.com` | 0 | no-match | 首页 1KB，已无有效内容 |
| `aliexpress` | 0 | no-match | 首页 2KB，图片由 JS 渲染；规则文件还是品牌键，暂不处理 |

批次结论：3 个站点通过并写入 `rules/pilot`；其余 17 个没有可复现收益，已加入 `legacy-triage` 的 tested-no-benefit 集合，避免下一批重复抽测。`58pic` 的 1024×2216 只能说明“改写后可用”，不能说明“改写前有提升”，因此不写成 `pass`。

## 2026-12-01 HoverZoom 第 1 批（20 插件）

从 Hover Zoom+ 332 个站点插件中取 20 个未覆盖域名做首页取样。字节、状态码是本次结果，不代表站点永久可用；只有达到 3 张样本、至少 2 张面积变大的规则才进入 pilot。

| 站点 | 首页图片数 | 结果 | 说明 |
|---|---:|---|---|
| `themoviedb.org` | 50 | **pass** | `media.themoviedb.org/t/p/<尺寸段>/` → `/p/original/`；3 张 128×128 → 358×626、1192×837、2560×1440 |
| `tuchong.com` | 54 | no-match | 首页只有 `s1.tuchong.com/event-banners/`，没有 `/l_`、`/sm/`、`/ft640/` 等内容图路径 |
| `nasa.gov` | 436 | no-match | 页面图片已是 `assets.science.nasa.gov/...` 原图，未出现 `~thumb`/`~small`/`~medium` |
| `myanimelist.net` | 171 | no-match → **pass** | 首页直接用 `cdn.myanimelist.net/images/anime/...` 原图，没有 `/r/<宽>x<高>/` 缩略路径；后按插件注释样本与 CDN 5/5 张实测补测通过 |
| `huaban.com` | 0 | no-match | 首页 987 字节，图片由 JS 渲染 |
| `temu.com` | 0 | no-match | 首页 2.9KB 壳页，无内容图 |
| `gamekult.com` | 1 | no-match | 只有站点 logo，没有 `_1.jpg` 内容图 |
| `metmuseum.org` | 0 | blocked | 首页 429，未取得有效页面 |
| `loc.gov` | 3 | no-match | 只有 favicon 和 1 张 Webcast 背景图，未命中 `_150px.jpg` 规则 |
| `asos.com` | 0 | blocked | HTTP/2 INTERNAL_ERROR，未取得页面 |
| `rakuten.co.jp` | 0 | blocked | 首页 43 字节，无有效内容 |
| `smugmug.com` | 0 | blocked | 首页 403 |
| `pixnet.net` | 0 | blocked | TLS 连接失败 |
| `istockphoto.com` | 0 | blocked | TLS 连接失败 |
| `newegg.com` | 0 | blocked | 首页 403 |
| `threadless.com` | 0 | blocked | 首页 403 |
| `zenfolio.com` | 0 | blocked | 首页 403 |
| `fotocommunity.de` | 0 | blocked | 首页 403 |
| `modelmayhem.com` | 0 | blocked | TLS 连接失败 |
| `boardgamegeek.com` | 0 | blocked | 首页 403 |

批次结论：1 个站点通过并写入 `rules/pilot`；其余 19 个没有可复现收益或被反爬阻断。`themoviedb.org` 的 3 张样本和 1 张横幅均通过代理下载，前后图尺寸已记录在规则 `evidence`。

## 2026-12-01 Hover Zoom+ 332 插件全量核查

静态筛出 **130** 个可做纯 URL 重写的站点插件；每站首页取样，至少 3 张可测样本、至少 2 张面积变大才写入 pilot。云主机直连 + iMac 代理各跑一轮。最终新增 **28** 个域；另有 4 个达到门槛但样本中出现缩小，主动拒绝；`twibooru` 尺寸通过但按 booru 敏感站点策略排除。

| 站点 | 插件 | 结果 | 说明 |
|---|---|---|---|
| `allocine.fr` | `allocine.js` | **pass** | 350×135 → 1024×400；350×135 → 1024×400；350×135 → 1024×400 |
| `aol.com` | `aol.js` | **pass** | 500×250 → 1000×750；500×250 → 1000×750；500×250 → 1000×750 |
| `blu-ray.com` | `bluray.js` | **pass** | 70×90 → 1168×1497；70×89 → 1180×1500；70×86 → 1620×2000 |
| `ebay.com` | `ebay.js` | **pass** | 960×686 → 1600×1143；960×686 → 1600×1143；500×500 → 580×580 |
| `escapistmagazine.com` | `escapistmagazine.js` | **pass** | 1024×603 → 1500×883；1024×603 → 1500×883；400×267 → 1536×1024 |
| `events-gallery.ch` | `events-gallery_ch.js` | **pass** | 320×213 → 600×399；320×213 → 600×399；320×213 → 600×399 |
| `flipkart.com` | `flipkart.js` | **pass** | 280×320 → 437×500；280×320 → 437×500；280×318 → 440×500 |
| `fubiz.net` | `fubiz.js` | **pass** | 440×285 → 1920×1280；440×285 → 1536×1024；440×285 → 880×875 |
| `funnyjunk.com` | `funnyjunk.js` | **pass** | 160×160 → 1638×2048；160×160 → 1440×1232；160×160 → 1744×1284 |
| `goodreads.com` | `goodreads.js` | **pass** | 98×148 → 315×475；98×148 → 264×400；98×148 → 265×400 |
| `ldlc.com` | `ldlc.js` | **pass** | 150×150 → 1136×1136；150×150 → 1000×1000；150×150 → 2000×2000 |
| `listal.com` | `listal.js` | **pass** | 40×40 → 200×200；80×80 → 1118×1491；80×80 → 400×400 |
| `lostfilm.info` | `lostfilm.js` | **pass** | 40×60 → 600×889；40×62 → 590×900；40×58 → 600×857 |
| `lostfilm.tv` | `lostfilmtv.js` | **pass** | 40×40 → 715×330；40×40 → 715×330；40×40 → 715×330 |
| `meetup.com` | `meetup.js` | **pass** | 80×80 → 1041×1041；80×80 → 1041×1041；80×80 → 1536×1536 |
| `myanimelist.net` | `myanimelist.js` | **pass** | 100×72 → 900×648；105×157 → 1733×2600；225×318 → 318×450 |
| `nofrag.com` | `nofrag.js` | **pass** | 1920×1080 → 3840×2160；696×392 → 1920×1080；696×365 → 764×401 |
| `photo-forum.net` | `photo-forum.js` | **pass** | 594×400 → 1857×1251；706×400 → 1920×1088；599×400 → 1300×868 |
| `photoforum.ru` | `photoforum.js` | **pass** | 160×240 → 625×937；240×160 → 1500×1000；240×160 → 1500×1000 |
| `photopost.cz` | `photopost.js` | **pass** | 150×150 → 642×1000；150×150 → 1500×994；150×150 → 4096×3072 |
| `pic2.me` | `pic2me.js` | **pass** | 280×175 → 1920×1200；280×175 → 2560×1440；280×175 → 2560×1600 |
| `picturepush.com` | `picturepush.js` | **pass** | 640×495 → 1024×791；100×100 → 768×1024；100×100 → 750×750 |
| `pokellector.com` | `pokellector.js` | **pass** | 280×391 → 570×795；280×391 → 570×795；280×391 → 570×795 |
| `spinchat.com` | `spinchat.js` | **pass** | 90×90 → 373×280；90×90 → 360×640；90×90 → 481×640 |
| `stocksnap.io` | `stocksnap.js` | **pass** | 373×280 → 960×720；210×280 → 960×1280；201×280 → 960×1337 |
| `tenor.com` | `tenor.js` | **pass** | 165×165 → 374×374；220×165 → 400×300；220×331 → 332×498 |
| `viewbug.com` | `viewbug.js` | **pass** | 680×1384 → 785×1600；680×453 → 1600×1066；680×906 → 1200×1600 |
| `wykop.pl` | `wykop.js` | **pass** | 400×300 → 480×360；1200×675 → 1200×675；400×210 → 2400×1260 |

其余 102 个候选：38 个 blocked、56 个 no-match、2 个 fail、2 个 insufficient、4 个 rejected-quality（airbnb / rottentomatoes / cgcookie / myspace）。89 个站点插件依赖 DOM/API，28 个全站插件依赖 DOM/API，25 个全站 CDN 插件缺少跨站作用域，均未强塞进公共包。逐条见 `rules/hoverzoom/README.md` 与 `catalog.json`。

## 2026-12-01 Image Max URL 全量提取与验证

从 `qsniyg/maxurl` `2026.11.0` / `585ccd6` 的 `src/userscript.ts` 静态提取 3,184 条显式域名 URL 重写分支。按源注释至少 3 个同域样本筛出 186 条候选；176 条非敏感域逐对下载前后图，判定门槛为至少 3 对可测、至少 2 对面积变大。

通过 35 条，写入 pilot；另有 2 条 fail、136 条 insufficient、3 条质量拒绝、10 条敏感域排除。`sample-pass-only` 2,452 条只证明能复现源注释，不进入公共包。

| 站点 | 来源 | 结果 | 说明 |
|---|---|---|---|
| `9b16f79ca967fd0708d1-2713572fef44aa49ec323e813b06d2d9.ssl.cf2.rackcdn.com` | `maxurl` | **pass** | 1140×798 → 1200×800；600×450 → 1200×900；300×300 → 1200×800；源行 112345 |
| `animatetimes.com` | `maxurl` | **pass** | 200×300 → 413×620；200×300 → 413×620；302×453 → 413×620；源行 119038 |
| `app.igroovemusic.com` | `maxurl` | **pass** | 500×500 → 3000×3000；500×500 → 3000×3000；350×350 → 1980×1980；源行 134566 |
| `autoimg.cn` | `maxurl` | **pass** | 640×480 → 1920×1440；184×104 → 1280×720；240×180 → 640×480；源行 46989 |
| `cdn-redfin.com` | `maxurl` | **pass** | 623×414 → 1280×853；623×414 → 1024×768；623×414 → 640×427；源行 84959 |
| `cdn.futura-sciences.com` | `maxurl` | **pass** | 1770×1106 → 1770×1092；300×300 → 630×300；640×400 → 1920×1200；源行 102025 |
| `cdnimpuls.com` | `maxurl` | **pass** | 400×229 → 640×360；640×358 → 675×378；200×331 → 634×1048；源行 75790 |
| `d1jo5b1m9v3ic.cloudfront.net` | `maxurl` | **pass** | 400×533 → 900×1200；388×388 → 388×388；400×400 → 829×829；源行 88496 |
| `file.veryzhun.com` | `maxurl` | **pass** | 600×337 → 5247×2951；400×258 → 4106×2655；400×266 → 5354×3569；源行 111255 |
| `hdnux.com` | `maxurl` | **pass** | 859×1024 → 1600×1907；441×294 → 2048×1365；225×150 → 2048×1364；源行 51333 |
| `hellomagazine.com` | `maxurl` | **pass** | 683×1024 → 2400×3600；960×960 → 3300×2171；1920×1440 → 3330×4996；源行 130399 |
| `holod.ru` | `maxurl` | **pass** | 283×400 → 1209×1700；350×248 → 1220×869；500×500 → 1200×1200；源行 125966 |
| `i.pcmag.com` | `maxurl` | **pass** | 4032×2268 → 4032×2268；759×427 → 1280×720；900×506 → 1280×720；源行 119067 |
| `ignimgs.com` | `maxurl` | **pass** | 180×180 → 1024×1024；358×603 → 760×1280；946×532 → 1280×720；源行 47320 |
| `imagebox.cz.osobnosti.cz` | `maxurl` | **pass** | 150×200 → 2312×3080；81×100 → 490×600；1440×900 → 1600×1198；源行 74028 |
| `images.ladepeche.fr` | `maxurl` | **pass** | 885×500 → 3217×2145；780×520 → 3217×2145；300×225 → 1200×784；源行 92622 |
| `images.vrt.be` | `maxurl` | **pass** | 960×540 → 1024×575；480×320 → 1920×1278；800×450 → 2800×632；源行 88028 |
| `img.lemde.fr` | `maxurl` | **pass** | 688×476 → 2000×1384；1440×960 → 2000×2816；930×1248 → 2000×2679；源行 91172 |
| `ipravda.sk` | `maxurl` | **pass** | 132×132 → 3008×1960；833×1250 → 833×1250；1200×1762 → 3360×4936；源行 61430 |
| `media.aintitcool.com` | `maxurl` | **pass** | 680×438 → 1200×773；460×345 → 621×466；1000×563 → 1000×563；源行 72707 |
| `media.karousell.com` | `maxurl` | **pass** | 226×320 → 226×320；439×320 → 621×452；320×320 → 1080×1080；源行 87838 |
| `modelsocietyimagecloud.blob.core.windows.net` | `maxurl` | **pass** | 144×180 → 620×775；330×412 → 620×775；144×180 → 620×775；源行 130915 |
| `pyxis.nymag.com` | `maxurl` | **pass** | 100×100 → 3200×2128；700×467 → 1200×800；849×566 → 2113×1572；源行 39127 |
| `rooftop1976.com` | `maxurl` | **pass** | 450×600 → 1848×2464；470×627 → 2831×3775；450×600 → 1848×2464；源行 47275 |
| `s.libertaddigital.com` | `maxurl` | **pass** | 480×720 → 900×1350；244×386 → 800×1266；375×225 → 800×264；源行 75618 |
| `seoul.co.kr` | `maxurl` | **pass** | 580×303 → 1200×628；620×777 → 620×777；299×388 → 2500×3235；源行 47096 |
| `snowonly.com` | `maxurl` | **pass** | 217×217 → 1000×652；154×102 → 1000×652；889×652 → 1000×652；源行 134217 |
| `starzone.ragalahari.com` | `maxurl` | **pass** | 200×299 → 1919×2872；200×300 → 1920×2880；300×200 → 1919×1280；源行 133479 |
| `theplancollection.com` | `maxurl` | **pass** | 891×593 → 1500×1000；891×593 → 1500×1000；267×241 → 970×647；源行 112220 |
| `tmcdn.co.nz` | `maxurl` | **pass** | 352×264 → 1600×1066；175×117 → 1600×1066；64×43 → 1600×1066；源行 135578 |
| `tonikawa.com` | `maxurl` | **pass** | 960×540 → 1920×1080；959×540 → 1920×1080；959×540 → 1920×1080；源行 112990 |
| `trends.com.cn` | `maxurl` | **pass** | 480×721 → 1160×1742；320×320 → 462×347；429×666 → 429×666；源行 75472 |
| `wfmu.org` | `maxurl` | **pass** | 40×30 → 720×540；710×355 → 710×355；150×150 → 500×500；源行 136699 |
| `wideapp.co` | `maxurl` | **pass** | 640×480 → 2048×1536；320×480 → 1066×1600；272×480 → 480×848；源行 131168 |
| `wn.com` | `maxurl` | **pass** | 150×113 → 2576×1932；82×120 → 1152×1681；458×374 → 2731×2230；源行 82994 |

完整目录与逐样本记录见 `rules/maxurl/`。

## 2026-12-02 恢复与扩站

新增 19 个域，其中 6 个为误伤恢复、13 个为扩站。2 组可测的条目在 note 中已说明；未把 2 组样本当作 3 组页面样本。

| 站点 | 来源 | 结果 | 说明 |
|---|---|---|---|
| `assets.goodhousekeeping.co.uk` | `maxurl` | **pass** | 380×380 → 496×496；190×190 → 590×590；190×190 → 496×496；实测 3/3 |
| `fdn.gsmarena.com` | `maxurl` | **pass** | 1200×800 → 4200×2800；728×314 → 4200×1812；97×216 → 720×1600；实测 3/3 |
| `g.denik.cz` | `maxurl` | **pass** | 140×210 → 600×900；1260×709 → 1600×1067；75×75 → 1300×900；实测 3/3 |
| `images.kolonmall.com` | `maxurl` | **pass** | 610×915 → 1500×2250；1500×2250 → 1500×2250；610×915 → 1500×2250；实测 3/2 |
| `popsugar-assets.com` | `maxurl` | **pass** | 550×364 → 2133×1411；1024×677 → 2133×1411；320×212 → 2133×1411；实测 3/3 |
| `onsugar.com` | `maxurl` | **pass** | 550×364 → 2133×1411；1024×677 → 2133×1411；320×212 → 2133×1411；实测 3/3 |
| `abcnews.com` | `maxurl` | **pass** | 240×135 → 2592×1756；1127×1600 → 1825×2592；实测 2/2 |
| `assets.byub.org` | `maxurl` | **pass** | 1080×607 → 3840×2160；400×225 → 1024×576；实测 2/2 |
| `cdn.80.lv` | `maxurl` | **pass** | 920×517 → 996×560；400×360 → 2048×1152；实测 2/2 |
| `cdn.asiatatler.com` | `maxurl` | **pass** | 1584×780 → 1920×1200；1333×2000 → 3599×5399；实测 2/2 |
| `d38fgd7fmrcuct.cloudfront.net` | `maxurl` | **pass** | 200×200 → 1276×1276；200×200 → 1276×1276；实测 2/2 |
| `img.animatetimes.com` | `maxurl` | **pass** | 200×300 → 413×620；302×453 → 413×620；200×300 → 413×620；实测 3/3 |
| `img.cache.vevo.com` | `maxurl` | **pass** | 281×159 → 688×386；220×220 → 797×597；200×200 → 800×450；实测 3/3 |
| `static.noticiasaominuto.com` | `maxurl` | **pass** | 829×1080 → 2560×1440；1920×1080 → 2560×1440；720×1080 → 2560×1440；实测 3/3 |
| `steamstatic.com` | `maxurl` | **pass** | 600×337 → 1920×1080；600×337 → 1920×1080；实测 2/2 |
| `terrigen-cdn-dev.marvel.com` | `maxurl` | **pass** | 1800×2700 → 3600×5400；2784×1856 → 5568×3712；实测 2/2 |
| `static.nonograms.ru` | `maxurl` | **pass** | 84×116 → 529×749；94×110 → 595×711；实测 2/2 |
| `rockantenne.hamburg` | `maxurl` | **pass** | 300×300 → 600×600；200×200 → 600×600；实测 2/2 |
| `starwalk.space` | `maxurl` | **pass** | 1140×641 → 1920×1080；200×112 → 2912×1632；实测 2/2 |

## 2026-12-02 第二批扩站（66 个域，MaxURL）

| 站点 | 来源 | 结果 | 说明 |
|---|---|---|---|
| `animeanime.jp` | `maxurl` | **pass** | 360×240 → 640×360；400×517 → 640×828；源行 89488 |
| `cdn-yotpo-images-production.yotpo.com` | `maxurl` | **pass** | 350×350 → 891×997；350×350 → 4032×3024；源行 96441 |
| `hdqwalls.com` | `maxurl` | **pass** | 602×339 → 4725×3150；300×200 → 3840×2160；300×200 → 3500×2329；源行 55040 |
| `img.zeit.de` | `maxurl` | **pass** | 1000×562 → 3000×2000；720×720 → 3000×2000；源行 135469 |
| `imgcp.aacdn.jp` | `maxurl` | **pass** | 488×312 → 1006×644；488×313 → 1720×1102；源行 63012 |
| `trrsf.com` | `maxurl` | **pass** | 620×300 → 965×370；124×187 → 395×594；源行 63779 |
| `vnecdn.net` | `maxurl` | **pass** | 496×297 → 496×298；500×333 → 600×400；源行 95369 |
| `www.atpress.ne.jp` | `maxurl` | **pass** | 160×240 → 1200×1800；160×240 → 1200×1800；589×840 → 1200×1712；源行 59729 |
| `4sqi.net` | `maxurl` | **pass** | 200×200 → 960×540；200×200 → 540×960；源行 51780 |
| `cdn.rebrickable.com` | `maxurl` | **pass** | 180×144 → 1920×1027；180×180 → 2879×2160；源行 119211 |
| `cdn.thinglink.me` | `maxurl` | **pass** | 1024×724 → 1920×1358；320×178 → 759×422；源行 61998 |
| `cdn107.com` | `maxurl` | **pass** | 50×50 → 1425×1425；200×200 → 320×320；源行 57695 |
| `cdnstatic.rg.ru` | `maxurl` | **pass** | 300×200 → 1000×667；925×616 → 1000×667；源行 120013 |
| `celebshq.com` | `maxurl` | **pass** | 150×150 → 495×640；269×380 → 453×640；源行 104643 |
| `createphotocalendars.com` | `maxurl` | **pass** | 214×300 → 856×1200；214×300 → 856×1200；源行 86246 |
| `dilangwyn.com` | `maxurl` | **pass** | 500×500 → 1800×1200；500×500 → 900×1200；源行 116954 |
| `dlcdnwebimgs.asus.com` | `maxurl` | **pass** | 80×80 → 2400×2400；292×292 → 2000×2000；源行 120963 |
| `expo.advance.net` | `maxurl` | **pass** | 960×624 → 3260×2119；960×672 → 1024×717；源行 86567 |
| `expofashionmagazine.com` | `maxurl` | **pass** | 500×750 → 1000×1499；500×750 → 683×1024；源行 89308 |
| `fimgs.net` | `maxurl` | **pass** | 130×97 → 960×1342；375×500 → 450×600；源行 79723 |
| `gaia.adage.com` | `maxurl` | **pass** | 642×428 → 1200×800；322×215 → 1200×800；源行 47445 |
| `galeria.cdn.velvet.hu` | `maxurl` | **pass** | 707×976 → 2832×3911；1300×735 → 4173×2358；源行 66975 |
| `gazeta.ua` | `maxurl` | **pass** | 290×232 → 600×480；570×855 → 634×951；源行 77034 |
| `girlsnews.tv` | `maxurl` | **pass** | 288×433 → 669×1004；100×100 → 669×1004；源行 128117 |
| `gonet.cz` | `maxurl` | **pass** | 250×167 → 1497×1000；250×245 → 563×552；源行 88183 |
| `hairstyles.thehairstyler.com` | `maxurl` | **pass** | 200×240 → 863×1036；100×120 → 200×240；源行 57703 |
| `harry-potter.net.pl` | `maxurl` | **pass** | 333×500 → 449×675；100×67 → 649×432；源行 73579 |
| `i.daily.jp` | `maxurl` | **pass** | 447×450 → 954×960；89×200 → 427×960；源行 127966 |
| `i.fod.fujitv.co.jp` | `maxurl` | **pass** | 300×300 → 600×600；871×490 → 1920×1080；源行 136160 |
| `i.gzn.jp` | `maxurl` | **pass** | 560×315 → 1200×675；400×225 → 1280×720；源行 59550 |
| `i.kfs.io` | `maxurl` | **pass** | 500×500 → 1400×1400；200×200 → 500×500；源行 68570 |
| `i.mdel.net` | `maxurl` | **pass** | 500×612 → 883×1080；160×160 → 900×1080；源行 78861 |
| `icdn.cda.pl` | `maxurl` | **pass** | 180×252 → 585×818；299×418 → 585×818；源行 90208 |
| `ilmessaggero.it` | `maxurl` | **pass** | 480×639 → 660×879；620×337 → 960×4166；源行 105589 |
| `im.tiscali.cz` | `maxurl` | **pass** | 432×432 → 999×999；720×405 → 1400×788；源行 133214 |
| `images.allocine.fr` | `maxurl` | **pass** | 160×213 → 1175×1600；660×899 → 1175×1600；源行 72565 |
| `images.techhive.com` | `maxurl` | **pass** | 580×326 → 1920×1080；300×225 → 1920×1080；源行 60029 |
| `img.championat.com` | `maxurl` | **pass** | 653×490 → 660×495；1200×900 → 1350×900；源行 126802 |
| `img.drillspin.com` | `maxurl` | **pass** | 200×200 → 270×360；144×144 → 200×200；源行 61848 |
| `img.gazeta.ru` | `maxurl` | **pass** | 1500×1000 → 2100×1400；895×505 → 1500×844；源行 120451 |
| `img.karaoketexty.sk` | `maxurl` | **pass** | 133×100 → 500×375；90×80 → 440×387；源行 99944 |
| `img.neirong.plus` | `maxurl` | **pass** | 960×540 → 2130×1198；960×540 → 2160×1215；源行 118283 |
| `img.onestore.co.kr` | `maxurl` | **pass** | 237×423 → 1080×1920；182×182 → 212×212；源行 56943 |
| `img.rgstatic.com` | `maxurl` | **pass** | 1920×1080 → 2000×1125；780×1170 → 1000×1500；源行 126765 |
| `jpopsuki.eu` | `maxurl` | **pass** | 220×220 → 1400×1400；220×330 → 1000×1500；源行 104687 |
| `lff.lv` | `maxurl` | **pass** | 140×210 → 341×512；800×640 → 1125×547；源行 133857 |
| `livesport.ru` | `maxurl` | **pass** | 510×287 → 730×411；240×135 → 730×411；源行 84923 |
| `lovethispic.com` | `maxurl` | **pass** | 195×163 → 480×563；195×163 → 640×639；源行 84106 |
| `m.blog.hu` | `maxurl` | **pass** | 145×180 → 816×1011；120×159 → 1502×2000；源行 88688 |
| `media.bizj.us` | `maxurl` | **pass** | 300×300 → 1024×1536；100×100 → 1024×1479；源行 79752 |
| `media.senscritique.com` | `maxurl` | **pass** | 130×177 → 1503×2048；150×230 → 183×276；源行 44683 |
| `mim.p7s1.io` | `maxurl` | **pass** | 940×529 → 1920×1080；1200×900 → 5000×2812；源行 128296 |
| `nusabali.com` | `maxurl` | **pass** | 560×400 → 850×489；800×460 → 850×489；源行 61930 |
| `photocloud.sbs.co.kr` | `maxurl` | **pass** | 640×427 → 2700×1800；600×600 → 2700×1800；源行 32328 |
| `pricespy-75b8.kxcdn.com` | `maxurl` | **pass** | 140×140 → 600×600；280×280 → 500×369；源行 119098 |
| `r.mtdata.ru` | `maxurl` | **pass** | 50×50 → 465×708；480×336 → 600×420；源行 72662 |
| `s-cdn.sportbox.ru` | `maxurl` | **pass** | 500×280 → 1200×600；960×480 → 1200×600；源行 96789 |
| `s3c.es` | `maxurl` | **pass** | 880×1351 → 2560×3931；770×433 → 4493×2527；源行 99469 |
| `soemo.co.uk` | `maxurl` | **pass** | 120×161 → 420×557；256×161 → 382×240；源行 104168 |
| `thoimoi.vn` | `maxurl` | **pass** | 510×356 → 660×460；250×157 → 860×537；源行 92164 |
| `ton.eu` | `maxurl` | **pass** | 700×525 → 1420×1065；460×276 → 1420×852；源行 133913 |
| `tr-osdcp.qunarzz.com` | `maxurl` | **pass** | 481×320 → 2047×1363；640×426 → 2047×1363；源行 87399 |
| `vip-public.people.com.cn` | `maxurl` | **pass** | 400×267 → 1024×683；800×534 → 1024×683；源行 67008 |
| `wallls.com` | `maxurl` | **pass** | 700×392 → 8000×4500；290×182 → 1920×1080；源行 59061 |
| `xportsnews.com` | `maxurl` | **pass** | 160×240 → 550×825；160×106 → 550×367；源行 81949 |
| `youla.io` | `maxurl` | **pass** | 780×780 → 1125×2000；720×720 → 2000×2000；源行 125048 |

## PhotoShow 国内站独立扩站（2026-12-02）

| 站点 | 页面 | 结果 | 规则 |
|---|---|---|---|
| 猫眼电影 | https://www.maoyan.com/ | **pass**；3/3：120×80 → 1806×2632、140×194 → 2700×4000、320×440 → 1280×1779 | 第一方（`pipi.cn` 的 `imageView2/1` → `imageView2/0`） |
| 美叶 | https://meiye.art/ | **pass**；3/3：400×531 → 928×1232、400×714 → 816×1456、400×500 → 960×1200 | 第一方（去 `imageView2` 查询） |
| BOSS直聘 | https://www.zhipin.com/ | **pass**；2/2：60×60 → 180×180、60×60 → 1024×1024 | 第一方（去 `x-oss-process=image/resize`） |
| 斗鱼 | https://www.douyu.com/9999 | **pass**；2/2：48×48 → 200×200 | 第一方（头像 `_small` → `_big`） |
| 千图网 | https://www.58pic.com/newpic/76578643.html | **pass（source-only）**；登录/付费前 `#tool_no_water_pic_url` 为空；只在站点填入授权原图时进入候选 | 第一方（`document` + `target: #preview-1`，不拼 URL） |

PhotoShow 仅用于发现站点；未复制其规则实现。除千图只读站点授权字段外，其余付费图库候选排除，对照见 `rules/photoshow-cn-coverage.md`。

## 2026-12-02 追加国内 3 站

| 站点 | 页面 | 结果 | 规则 |
|---|---|---|---|
| 美团 | https://www.meituan.com/ | **pass**；3/3：1334×534 → 1624×650、620×466 → 758×570、620×466 → 3409×2563 | 第一方（`img.meituan.net` 去 `@` 处理段） |
| 当当 | https://search.dangdang.com/?key=%E6%9D%AF%E5%AD%90 | **pass**；3/3：300×300 → 800×800、300×300 → 800×800、300×300 → 600×848 | 第一方（`ddimg.cn` 的 `_h_/_b_/_s_/_m_/_p_` → `_o_`） |
| bilibili 游戏 WIKI | https://wiki.biligame.com/ys/%E9%A6%96%E9%A1%B5 | **pass**；3/3：84×84 → 106×106；原图本身仅 106×106，收益有限 | 第一方（`patchwiki.biligame.com` 去 `/thumb/` 与 `/<宽>px` 段） |

## 2026-12-02 追加国内 4 站（第二批）

| 站点 | 页面 | 结果 | 规则 |
|---|---|---|---|
| 苏宁易购 | https://www.suning.com/ | **pass**；3/3：200×200 → 800×800 | 第一方（`imgservice*.suning.cn` 去 `_200w_200h_4e`） |
| 大众点评 | https://www.dianping.com/guangzhou | **pass**；封面 538×717 → 1080×1440 / 1080×1920 / 1080×1920，头像 48×48 → 1120×1120 | 第一方（`p0.meituan.net` 去 `%40...` 处理段） |
| 网易 | https://www.163.com/ | **pass**；260×164 → 1921×1358、160×80 → 280×140、280×140 → 280×140（第三张源图同尺寸） | 第一方（`nimg.ws.126.net` 去 `thumbnail` 参数） |
| 凤凰网 | https://www.ifeng.com/ | **pass**；480×270 → 596×335、175×98 → 1600×900、360×203 → 975×549 | 第一方（`d.ifengimg.com` 去代理前缀） |

## 2026-12-02 追加国内论坛 3 站（第三批）

| 站点 | 页面 | 结果 | 规则 |
|---|---|---|---|
| 吾爱破解 | https://www.52pojie.cn/thread-2117334-1-1.html | **pass**；附件 2/2：760×630 PNG、3000×1607 JPEG；头像分支仅 120×120，已按 500px 门槛撤下 | 第一方（保留 `source` 读 `img[file]`） |
| 数码之家 | https://www.mydigit.cn/thread-633526-1-1.html | **pass（已撤下）**；4/4：48×48 → 200×168、200×206、150×150、200×200；最大仅 200px | 第一方（Discuz 头像 `size=small` → `size=big`） |
| 虎扑社区 | https://bbs.hupu.com/644357341.html | **pass**；3/3：800×4013 → 1080×5417、800×794 → 1088×1080、800×1067 → 1080×1440；头像 150×150 → 1535×1535 | 第一方（`resize,w_800` → `w_2000`，保留 WebP；头像去 `@` 档位） |

## 2026-12-02 追加国内论坛 2 站（第四批，后撤下）

| 站点 | 页面 | 结果 | 规则 |
|---|---|---|---|
| 3DMGAME论坛 | https://bbs.3dmgame.com/thread-6658173-1-1.html | **pass（已撤下）**；头像 3/3：48×48 → 90×119、48×48 → 200×200、48×48 → 128×128；最大仅 200px | 第一方（头像 `_avatar_small` → `_avatar_big`） |
| 专门网论坛 | https://www.ibmnb.com/thread-2013187-1-1.html | **pass（已撤下）**；头像 3/4 有收益：48×48 → 200×201、48×48 → 200×177、48×48 → 200×198；最大仅 201px | 第一方（头像 `_avatar_small` → `_avatar_big`） |

## 2026-12-02 追加国内论坛 3 站（第五批）

| 站点 | 页面 | 结果 | 规则 |
|---|---|---|---|
| 家电论坛 | https://www.jdbbs.com/thread-8685004-1-1.html | **pass**；附件 3/3：1080×1455、1080×511、725×1080；页面用 1×1 `none.gif` 占位 | 第一方（`source` 读 `img[file]`） |
| 耳机大家坛 | https://bbs.erji.net/forum.php?mod=viewthread&tid=2393166 | **pass**；附件 1/1：1265×337 PNG；`file` 为相对路径，按页面 baseURI 解析 | 第一方（`source` 读 `img[file]`） |
| 汽车之家论坛 | https://club.autohome.com.cn/bbs/thread/9a7aa852a3d4486e/116723965-1.html | **pass**；主图 3/3：820×1093 → 3072×4096、820×1093 → 3072×4096、820×1830 → 1276×2848；帖子缩略图 2/2：224×168 → 640×480 | 第一方（去 `820_` 与 `224x0_q95_c42_` 前缀） |

## 2026-12-02 质量回撤（头像 <500px）

小图预览默认按 500×430 出图。以下规则虽然 URL 档位确实变大，但结果长边都不到 500px，放大后仍会明显发虚，因此从公共包撤下：

- `3dmgame.com`：头像 90–200px，删除；
- `ibmnb.com`：头像 177–201px，删除；
- `mydigit.cn`：头像 150–200px，删除；
- `52pojie.cn`：头像 120px，删除 `hd` 分支；附件 `source` 保留。

虎扑头像 1535×1535 达标，保留。回撤后 `rules/pilot` 为 224 个文件 / 229 条规则。


## 2026-12-02 真实页面悬停验收（live-check）

与上面的规则收益测试不同：这一轮用 `tools/live-check` 注入脚本 + 真实鼠标移动，只看「真实页面能不能触发、预览比例对不对、有没有运行时异常」，不评判高清规则。云主机 IP 会遇到登录墙和反爬，`blocked` / `crash` 不代表脚本有问题。

| 站点 | 结果 | 信息栏 / 说明 |
|---|---|---|
| Bing 图片 | pass | 329×185 · tse3-mm.cn.bing.net · 4/6（比例偏差 0.28%） |
| 百度图片 | pass | 1440×2560 · JPEG · pic.rmb.bdstatic.com（已升级原图，比例偏差 0.05%） |
| 知乎 | blocked | HTTP 403，登录/反爬拦截 |
| 豆瓣 | pass | 600×900 · JPG · pic.arkread.com（比例偏差 0.00%） |
| 淘宝 | pass | 412×224 · PNG · img.alicdn.com（比例偏差 0.06%） |
| 1688 | no-trigger | 只渲染 1 张 400×156 横幅，疑似反爬/未登录 |
| GitHub | pass | 450×450 · camo.githubusercontent.com（比例偏差 0.00%） |
| B 站 | pass | 976×549 · AVIF · i0.hdslb.com（比例偏差 0.18%） |
| 京东 | pass | 320×320 · PNG · img13.360buyimg.com（比例偏差 0.00%） |
| 微博 | pass | 480×948 · JPG · wx2.sinaimg.cn（比例偏差 0.05%） |
| 小红书 | no-image | 匿名访问无 ≥200×120 的图片（登录墙） |
| 搜狐 | crash | HTTP 响应失败，云端 IP 被拦 |
| 站酷 | pass | 520×390 · PNG · img.zcool.cn（比例偏差 0.79%） |
| ArtStation | crash | 网络不可达 |
| Behance | crash | 网络不可达 |
| Flickr | crash | 网络不可达 |
| Imgur | crash | 网络连接被关闭 |
| Reddit | crash | 网络不可达 |
| YouTube | crash | 网络不可达 |
| Pinterest | crash | 网络不可达 |

- 9 站触发成功，预览宽高比偏差均 ≤0.8%，其中百度图片把 800×1422 升级到 1440×2560。
- 全部页面均未出现脚本相关 `pageerror`；本轮修掉的 `refreshPackStatusIfOpen` ReferenceError 在复测中不再出现。
- 7 个国际站点在当前云主机网络下不可达（`ERR_TUNNEL_CONNECTION_FAILED`），需要在能直连的网络环境补测。

## 2026-12-02 扩展站点悬停复测（live-check，20 站）

同一套 `tools/live-check` 真实鼠标悬停，覆盖 `sites-extra.json`。云主机访问国际站大量被拦，`crash` / `blocked` / `no-trigger` 只说明本机网络或页面变体，不代表脚本失效。

| 站点 | 结果 | 信息栏 / 说明 |
|---|---|---|
| Unsplash | blocked | 云端 IP 被挡 |
| Pexels | pass | 600×1067 · JPEG · images.pexels.com（源 444×789，3/10） |
| Pixabay | pass | 1280×831 · JPG · cdn.pixabay.com（1/2） |
| Bluesky | crash | ERR_TUNNEL_CONNECTION_FAILED |
| GIPHY | pass | 480×480 · WEBP · media0.giphy.com（3/3） |
| Dribbble | pass | 420×315 · JPG · cdn.dribbble.com（1/47；页面自身 video `play()` 报错） |
| Wikimedia Commons | crash | ERR_TIMED_OUT |
| Wallhaven | crash | ERR_TUNNEL_CONNECTION_FAILED |
| BOOTH | no-trigger | 首屏无合格候选 |
| Pixivision | no-trigger | 首屏无合格候选 |
| Bangumi | crash | ERR_CONNECTION_CLOSED |
| 腾讯视频 | pass | 1280×720 · pgdt.gtimg.cn（5/17） |
| AcFun | pass | 964×494 · JPG · imgs.aixifan.com（4/5） |
| bgm.tv | crash | ERR_CONNECTION_CLOSED |
| chii.in | crash | ERR_TUNNEL_CONNECTION_FAILED |
| pixiv.net | crash | ERR_TUNNEL_CONNECTION_FAILED |
| 51miz | pass | 2880×753 · PNG · static-qn.51miz.com（32/32） |
| Apple | pass | 1470×826 · JPG · apple.com（原图，源 1067×600） |
| 携程 | pass | 1476×196 · JPG · dimg04.c-ctrip.com（5/5；页面自身 `capbarReserve` 未定义） |
| TMDb | pass | 500×282 · JPG · media.themoviedb.org（1/6） |

- 10 站触发成功，比例偏差均 ≤1.9%；7 站网络不可达、1 站登录墙、2 站首屏无候选。
- 脚本侧无 `pageerror`；Dribbble 与携程的报错来自站点自身脚本。
- 同轮用豆瓣首页单独验证 CSS 背景图链路：`--mode bg` 取到 5 个背景候选，触发 `1382×600 · JPG · img9.doubanio.com`。
- 国际站需要在可直连网络（如本地 Mac）补测，云主机结果不写入规则 `verified`。

## 决策

1. 不把剩余待重写站点一次性塞进 `rules/pilot/`，避免重演“批量导入、未逐站实测”。
2. 每个站点先在真实页面取样，规则标 `verified: pass` 后才进入 `--public` 校验。
3. Hover Zoom+ 规则按 MIT 使用，`SOURCES.json` 记录 `sourceRef: hoverzoom`、commit、源文件；不复制函数型逻辑。
4. 优先做 7–12（GitHub、B站、京东、微博、小红书、搜狐），再做图片站 14–20。
5. 20 站里没有 `jd.com` 独立域名文件，旧包用品牌键 `jd`；v2 是否保留品牌键，等京东规则重写时再定。
6. 2026-12-01 已完成 332 个插件的全量自动化核查；后续只对新增/变更的上游插件逐条验证，不为凑数把 `no-match` 或函数型插件改写成不可复现的规则。
