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

## Image Max URL 批量迁移（2026-12-01）

从 Image Max URL `2026.11.0` / `585ccd6` 的 `src/userscript.ts` 提取 3,184 条纯 URL 重写分支；按源注释至少 3 个同域样本筛出 186 条候选，176 条非敏感域逐对下载前后图，35 条通过并写入以下文件。2026-12-02 恢复 9 个被宽泛敏感词误伤的域，其中 6 个通过；同时扩站 13 个域。MaxURL 累计 54 个域。另有 2 条 fail、131 条 insufficient、3 条质量拒绝，`homepornbay.com` 仍排除。

| 文件 | 规则 | 实测 |
|---|---|---|
| `9b16f79ca967fd0708d1-2713572fef44aa49ec323e813b06d2d9.ssl.cf2.rackcdn.com.json` | `hd` 1 条 | 1140×798 → 1200×800；600×450 → 1200×900；300×300 → 1200×800 |
| `animatetimes.com.json` | `hd` 1 条 | 200×300 → 413×620；200×300 → 413×620；302×453 → 413×620 |
| `app.igroovemusic.com.json` | `hd` 1 条 | 500×500 → 3000×3000；500×500 → 3000×3000；350×350 → 1980×1980 |
| `autoimg.cn.json` | `hd` 1 条 | 640×480 → 1920×1440；184×104 → 1280×720；240×180 → 640×480 |
| `cdn-redfin.com.json` | `hd` 1 条 | 623×414 → 1280×853；623×414 → 1024×768；623×414 → 640×427 |
| `cdn.futura-sciences.com.json` | `hd` 1 条 | 1770×1106 → 1770×1092；300×300 → 630×300；640×400 → 1920×1200 |
| `cdnimpuls.com.json` | `hd` 1 条 | 400×229 → 640×360；640×358 → 675×378；200×331 → 634×1048 |
| `d1jo5b1m9v3ic.cloudfront.net.json` | `hd` 1 条 | 400×533 → 900×1200；388×388 → 388×388；400×400 → 829×829 |
| `file.veryzhun.com.json` | `hd` 1 条 | 600×337 → 5247×2951；400×258 → 4106×2655；400×266 → 5354×3569 |
| `hdnux.com.json` | `hd` 1 条 | 859×1024 → 1600×1907；441×294 → 2048×1365；225×150 → 2048×1364 |
| `hellomagazine.com.json` | `hd` 1 条 | 683×1024 → 2400×3600；960×960 → 3300×2171；1920×1440 → 3330×4996 |
| `holod.ru.json` | `hd` 1 条 | 283×400 → 1209×1700；350×248 → 1220×869；500×500 → 1200×1200 |
| `i.pcmag.com.json` | `hd` 1 条 | 4032×2268 → 4032×2268；759×427 → 1280×720；900×506 → 1280×720 |
| `ignimgs.com.json` | `hd` 1 条 | 180×180 → 1024×1024；358×603 → 760×1280；946×532 → 1280×720 |
| `imagebox.cz.osobnosti.cz.json` | `hd` 1 条 | 150×200 → 2312×3080；81×100 → 490×600；1440×900 → 1600×1198 |
| `images.ladepeche.fr.json` | `hd` 1 条 | 885×500 → 3217×2145；780×520 → 3217×2145；300×225 → 1200×784 |
| `images.vrt.be.json` | `hd` 1 条 | 960×540 → 1024×575；480×320 → 1920×1278；800×450 → 2800×632 |
| `img.lemde.fr.json` | `hd` 1 条 | 688×476 → 2000×1384；1440×960 → 2000×2816；930×1248 → 2000×2679 |
| `ipravda.sk.json` | `hd` 1 条 | 132×132 → 3008×1960；833×1250 → 833×1250；1200×1762 → 3360×4936 |
| `media.aintitcool.com.json` | `hd` 1 条 | 680×438 → 1200×773；460×345 → 621×466；1000×563 → 1000×563 |
| `media.karousell.com.json` | `hd` 1 条 | 226×320 → 226×320；439×320 → 621×452；320×320 → 1080×1080 |
| `modelsocietyimagecloud.blob.core.windows.net.json` | `hd` 1 条 | 144×180 → 620×775；330×412 → 620×775；144×180 → 620×775 |
| `pyxis.nymag.com.json` | `hd` 1 条 | 100×100 → 3200×2128；700×467 → 1200×800；849×566 → 2113×1572 |
| `rooftop1976.com.json` | `hd` 1 条 | 450×600 → 1848×2464；470×627 → 2831×3775；450×600 → 1848×2464 |
| `s.libertaddigital.com.json` | `hd` 1 条 | 480×720 → 900×1350；244×386 → 800×1266；375×225 → 800×264 |
| `seoul.co.kr.json` | `hd` 1 条 | 580×303 → 1200×628；620×777 → 620×777；299×388 → 2500×3235 |
| `snowonly.com.json` | `hd` 1 条 | 217×217 → 1000×652；154×102 → 1000×652；889×652 → 1000×652 |
| `starzone.ragalahari.com.json` | `hd` 1 条 | 200×299 → 1919×2872；200×300 → 1920×2880；300×200 → 1919×1280 |
| `theplancollection.com.json` | `hd` 1 条 | 891×593 → 1500×1000；891×593 → 1500×1000；267×241 → 970×647 |
| `tmcdn.co.nz.json` | `hd` 1 条 | 352×264 → 1600×1066；175×117 → 1600×1066；64×43 → 1600×1066 |
| `tonikawa.com.json` | `hd` 1 条 | 960×540 → 1920×1080；959×540 → 1920×1080；959×540 → 1920×1080 |
| `trends.com.cn.json` | `hd` 1 条 | 480×721 → 1160×1742；320×320 → 462×347；429×666 → 429×666 |
| `wfmu.org.json` | `hd` 1 条 | 40×30 → 720×540；710×355 → 710×355；150×150 → 500×500 |
| `wideapp.co.json` | `hd` 1 条 | 640×480 → 2048×1536；320×480 → 1066×1600；272×480 → 480×848 |
| `wn.com.json` | `hd` 1 条 | 150×113 → 2576×1932；82×120 → 1152×1681；458×374 → 2731×2230 |

### 2026-12-02 恢复与扩站（19 个域）

| 文件 | 规则 | 实测 |
|---|---|---|
| `assets.goodhousekeeping.co.uk.json` | `hd` 1 条 | 3/3；380×380 → 496×496；190×190 → 590×590；190×190 → 496×496 |
| `fdn.gsmarena.com.json` | `hd` 1 条 | 3/3；1200×800 → 4200×2800；728×314 → 4200×1812；97×216 → 720×1600 |
| `g.denik.cz.json` | `hd` 1 条 | 3/3；140×210 → 600×900；1260×709 → 1600×1067；75×75 → 1300×900 |
| `images.kolonmall.com.json` | `hd` 1 条 | 3/2；610×915 → 1500×2250；1500×2250 → 1500×2250；610×915 → 1500×2250 |
| `popsugar-assets.com.json` | `hd` 1 条 | 3/3；550×364 → 2133×1411；1024×677 → 2133×1411；320×212 → 2133×1411 |
| `onsugar.com.json` | `hd` 1 条 | 3/3；550×364 → 2133×1411；1024×677 → 2133×1411；320×212 → 2133×1411 |
| `abcnews.com.json` | `hd` 1 条 | 2/2；240×135 → 2592×1756；1127×1600 → 1825×2592 |
| `assets.byub.org.json` | `hd` 1 条 | 2/2；1080×607 → 3840×2160；400×225 → 1024×576 |
| `cdn.80.lv.json` | `hd` 1 条 | 2/2；920×517 → 996×560；400×360 → 2048×1152 |
| `cdn.asiatatler.com.json` | `hd` 1 条 | 2/2；1584×780 → 1920×1200；1333×2000 → 3599×5399 |
| `d38fgd7fmrcuct.cloudfront.net.json` | `hd` 1 条 | 2/2；200×200 → 1276×1276；200×200 → 1276×1276 |
| `img.animatetimes.com.json` | `hd` 1 条 | 3/3；200×300 → 413×620；302×453 → 413×620；200×300 → 413×620 |
| `img.cache.vevo.com.json` | `hd` 1 条 | 3/3；281×159 → 688×386；220×220 → 797×597；200×200 → 800×450 |
| `static.noticiasaominuto.com.json` | `hd` 1 条 | 3/3；829×1080 → 2560×1440；1920×1080 → 2560×1440；720×1080 → 2560×1440 |
| `steamstatic.com.json` | `hd` 1 条 | 2/2；600×337 → 1920×1080；600×337 → 1920×1080 |
| `terrigen-cdn-dev.marvel.com.json` | `hd` 1 条 | 2/2；1800×2700 → 3600×5400；2784×1856 → 5568×3712 |
| `static.nonograms.ru.json` | `hd` 1 条 | 2/2；84×116 → 529×749；94×110 → 595×711 |
| `rockantenne.hamburg.json` | `hd` 1 条 | 2/2；300×300 → 600×600；200×200 → 600×600 |
| `starwalk.space.json` | `hd` 1 条 | 2/2；1140×641 → 1920×1080；200×112 → 2912×1632 |

来源、许可证和全部提取目录见 `rules/maxurl/`。

主清单与扩展站点的逐站状态见 `TEST-MATRIX.md`；当前 `rules/pilot` 为 119 个文件 / 124 条规则（含 3 条 `source`）。

候选规则放在 `rules/candidates/`，`verified` 不是 `pass` 的不会进入公共包；GitHub 两条已收口为 `fail`，当前没有待验证的第三方开源候选。

## 校验

```bash
node tools/rule-v2-check.mjs
node tools/rule-v2-check.mjs --public
```

`--public` 会额外要求 `verified: pass`，并拒绝 `origin: legacy` 或 `allowedInPublicPack: false` 的来源。

## 后续

样板通过后，再按 20 站主清单和扩展站点逐站迁移；迁移完成的规则才进入 `rules/<domain>.json` 并更新 `rules/index.json` 与签名。不要直接把这几个样板文件当成线上规则提交。
