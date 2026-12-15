# Legacy 规则可用性分层

> 这是 **静态/结构自测**，不是线上验证。`structural-pass` 只说明规则能匹配自己生成的样本并把 URL 改掉；不能据此说它在真实站点上一定可用。

## 先说结论

- 仓库里仍是 **325 个 legacy 域 / 607 条 legacy 规则**；真正经过真实页面/CDN 验证的 pilot 站点有 **232 个**，其中 **47 个**与 legacy 同名，其余是新增站点。
- **564 条**规则（265 个域）通过结构自测，是“可以先拿真实页面抽测”的候选，不是“已经可用”。
- **14 条**规则匹配样本但改不出不同 URL，属于死规则或仅作占位；**25 条**规则连样本都构造不出，暂不下结论。
- **0 条**规则的替换串会被浏览器原样吐出（`$0`、越界组号、`${1}` 这类花括号写法），必须先修再测；另有 **72 条**写法含糊但结果正确（如 `$1700b` 实际就是「分组1 + 700b」），不阻断抽测。

## 已通过真实验证的站点

`163.com`、`1688.com`、`4sqi.net`、`51miz.com`、`52pojie.cn`、`58pic.com`、`9b16f79ca967fd0708d1-2713572fef44aa49ec323e813b06d2d9.ssl.cf2.rackcdn.com`、`abcnews.com`、`acfun.cn`、`allocine.fr`、`animatetimes.com`、`animeanime.jp`、`aol.com`、`app.igroovemusic.com`、`apple.com`、`assets.byub.org`、`assets.goodhousekeeping.co.uk`、`autohome.com.cn`、`autoimg.cn`、`baidu.com`、`bangumi.tv`、`behance.net`、`bgm.tv`、`bilibili.com`、`biligame.com`、`bing.com`、`blu-ray.com`、`booth.pm`、`bsky.app`、`cdn-redfin.com`、`cdn-yotpo-images-production.yotpo.com`、`cdn.80.lv`、`cdn.asiatatler.com`、`cdn.futura-sciences.com`、`cdn.rebrickable.com`、`cdn.thinglink.me`、`cdn107.com`、`cdnimpuls.com`、`cdnstatic.rg.ru`、`celebshq.com`、`chii.in`、`createphotocalendars.com`、`ctrip.com`、`d1jo5b1m9v3ic.cloudfront.net`、`d38fgd7fmrcuct.cloudfront.net`、`dangdang.com`、`dianping.com`、`dilangwyn.com`、`dlcdnwebimgs.asus.com`、`douban.com`、`douyin.com`、`douyu.com`、`dribbble.com`、`ebay.at`、`ebay.be`、`ebay.ch`、`ebay.co.th`、`ebay.co.uk`、`ebay.com`、`ebay.com.au`、`ebay.com.hk`、`ebay.com.my`、`ebay.com.sg`、`ebay.de`、`ebay.es`、`ebay.fr`、`ebay.ie`、`ebay.in`、`ebay.it`、`ebay.nl`、`ebay.ph`、`ebay.pl`、`erji.net`、`escapistmagazine.com`、`events-gallery.ch`、`expo.advance.net`、`expofashionmagazine.com`、`fdn.gsmarena.com`、`file.veryzhun.com`、`filmstarts.de`、`fimgs.net`、`flickr.com`、`flipkart.com`、`fubiz.net`、`funnyjunk.com`、`g.denik.cz`、`gaia.adage.com`、`galeria.cdn.velvet.hu`、`gazeta.ua`、`giphy.com`、`girlsnews.tv`、`github.com`、`gonet.cz`、`goodreads.com`、`hairstyles.thehairstyler.com`、`harry-potter.net.pl`、`hdnux.com`、`hdqwalls.com`、`hellomagazine.com`、`holod.ru`、`hupu.com`、`i.daily.jp`、`i.fod.fujitv.co.jp`、`i.gzn.jp`、`i.kfs.io`、`i.mdel.net`、`i.pcmag.com`、`icdn.cda.pl`、`ifeng.com`、`ignimgs.com`、`ilmessaggero.it`、`im.tiscali.cz`、`imagebox.cz.osobnosti.cz`、`images.allocine.fr`、`images.kolonmall.com`、`images.ladepeche.fr`、`images.techhive.com`、`images.vrt.be`、`img.animatetimes.com`、`img.cache.vevo.com`、`img.championat.com`、`img.drillspin.com`、`img.gazeta.ru`、`img.karaoketexty.sk`、`img.lemde.fr`、`img.neirong.plus`、`img.onestore.co.kr`、`img.rgstatic.com`、`img.zeit.de`、`imgcp.aacdn.jp`、`imgur.com`、`ipravda.sk`、`jd.com`、`jdbbs.com`、`jiemian.com`、`jpopsuki.eu`、`ldlc.com`、`lff.lv`、`listal.com`、`livesport.ru`、`lostfilm.info`、`lostfilm.run`、`lostfilm.tv`、`lovethispic.com`、`m.blog.hu`、`maoyan.com`、`media.aintitcool.com`、`media.bizj.us`、`media.karousell.com`、`media.senscritique.com`、`meetup.com`、`meituan.com`、`meiye.art`、`mim.p7s1.io`、`modelsocietyimagecloud.blob.core.windows.net`、`myanimelist.net`、`nofrag.com`、`nusabali.com`、`onsugar.com`、`pexels.com`、`photo-forum.net`、`photocloud.sbs.co.kr`、`photoforum.ru`、`photopost.cz`、`pic2.me`、`picturepush.com`、`pinterest.com`、`pixabay.com`、`pixiv.net`、`pixivision.net`、`pokellector.com`、`popsugar-assets.com`、`pricespy-75b8.kxcdn.com`、`pyxis.nymag.com`、`r.mtdata.ru`、`reddit.com`、`rockantenne.hamburg`、`rooftop1976.com`、`s-cdn.sportbox.ru`、`s.libertaddigital.com`、`s3c.es`、`sensacine.com`、`seoul.co.kr`、`snowonly.com`、`soemo.co.uk`、`spin.de`、`spinchat.com`、`sspai.com`、`starwalk.space`、`starzone.ragalahari.com`、`static.nonograms.ru`、`static.noticiasaominuto.com`、`steamstatic.com`、`stocksnap.io`、`suning.com`、`taobao.com`、`tenor.com`、`terrigen-cdn-dev.marvel.com`、`themoviedb.org`、`thepaper.cn`、`theplancollection.com`、`thoimoi.vn`、`tmall.com`、`tmcdn.co.nz`、`ton.eu`、`tonikawa.com`、`tr-osdcp.qunarzz.com`、`trends.com.cn`、`trrsf.com`、`unsplash.com`、`v.qq.com`、`viewbug.com`、`vip-public.people.com.cn`、`vnecdn.net`、`wallhaven.cc`、`wallls.com`、`weibo.com`、`wfmu.org`、`wideapp.co`、`wikimedia.org`、`wn.com`、`www.atpress.ne.jp`、`wykop.pl`、`xiaohongshu.com`、`xportsnews.com`、`y.qq.com`、`yangkeduo.com`、`youla.io`、`youtube.com`、`zcool.com.cn`、`zhihu.com`、`zhipin.com`。

GitHub 目前只有头像规则通过，blob/source 两条仍在候选；Wallhaven 的 5 张样本中 4 张原图返回 200，另 1 张为源站 404，规则命中本身正常。其余站点都至少有一条 `hd` 或 `source` 规则完成页面/CDN 验证。

## 分层统计

| 指标 | 数量 |
|---|---:|
| legacy 域 | 325 |
| legacy 规则 | 607 |
| 其中 hd / source / clean | 603 / 4 / 0 |
| 已有 v2 pilot 验证 | 232 站（47 个与 legacy 同名） |
| 结构自测通过 | 564 条 / 265 域 |
| 匹配但无变化（死规则） | 14 条 |
| 样本构造不出（未下结论） | 25 条 |
| 正则/结构非法 | 0 条 |
| 替换串真问题（会原样吐出） | 0 条 |
| 替换串写法含糊（结果正确） | 72 条 |
| 品牌式键（无 TLD） | 25 域 |
| 只有 source / 无 hd | 3 域 |

## 优先真实抽测（按结构通过条数排序，排除已 pilot、品牌键、暂缓与敏感域）

| 域 | 规则数 | 结构通过 | 死规则 | 替换串真问题 |
|---|---:|---:|---:|---:|
| `alicdn.com` | 6 | 6 | 0 | 0 |
| `perplexity.ai` | 3 | 3 | 0 | 0 |
| `sciencedirect.com` | 3 | 3 | 0 | 0 |
| `wattpad.com` | 3 | 3 | 0 | 0 |
| `discord.com` | 2 | 2 | 0 | 0 |
| `twitter.com` | 2 | 2 | 0 | 0 |
| `51yuansu.com` | 1 | 1 | 0 | 0 |
| `curseforge.com` | 1 | 1 | 0 | 0 |

这些只是下一批抽测队列。每个域至少要在真实页面取 3 张图，验证改写后 200、内容类型为图片、尺寸更大；通过后才进 `rules/pilot/`。

## 已真实抽测但未得到收益

以下域名已经用真实页面/CDN 取样，但没有达到“至少 3 张样本、至少 2 张改写后面积变大”的门槛，暂不进入下一批重复抽测。只有站点结构或 CDN 参数变化时才重新考虑。

`123rf.com`、`58pic.com`、`699pic.com`、`9gag.com`、`alibaba-inc.com`、`alibaba.com`、`aliexpress`、`alimama.com`、`bestbuy.ca`、`bestbuy.com`、`booking.com`、`cnu.cc`、`deviantart.com`、`dgtle.com`、`dianping.com`、`duitang.com`、`epicgames.com`、`etao.com`、`etsy.com`、`fanart.tv`、`fandango.com`、`fengniao.com`、`fliggy.com`、`goofish.com`、`jandan.net`、`mi.com`、`ozon.ru`、`plurk.com`、`qzone.qq.com`、`rottentomatoes.com`、`smzdm.com`、`target.com`、`tumblr.com`、`tuniu.com`、`twitch.tv`、`xiaomi.com`、`y.qq.com`、`znzmo.com`、`znztv.com`。

这包含 2026-12-01 两批 20 站批测中的 33 个未通过站，以及此前确认的 Jandan、SMZDM、Twitch、Ozon、Tuniu、Rotten Tomatoes、Fandango 方向。

## 不能直接用的类别

- **`no-op`**：正则能匹配样本，但替换后 URL 不变；先不要投入验证。
- **`replacement-risk`**：替换串会被浏览器原样吐出（`$0`、越界组号、`${1}` 这类花括号写法）。注意 `$1700b` 不属于这一类——原生 replace 会正确解析成「分组1 + 700b」，改成 `${1}700b` 反而会把地址写坏。
- **`inconclusive`**：样本生成器造不出匹配串，可能规则本身没问题，但必须用真实页面 URL 才能判断。
- **品牌式键**：如 `jd`、`tmall`、`ebay` 等没有 TLD 的域，必须先确认运行时域名匹配范围。
- **source-only**：依赖页面 DOM 选择器，不能用 CDN 直测替代。

## 复现

```bash
node tools/legacy-triage.mjs
node tools/rule-step-ref-check.mjs --selftest   # 替换串口径与浏览器原生 replace 对拍
```

完整逐域结果在 `legacy/TRIAGE.json`；其中包含规则级状态，便于下一轮按域抽测。
