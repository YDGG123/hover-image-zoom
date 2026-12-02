# PhotoShow 国内站点对照

更新时间：2026-12-02

PhotoShow 4.92.2 的 `legacy/photoshow-4.92.2/MANIFEST.json` 记录 325 个域。把它只当作**站点发现清单**，与当前 `rules/pilot/` 对照后，筛出 37 个国内相关、尚未入库的域。规则不来自 PhotoShow 的 `srcRegExp`、`processor` 或选择器；每个入库规则都从目标站当前公开页面重新取样；URL 规则用前后尺寸复核，千图这类付费图只读站点自己提供的 DOM 字段，不猜 URL。

## 本次入库（5 个，均为第一方）

| 域 | 规则 | 实测 |
|---|---|---|
| `maoyan.com` | `?imageView2/1/w/<...>/h/<...>` → `?imageView2/0` | 3/3：120×80 → 1806×2632；140×194 → 2700×4000；320×440 → 1280×1779 |
| `meiye.art` | 去掉 `?imageView2/2/w/400/format/webp/q/80` | 3/3：400×531 → 928×1232；400×714 → 816×1456；400×500 → 960×1200 |
| `zhipin.com` | 去掉 `?x-oss-process=image/resize,w_60,limit_0` | 2/2：60×60 → 180×180；60×60 → 1024×1024 |
| `douyu.com` | 头像 `_small` → `_big` | 2/2：48×48 → 200×200 |
| `58pic.com` | 只读站点自己的 `#tool_no_water_pic_url`，不拼 URL | 登录/付费后该字段有值才作为高清候选；未登录为空，不产生候选 |

入库后 `rules/pilot` 为 **212 个文件 / 217 条规则**。同日后续又从公开页面补了美团、当当、bilibili 游戏 WIKI 3 站，苏宁、大众点评、网易、凤凰网 4 站，以及吾爱破解、数码之家、虎扑、3DMGAME论坛、专门网论坛、家电论坛、耳机大家坛、汽车之家论坛 8 个论坛，当前全库为 **227 个文件 / 233 条规则**。

## 已验证但暂不纳入

这些站点技术上能做出“变大”的 URL，但属于付费图库/带水印预览，先不做，避免把“看图放大”做成绕过付费或水印的入口。千图不靠猜 URL，而是只读站点自己提供的授权字段；699pic 还未找到同样可靠的字段。

| 域 | 实测 | 暂不纳入原因 |
|---|---|---|
| `699pic.com` | 去掉 `x-oss-process=image/resize`，3/3：210×118 → 4096×2732 等 | 摄图网付费素材/CDN 原图；同上 |
| `tuchong.com` | 首页仅静态运营图，作品流由 JS 加载，未取到稳定样本 | 图虫为付费图库，暂缓 |
| `hellorf.com` | 去 `x-oss-process=image/resize,h_400` 后仍为 588×294 | 无尺寸收益 |

## 其余国内候选（未入库）

| 域 | 现状 |
|---|---|
| `115.com` | 公开页没有可复现的内容图样本 |
| `alibaba.com`、`alibaba-inc.com`、`alicdn.com`、`alimama.com`、`aliwx.com.cn` | 首页/公开页没有稳定的缩略图参数样本；`alicdn` 为 CDN，单独立域会与现有阿里系规则重复 |
| `dangdang.com` | 商品图 `img3m9...-1_b_...jpg` 为 200×200；改 `img3`、去 `_b_` 等变体 404 |
| `dianping.com` | 首页依赖 JS/接口，HTML 中没有稳定内容图 |
| `douyin.com` | 内容流依赖 JS/接口，当前抓不到可复现的图片 URL |
| `duitang.com` | `a-ho-img.dtstatic.com` 直连与带 Referer 均 403 |
| `etao.com` | 已停止/重定向，无可用页面 |
| `fliggy.com` | 首页公开 HTML 没有内容图 |
| `gewara.com` | `p0.pipi.cn` 缩略参数去掉后不可访问或仍为小图 |
| `huitu.com` | 封面 `*_cover.jpg` 390×265；`idxbigrec` 等变体 404 |
| `iqiyi.com` | 首页/内容页依赖 JS，无可复现样本 |
| `jandan.net` | 去查询参数后尺寸不变，无收益 |
| `kuaishou.com` | 首页依赖 JS/接口 |
| `liangxinyao.com` | 图片走阿里 CDN，未见稳定尺寸参数 |
| `meituan.com` | 首页图片没有稳定缩略参数 |
| `mi.com`、`xiaomi.com`、`xiaomiyoupin.com` | 首页以静态/响应式图为主，未找到稳定放大路径 |
| `moegirl.org.cn` | Cloudflare 403 |
| `mp.weixin.qq.com` | 文章图 `wx_fmt` 只控制格式，未见稳定尺寸参数 |
| `nipic.com` | `_4.jpg` 276×276；改 `_1/_2/_3` 或无后缀均 404 |
| `poco.cn` | 连接失败 |
| `sinaimg.cn` | 微博 CDN，已由 `weibo.com` 规则覆盖；不再单独立域 |
| `suning.com` | 首页图片没有稳定缩略参数 |
| `trip.com` | 公开图 `ak-d.tripcdn.com` 无缩略参数 |
| `tuniu.com` | 202/空页，无法取样 |
| `weibo.cn` | 与 `weibo.com` 同一图片栈，暂不重复立规则 |
| `zhisheji.com` | 公开页图片已是原图，无放大收益 |

## 合法性边界

“不复制 PhotoShow 的规则实现、只根据公开页面重新反推”能明显降低**许可证/版权**层面的风险，但不等于保证完全合法。仍要逐站看服务条款、robots/反爬限制、图片版权和是否绕过付费或水印；付费图库类先排除，就是为了不把技术能力当成授权。运行时还加了安全闸：官方规则（内置 / 云端包）若凭空引入 `nowater` / `no_water` / `watermark-free` 标记会被拒绝；用户本地规则不做内容级拦截，只做格式与正则安全校验。
