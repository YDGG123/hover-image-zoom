# Rule Schema v2 样板

本目录不是当前线上规则包的一部分，不会被 `rules/index.json` 引用。

用途：在迁移 325 条 legacy 规则前，先用已验证的第一方站点验证：

- `schemaVersion: 2`
- `provenance` 来源字段
- `rules/SOURCES.json` 许可证清单
- `tools/rule-v2-check.mjs` 校验器

当前样板：

| 文件 | 覆盖内容 | 说明 |
|---|---|---|
| `bing.com.json` | `source` 两条 | 必应图片 `m` JSON 与 `href` 的 `mediaurl` 兜底 |
| `baidu.com.json` | `source` 一条 | 只迁移已手写的 `data-objurl` 规则；旧 `hd` 规则不放进样板 |
| `zhihu.com.json` | `hd` 两条 | 知乎 `zhimg.com` 尺寸目录与尺寸后缀 |
| `bilibili.com.json` | `hd` 一条 | 去掉 `hdslb.com` 的 `@尺寸` 段；真实首页 13 张图命中，抽检 672×378 → 2558×1439 |
| `zcool.com.cn.json` | `hd` 一条 | 去掉 `img.zcool.cn` 的 `x-oss-process`；抽检 520×390 → 1200×900 / 1322×991 |
| `weibo.com.json` | `hd` 一条 | `sinaimg.cn` 的 thumb/orj/mw/crop/square → `original`；480×928 → 720×1392、360×839 → 750×1748、头像 180×180 → 1080×1080 |
| `xiaohongshu.com.json` | `hd` 两条 | `sns-webpic-qc` → `sns-img-qc` 原图，头像去 `imageView2`；640×853 → 1080×1440、640×1138 → 1080×1920、头像 60×60 → 545×545 |
| `youtube.com.json` | `hd` 一条 | `hqdefault/mqdefault/sddefault/default` → `maxresdefault`；480×360 → 1280×720 |
| `imgur.com.json` | `hd` 一条 | 去掉 `i.imgur.com` 的 `_d` 缩略标记与 query；435×534 → 1062×1306、435×580 → 1536×2048 |
| `behance.net.json` | `hd` 两条 | `projects/max_808` 等 → `source`，`adobe.io` 的 `size/N` → `size/0`；1400×934 → 2048×1367、200×112 → 3840×2160 |
| `github.com.json` | `hd` 一条 | `avatars.githubusercontent.com` 去 query；60×60 → 460×460。blob/source 两条已测：source 无放大收益、blob 503 阻断 |
| `pinterest.com.json` | `hd` 一条 | `736x/550x` 等尺寸段 → `1200x`，避开原图扩展名 403；736×736 → 1100×1100，550×550 保持 550×550 |
| `douban.com.json` | `hd` 两条 | 只迁移实测的 `/view` / `/pview` 尺寸段 |
| `taobao.com.json` | `hd` 一条 | 阿里系 CDN 缩略图后缀 |
| `1688.com.json` | `hd` 一条 | 与淘宝同源的阿里系 CDN 后缀 |
| `unsplash.com.json` | `hd` 一条 | `images.unsplash.com` 去 query；2000×3000 → 4672×7008 |
| `pexels.com.json` | `hd` 一条 | 去 `-small/-medium` 与 query；501×750 → 3874×5803 |
| `pixabay.com.json` | `hd` 一条 | 640/960_720 等后缀 → 1280；427×640 → 853×1280 |
| `bsky.app.json` | `hd` 一条 | `feed_thumbnail/avatar/banner` → `feed_fullsize`；1000×1000 → 2400×2400 |
| `giphy.com.json` | `hd` 一条 | 100/200/200w 预览 → `giphy`；100×100 → 480×480 |
| `dribbble.com.json` | `hd` 一条 | 去 `_teaser/_1x.._4x` 与 query；1200×900 → 1600×1200 |
| `flickr.com.json` | `hd` 一条 | 缩略图 `_s/_q/_t/_m/_n/_w/_c/_z` → `_b`；75×75 → 576×1024 |
| `reddit.com.json` | `hd` 一条 | `preview.redd.it` → `i.redd.it` 并去 query；preview 640/960/1080 → i 950/1064/1408/4096 |
| `wikimedia.org.json` | `hd` 一条 | `thumb.wikimedia.org` / `upload.../thumb/` 去 `/thumb/` 与 `960px-`；960×640 → 3000×2000 |
| `wallhaven.cc.json` | `hd` 一条 | `th.wallhaven.cc/(small|lg)/xx/id.jpg` → `w.wallhaven.cc/full/xx/wallhaven-id.jpg`；300×200 → 3840×1634、3840×2160、4928×3280；5 张样本 4 张原图 200，另 1 张源站 404 |
| `booth.pm.json` | `hd` 一条 | `booth.pximg.net/c/<参数>/` → 原图路径；300×300 → 736×1024、1024×1024、736×1024 |
| `pixivision.net.json` | `hd` 一条 | `i.pximg.net/c/<裁切参数>/img-original` → 原图；1200×630 → 2881×4074、2809×3745、1500×2122 |
| `bangumi.tv.json` | `hd` 一条 | `lain.bgm.tv/r/100x100/` → 原图；100×100 → 1400×1390、1200×1200、699×1000 |
| `v.qq.com.json` | `hd` 一条 | `tv.puui.qpic.cn` 小封面 `_pic_<≤3位宽>x<≤3位高>/0?imageMogr2...` → `/0` 原图；175×245 → 770×1080、770×1080、906×1271；1920×800 大图不匹配 |
| `acfun.cn.json` | `hd` 一条 | `imgs.aixifan.com` 的 `?imageView2/...` 缩略参数 → 去 query 的原图；100×100 → 500×500、1024×1024、446×445 |
| `bgm.tv.json` | `hd` 一条 | `lain.bgm.tv/r/<宽>/pic/cover/` → 原图；400×570 → 1366×1948、480×678、1086×1536、2908×4096 |
| `chii.in.json` | `hd` 一条 | 与 bgm.tv 同 CDN；400×570 → 1366×1948、480×678、1086×1536、2908×4096 |
| `pixiv.net.json` | `hd` 一条 | 仅用户头像 `_50` → 原图；50×50 → 400×400、640×640、610×609；作品页仍 403，未验证 |
| `51miz.com.json` | `hd` 一条 | `imgs-qn.51miz.com` 的 `?imageMogr2/.../crop/...` → 去 query 原图；280×140 → 6000×3000、7087×3543、1153×575 |
| `apple.com.json` | `hd` 一条 | `is1-ssl.mzstatic.com` 的 `1250x668sr` 首页横幅 → `3000x1600sr`；3 张 1250×668 → 3000×1600 |
| `ctrip.com.json` | `hd` 一条 | `dimg04.c-ctrip.com` 的 `_C_160_160` 后缀 → 原图；160×160 → 4000×2667、1920×1280、2500×1667 |
| `themoviedb.org.json` | `hd` 一条 | `media.themoviedb.org/t/p/<尺寸段>/` → `/p/original/`；3 张 128×128 → 358×626、1192×837、2560×1440 |

## Hover Zoom+ 全量批量迁移（2026-12-01）

从 Hover Zoom+ 332 个插件中静态筛出 130 个可做纯 URL 重写的站点插件，逐站首页取样；通过 28 个，写入以下文件：

| 文件 | 规则 | 实测 |
|---|---|---|
| `allocine.fr.json` | `hd` 1 条 | 350×135 → 1024×400；350×135 → 1024×400；350×135 → 1024×400 |
| `aol.com.json` | `hd` 1 条 | 500×250 → 1000×750；500×250 → 1000×750；500×250 → 1000×750 |
| `blu-ray.com.json` | `hd` 1 条 | 70×90 → 1168×1497；70×89 → 1180×1500；70×86 → 1620×2000 |
| `ebay.com.json` | `hd` 1 条 | 960×686 → 1600×1143；960×686 → 1600×1143；500×500 → 580×580 |
| `escapistmagazine.com.json` | `hd` 1 条 | 1024×603 → 1500×883；1024×603 → 1500×883；400×267 → 1536×1024 |
| `events-gallery.ch.json` | `hd` 1 条 | 320×213 → 600×399；320×213 → 600×399；320×213 → 600×399 |
| `flipkart.com.json` | `hd` 1 条 | 280×320 → 437×500；280×320 → 437×500；280×318 → 440×500 |
| `fubiz.net.json` | `hd` 1 条 | 440×285 → 1920×1280；440×285 → 1536×1024；440×285 → 880×875 |
| `funnyjunk.com.json` | `hd` 1 条 | 160×160 → 1638×2048；160×160 → 1440×1232；160×160 → 1744×1284 |
| `goodreads.com.json` | `hd` 1 条 | 98×148 → 315×475；98×148 → 264×400；98×148 → 265×400 |
| `ldlc.com.json` | `hd` 1 条 | 150×150 → 1136×1136；150×150 → 1000×1000；150×150 → 2000×2000 |
| `listal.com.json` | `hd` 1 条 | 40×40 → 200×200；80×80 → 1118×1491；80×80 → 400×400 |
| `lostfilm.info.json` | `hd` 1 条 | 40×60 → 600×889；40×62 → 590×900；40×58 → 600×857 |
| `lostfilm.tv.json` | `hd` 1 条 | 40×40 → 715×330；40×40 → 715×330；40×40 → 715×330 |
| `meetup.com.json` | `hd` 1 条 | 80×80 → 1041×1041；80×80 → 1041×1041；80×80 → 1536×1536 |
| `myanimelist.net.json` | `hd` 1 条 | 100×72 → 900×648；105×157 → 1733×2600；225×318 → 318×450 |
| `nofrag.com.json` | `hd` 1 条 | 1920×1080 → 3840×2160；696×392 → 1920×1080；696×365 → 764×401 |
| `photo-forum.net.json` | `hd` 1 条 | 594×400 → 1857×1251；706×400 → 1920×1088；599×400 → 1300×868 |
| `photoforum.ru.json` | `hd` 1 条 | 160×240 → 625×937；240×160 → 1500×1000；240×160 → 1500×1000 |
| `photopost.cz.json` | `hd` 1 条 | 150×150 → 642×1000；150×150 → 1500×994；150×150 → 4096×3072 |
| `pic2.me.json` | `hd` 1 条 | 280×175 → 1920×1200；280×175 → 2560×1440；280×175 → 2560×1600 |
| `picturepush.com.json` | `hd` 1 条 | 640×495 → 1024×791；100×100 → 768×1024；100×100 → 750×750 |
| `pokellector.com.json` | `hd` 1 条 | 280×391 → 570×795；280×391 → 570×795；280×391 → 570×795 |
| `spinchat.com.json` | `hd` 1 条 | 90×90 → 373×280；90×90 → 360×640；90×90 → 481×640 |
| `stocksnap.io.json` | `hd` 1 条 | 373×280 → 960×720；210×280 → 960×1280；201×280 → 960×1337 |
| `tenor.com.json` | `hd` 1 条 | 165×165 → 374×374；220×165 → 400×300；220×331 → 332×498 |
| `viewbug.com.json` | `hd` 1 条 | 680×1384 → 785×1600；680×453 → 1600×1066；680×906 → 1200×1600 |
| `wykop.pl.json` | `hd` 1 条 | 400×300 → 480×360；1200×675 → 1200×675；400×210 → 2400×1260 |

逐插件状态、未通过原因和 130 站结果见 `rules/hoverzoom/README.md`、`rules/hoverzoom/catalog.json`、`rules/hoverzoom/RESULTS.md`。`airbnb.com`、`rottentomatoes.com`、`cgcookie.com`、`myspace.com` 达到门槛但样本中出现原图更小，已主动拒绝，不进入 pilot。

GitHub 的旧 `rules/github.com.json` 仍是 PhotoShow 4.92.2 派生，不能改前缀当自有规则；Hover Zoom+ 的头像规则已单独进入 pilot，blob/source 两条已收口为不通过，不再作为待验证候选。

Flickr 与 Reddit 都解决了此前的 TLS/Cloudflare 阻断：Flickr 用 Jina Reader 取页面文本、CDN 直测尺寸；Reddit 用 PullPush 归档的 Reddit submission JSON 里的 `preview.resolutions` 取样，再对比 `i.redd.it`。两条规则都在 `provenance.note` 里写明验证路径，不冒称页面 DOM 直读。

主清单与扩展站点的逐站状态见 `TEST-MATRIX.md`；当前 `rules/pilot` 为 65 个文件 / 70 条规则（含 3 条 `source`）。

候选规则放在 `rules/candidates/`，`verified` 不是 `pass` 的不会进入公共包；GitHub 两条已收口为 `fail`，当前没有待验证的第三方开源候选。

## 校验

```bash
node tools/rule-v2-check.mjs
node tools/rule-v2-check.mjs --public
```

`--public` 会额外要求 `verified: pass`，并拒绝 `origin: legacy` 或 `allowedInPublicPack: false` 的来源。

## 后续

样板通过后，再按 20 站主清单和扩展站点逐站迁移；迁移完成的规则才进入 `rules/<domain>.json` 并更新 `rules/index.json` 与签名。不要直接把这几个样板文件当成线上规则提交。
