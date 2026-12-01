# Legacy 规则可用性分层

> 这是 **静态/结构自测**，不是线上验证。`structural-pass` 只说明规则能匹配自己生成的样本并把 URL 改掉；不能据此说它在真实站点上一定可用。

## 先说结论

- 仓库里仍是 **325 个 legacy 域 / 676 条 legacy 规则**；真正经过真实页面/CDN 验证的 pilot 站点有 **33 个**，其中 **30 个**与 legacy 同名，其余是新增站点。
- **550 条**规则（260 个域）通过结构自测，是“可以先拿真实页面抽测”的候选，不是“已经可用”。
- **16 条**规则匹配样本但改不出不同 URL，属于死规则或仅作占位；**28 条**规则连样本都构造不出，暂不下结论。
- **79 条**规则存在 `$1` 后紧跟数字的替换风险（例如 `$1700b` 可能被当成 `$17`），其中 **79 条**引用了不存在的分组；这类规则应优先改成 `${1}700b` 再测。

## 已通过真实验证的站点

`1688.com`、`acfun.cn`、`baidu.com`、`bangumi.tv`、`behance.net`、`bgm.tv`、`bilibili.com`、`bing.com`、`booth.pm`、`bsky.app`、`chii.in`、`douban.com`、`dribbble.com`、`flickr.com`、`giphy.com`、`github.com`、`imgur.com`、`pexels.com`、`pinterest.com`、`pixabay.com`、`pixiv.net`、`pixivision.net`、`reddit.com`、`taobao.com`、`unsplash.com`、`v.qq.com`、`wallhaven.cc`、`weibo.com`、`wikimedia.org`、`xiaohongshu.com`、`youtube.com`、`zcool.com.cn`、`zhihu.com`。

GitHub 目前只有头像规则通过，blob/source 两条仍在候选；Wallhaven 的 5 张样本中 4 张原图返回 200，另 1 张为源站 404，规则命中本身正常。其余站点都至少有一条 `hd` 或 `source` 规则完成页面/CDN 验证。

## 分层统计

| 指标 | 数量 |
|---|---:|
| legacy 域 | 325 |
| legacy 规则 | 676 |
| 其中 hd / source / clean | 673 / 3 / 0 |
| 已有 v2 pilot 验证 | 33 站（30 个与 legacy 同名） |
| 结构自测通过 | 550 条 / 260 域 |
| 匹配但无变化（死规则） | 16 条 |
| 样本构造不出（未下结论） | 28 条 |
| 正则/结构非法 | 0 条 |
| 替换表达式风险 | 79 条（分组越界 79 条） |
| 品牌式键（无 TLD） | 25 域 |
| 只有 source / 无 hd | 1 域 |

## 优先真实抽测（按结构通过条数排序，排除已 pilot、品牌键、暂缓与敏感域）

| 域 | 规则数 | 结构通过 | 死规则 | 替换风险 |
|---|---:|---:|---:|---:|
| `alicdn.com` | 6 | 6 | 0 | 0 |
| `etao.com` | 6 | 6 | 0 | 0 |
| `qzone.qq.com` | 4 | 3 | 0 | 1 |
| `perplexity.ai` | 3 | 3 | 0 | 0 |
| `bestbuy.ca` | 4 | 2 | 0 | 2 |
| `bestbuy.com` | 4 | 2 | 0 | 2 |
| `etsy.com` | 3 | 2 | 0 | 1 |
| `sciencedirect.com` | 3 | 2 | 0 | 1 |
| `target.com` | 3 | 2 | 1 | 0 |
| `twitter.com` | 2 | 2 | 0 | 0 |
| `discord.com` | 2 | 1 | 0 | 1 |
| `123rf.com` | 1 | 1 | 0 | 0 |
| `4chan.org` | 1 | 1 | 0 | 0 |
| `51miz.com` | 1 | 1 | 0 | 0 |
| `58pic.com` | 1 | 1 | 0 | 0 |
| `apple.com` | 1 | 1 | 0 | 0 |
| `booking.com` | 1 | 1 | 0 | 0 |
| `civitai.com` | 1 | 1 | 0 | 0 |
| `ctrip.com` | 1 | 1 | 0 | 0 |
| `curseforge.com` | 1 | 1 | 0 | 0 |
| `deviantart.com` | 1 | 1 | 0 | 0 |
| `dianping.com` | 1 | 1 | 0 | 0 |
| `dlsite.com` | 1 | 1 | 0 | 0 |
| `duitang.com` | 1 | 1 | 0 | 0 |
| `epicgames.com` | 1 | 1 | 0 | 0 |
| `fanart.tv` | 1 | 1 | 0 | 0 |

这些只是下一批抽测队列。每个域至少要在真实页面取 3 张图，验证改写后 200、内容类型为图片、尺寸更大；通过后才进 `rules/pilot/`。

## 已真实抽测但未得到收益

以下域名已经用真实页面/CDN 取样，但没有达到“至少 3 张样本、至少 2 张改写后面积变大”的门槛，暂不进入下一批重复抽测。只有站点结构或 CDN 参数变化时才重新考虑。

`699pic.com`、`alibaba-inc.com`、`alibaba.com`、`alimama.com`、`cnu.cc`、`dgtle.com`、`fandango.com`、`fengniao.com`、`fliggy.com`、`goofish.com`、`jandan.net`、`mi.com`、`ozon.ru`、`plurk.com`、`rottentomatoes.com`、`smzdm.com`、`tumblr.com`、`tuniu.com`、`twitch.tv`、`xiaomi.com`、`y.qq.com`、`znzmo.com`、`znztv.com`。

这包含 2026-12-01 20 站批测中的 16 个未通过站，以及此前确认的 Jandan、SMZDM、Twitch、Ozon、Tuniu、Rotten Tomatoes、Fandango 方向。

## 不能直接用的类别

- **`no-op`**：正则能匹配样本，但替换后 URL 不变；先不要投入验证。
- **`replacement-risk`**：`$1` 后紧跟数字，容易错组；先修成 `${1}` 再测。
- **`inconclusive`**：样本生成器造不出匹配串，可能规则本身没问题，但必须用真实页面 URL 才能判断。
- **品牌式键**：如 `jd`、`tmall`、`ebay` 等没有 TLD 的域，必须先确认运行时域名匹配范围。
- **source-only**：依赖页面 DOM 选择器，不能用 CDN 直测替代。

## 复现

```bash
node tools/legacy-triage.mjs
```

完整逐域结果在 `legacy/TRIAGE.json`；其中包含规则级状态，便于下一轮按域抽测。
