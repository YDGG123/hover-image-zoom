# HoverVista 规则包

> 供 `HoverVista-5.9+` 使用：把「站点专属的图片地址变换规则」做成可更新数据。

**站点数：239　规则条数：248（`hd` 241 + `source` 7）　`clean` 规则：0（原因见下）**

> ⚠️ 2026-12-08：`rules/pilot` 先新增少数派、界面新闻、澎湃新闻三站，再用真浏览器取样补京东、天猫、拼多多三站（合计 8 条 `hd`），随后在登录态下补抖音 1 站（`hd` 2 条），样板升到 231 域 / 239 条；随后复查既有规则并补 QQ音乐 1 站（含豆瓣 / 站酷 / 汽车之家 三处修正），现为 232 域 / 241 条，`index.json` 已重签为 v2026120801（232 域 / 241 条）。
>
> ⚠️ 2026-12-15：对 222 个待迁移站点做真实浏览器批量实测，只有 7 个站能稳定取到更大图，按实测地址形态独立重写后新增 myfonts、fox、video.qq、dzen、entamenext、nohat、CNN 国际版，现为 **239 域 / 248 条**，`index.json` 重签为 v2026121501。
> ⚠️ 2026-12-02：公共包已切换为 224 个已验证 v2 域（`rules/pilot` 的同内容副本）；旧 325 个 PhotoShow 4.92.2 派生文件冻结在 `rules/` 仅作本地回归语料，**不再进入 `index.json` 公共签名包**。来源与许可证见下方「来源与许可」。

> 上表数字与 `index.json` 的 `stats` 同源，可用 `探针/hv-rulepack-guard.sh` 一键复算校验（签名/哈希/stats 三者一致才算绿）。
> ⚠️ 本文件里的手写清单**容易过期**，一切以 `index.json` 为准（原先此处手写了 24 站的表，早已与 327 域的现实脱节，故删除）。
> 2026-09-24 变更：**Turner 三站退役**（`tbs.com` / `tntdrama.com` / `trutv.com`，三域 301 到 Squarespace，旧规则无标的）⇒ 327→324 域；
> `cameo.com` 新增 `ps-cameo.com-3`（现形态 `cdn2.cameo.com/resizer/…`）⇒ +1 条；批量修掉 52 条「替换值吃掉扩展名分隔点」的规则 ⇒ 条数不变。
> 2026-12-01 变更：新增 `bing.com` 的 `source`（1 条），`baidu.com` 增加 `source`（1 条）；324→325 域，`hd`/`clean` 条数不变。
> 2026-12-01 修复：`bing.com` 再补 1 条 `href` 的 `mediaurl` 兜底，覆盖 `www.bing.com` 无 `m` 属性的图片页；`source` 共 3 条。

## 上线方式

把本目录整体推到仓库 `YDGG123/hover-image-zoom` 的 **`main` 分支 `rules/` 目录**即可：

```
https://raw.githubusercontent.com/YDGG123/hover-image-zoom/main/rules/index.json
https://raw.githubusercontent.com/YDGG123/hover-image-zoom/main/rules/<domain>.json
```

脚本里已写死这个地址，无需改动。

## 结构与字段

`index.json`：`{ pack, version, updatedAt, domains: [域名…] }`

`<domain>.json`：
```json
{
 "domain": "bilibili.com",
 "label": "哔哩哔哩",
 "note": "来源说明",
 "hd":   [ { "id": "r1", "name": "原图还原", "loop": false,
             "steps": [ ["正则pattern", "flags", "替换串"] ] } ],
 "clean": [],
 "source": [
   { "id": "cover", "selector": "a.card", "scope": "closest",
     "attr": "data-original", "extract": { "type": "raw" } }
 ]
}
```

- `hd`：**顺序全跑**，把缩略图地址升级成原图（对应脚本 `upgradeImgUrl`）。
- `clean`：**命中即停**，清理背景图地址（对应 `cleanBgUrl`）。
- `source`（可选，5.9.4+）：从页面 DOM 读原图候选，结果只进高清候选池；加载失败保持缩略图，不替换首屏 `fallbackSrc`。
  - `scope: "self"` 只看当前 `<img>`；`scope: "closest"` 找最近祖先；`scope: "document"` 从整页取站点自己暴露的字段，必须配 `target` 限定只作用于哪张图。
  - `extract` 支持 `raw`、`json`（点路径，如 `murl`）、`urlParam`（查询参数，可配 `decode: 0..2`）。
  - 单域最多 5 条；`selector` ≤200、`attr` ≤64、`path` ≤100，只接受 `http/https` 结果。
  - 5.9.4 的必应/百度 `source` 已写入签名规则包；脚本内置声明仍作为取不到规则包时的兜底。
  - **付费/登录后才可见的原图，必须由站点自己写进 DOM**（如千图 `#tool_no_water_pic_url`）；官方规则不允许把缩略图改写成 `nowater` / `no_water` / `watermark-free`。运行时会对官方规则（内置 / 云端包）中「凭空引入」这些标记的 URL 改写直接拒绝；用户自己添加或从本地规则包导入的规则不做内容级拦截，只做格式与正则安全校验。
- `steps` 用 `[pattern, flags, replace]` 三元组，由 `new RegExp(pattern, flags)` 编译。
- `match`（可选）：`new RegExp(match, 'i')`，用于限定规则的适用域名。
  ⚠️ **不写 `match` 的规则对任何 URL 都执行**（管线是 `if (r.match && !r.match.test(u)) continue;`），
  其作用域**完全**靠「按当前页面域名取对应规则文件」。所以只有两种写法是安全的：
  ① `pattern` 自己就钉了主机；② 显式写 `match`。**新增「匹配面很宽」的规则时必须同时加 `match`**，
  否则在该站页面上悬停**第三方主机的图**也会被这条规则改写。
  守卫：`探针/hv-rulepack-generic.mjs`（外来主机暴露面必须为 0）＋ `探针/hv-rulepack-match-guard.mjs`（补的 `match` 不许掐死本站形态）。
  **现存 660 条无 `match` 规则已于 2026-09-24 全部结案**（见下）——不必再逐条补 `match`。
- JSON 必须是**标准 JSON**（键名要加引号）。

### 660 条无 `match` 规则：已全部结案，不需要补（2026-09-24）

**结论：不批量补 `match`。** 660 条全部落进「结构上不可能图裂」或「最坏白跑一次探测」两类，一条不剩。
唯一会**图裂**的类别是「`replace` 把主机改掉」（产出指向别家主机），实测 **0 条**。

第四闸 `探针/hv-rulepack-generic.mjs` 的分桶（自证：六桶求和 == 考察对象 660）：

| 桶 | 条数 | 性质 |
|---|---:|---|
| ★ 真实暴露（**改掉主机** ⇒ 图裂） | **0** | — |
| ⚠️ 主机未变·只改路径/query | 4 | 外来主机上前提是 404 ⇒ 被在线 `probeCandidates` 淘汰 |
| ⚠️ 路径型（pattern 不含 `//`，只约束路径） | 37 | 同上，主机不变 |
| ✅ `pattern` 已钉主机（结构上不可能命中外来主机） | 561 | 主判据：`//` 之后、第一个**括号深度 0 的 `/`** 之前出现 `\.<TLD>` |
| ✅ 对外来主机不命中（样本实测） | 58 | — |
| ⚠️ 样本不可用（未下结论） | **0** | 已由「钉主机」判据 + 生成器/替换器修复收敛 |

为什么**不补**：补 `match` 必须知道每站的**图域**，猜错即「**掐死本站能力**」（正是第五闸专防的那类静默失效）；
而收益 = 消除一个**用户无感**的空探测（改错尺寸的候选会被在线探测淘汰，且被 `pickBestCandidate(…, minPx=源图长边)` 的反负升级闸门兜住）。
**代价高、收益为零，故不动。** 交叉复核装置：`探针/hv-rulepack-rephost-scan.mjs`（纯静态，不依赖样本生成）——
它按「`rep` 是否硬编码主机 ∧ `pattern` 是否钉主机」独立复算，同样给出 **0**。

> ⚠️ 别再手工补：真要纵深防御，只对**已钉主机**的规则补同主机 `match`（**零能力损失**）才有意义；
> 「主机未变」的那 41 条必须先逐站真机取到图域才谈得上补。

### `clean` 为什么恒为空数组（2026-09-24 查明）

**结论：设计如此，不是漏搬。** 包内全部域都 `"clean": []`，根因是**抽取器只实现了 `hd` 一侧**：

- `HoverVista-测试/历史用例/规则包/extract-photoshow.js` 行 **175** 里 `clean` 是**写死的空数组**
  （`const out = { domain, label, adaptedFrom, note, hd, clean: [] }`）——它只搬竞品 `srcRegExp`/`processor`（= 高清链）。
- 因此「背景图地址净化」在包层**零覆盖**，实际全靠脚本内置净化链 `URL_RULES` 兜底
  （只有 2 条：`alicdn` + 一条 `match:null` 的宽兜底 `generic`）。

**为何不删这个字段**：脚本侧 `rebuildEffectiveRules()` **确实消费** `entry.clean`（`const extraClean = (entry.clean || []).map(…)`），
`rulepack-sign.js` / `rulepack-sweep.js` 也都在统计与校验它 —— 这是**已实现的能力**，只是**数据源暂未提供**。
删字段只能省几十字节，却要改全部域文件 + 重签 + 升版本；而"误导"问题一行文档即可解决 ⇒ **保留字段**。

**将来真要发 `clean` 规则时的落地路径**：① 扩充抽取器（新增 clean 侧数据源）→ ② 逐域填 `clean` →
③ `探针/hv-rulepack-guard.sh` 五闸自动覆盖（签名/哈希/集成/暴露面/反向）。
`match` 对 `clean` 同样必需 —— 净化链是**命中即停**，一条过宽的 clean 规则会把不相关的背景图 URL 改坏。

## 三档优先级

**用户自定义规则 > 规则包（本站）> 内置规则**，由脚本的 `rebuildEffectiveRules()` 合并。

## 安全约束（脚本侧已强制）

- 远端**只提供数据**，不执行任何代码；
- 单条规则最多 60 步；正则编译失败即丢弃该步；结构非法整条丢弃；
- 拉取失败 / JSON 非法 / 网络不通 → **保留现状**，静默降级到本地缓存或内置规则。

## 用户什么时候拿到新规则

- **起步即生效**：本地通过验签的整包先用着，没网也能放大。
- **24 小时校验一次**：本站已有规则且距上次校验不到 24 小时 → 不联网；超过 24 小时或本站从没取到过规则 → 开页 1.5 秒后后台拉一次。index 约 37 KB，`If-None-Match` 命中时返回 304，几乎不耗流量。
- **更新会知会一声**：版本号真的变了，才在底部弹「规则包已更新到 v… · 新增 N 站」（5 秒淡出，带「回滚」），同时右下角齿轮亮一个柔粉未读小点，打开面板即熄灭。
- **不该打扰的时候不打扰**：首装、版本没变、拉取或验签失败都不提示，失败静默降级到缓存或内置规则。
- **面板会说「本版新增」**：包里的 `highlights`（站点 + 中文名）来自 `rules/highlights.json`，构建时再与上一版 `index.json` 的 `domains` 求差集自动补上。老用户不管隔了几版才更新，打开面板都能看到这次多了哪些站，不依赖本地缓存里的旧基线。**发版后记得把 `highlights.json` 的 `items` 清空**，否则下一版会继续宣称同一批站点是「新增」。
- **想停在哪一版就停在哪一版**：面板「图片规则 → 云端规则包」有「固定当前版本」。开了之后连校验都不发（不联网），只有你点「立即更新」才会解除固定并升级；「回滚上一版」会自动把固定挪到回滚后的版本，不会被下一次校验顶回去。

## 怎么判断规则在当前网站生效了

面板「**图片地址规则**」区顶部状态条会直接告诉你：

```
example.com：生效 6 条规则（自定义 0 / 规则包 1 / 内置 5）
✅ 最近一次实际命中【原图还原】  …/thumb.jpg  →  …/raw.jpg  |  规则包为本站提供：示例站
```

- 「最近一次实际命中」记录的是**真实解析图片地址时**发生的变化（规则名 + 前后地址）；
  面板里的测试框**不会**污染它。
- 预览图上出现「**原图**」标记，也表示这一张确实升级成功了。

## 文档

- `VALIDATION.md` —— **实测验证报告**（各站命中率与核对结果，改规则前先看）
- `index.json` 的 `stats` —— 逐域 `{clean, hd}` 条数（**唯一权威的收录清单**）

## 收录站点

收录 **239** 个已验证 v2 域（`index.json` 已于 2026-12-15 重签为 239 域），完整清单与逐域规则数见 `index.json` 的 `domains` / `stats`
（本地可用 `探针/hv-rulepack-gate.mjs` 离线复算每个域的 SHA-256 与条数）。
本文件**不再手写站点表** —— 手写表会随包增长而失真（此前那版写着 24 站，实际早已 320+ 域）。

## 来源与许可（2026-12-02 复核）

> ⚠️ `index.json` 现在只收录 `rules/pilot` 的 239 个已验证 v2 域；`rules/` 下另外保留的 325 个旧文件是 **legacy-unverified**，仅作本地回归语料，不进入公共签名包。旧文件中 323/325 个标注 `adaptedFrom: PhotoShow 4.92.2`，299/325 个标注“未逐站实测”。PhotoShow 的 `LICENSE` 写明 MIT 适用至 **2024-07-11**，**2024-07-12 起为 all rights reserved**；最后 MIT 版本是 `4.36.0`（提交 `5ae8167`）。因此：
>
> - 不再从当前 PhotoShow 解包新增规则；
> - 旧 325 条只作本地回归语料，不进入新的公共签名包；
> - 需要复用时，回到 `4.36.0` 的 MIT 文件，或使用 Hover Zoom+（MIT）/ Image Max URL（Apache-2.0），并逐站验证。

- **第一梯队（实测手写）**：`zhihu.com` 的尺寸规则，以及 `douban.com` / `taobao.com` / `1688.com` 中标注“实测”的规则，按真实地址编写并核对；这些文件里仍可能混有 PhotoShow 派生规则（例如 `douban.com` 的头像规则），不能把整份文件当第一方。
- **legacy（PhotoShow 4.92.2 派生）**：其余未重写规则。保留仅用于对照测试，不再扩充。
- 未逐条核对的规则请以 `VALIDATION.md` 的分站结论为准。

## Rule Schema v2（试点）

新规则使用 `schemaVersion: 2` 和 `provenance` 来源信息；执行结构仍是 `hd` / `clean` / `source`，运行时不需要新解析器。

- `rules/SOURCES.json`：来源与许可证清单，区分 `first-party` / `upstream` / `legacy` / `permission`。
- `rules/schema/rule-v2.schema.json`：v2 的 JSON Schema。
- `rules/pilot/`：239 个已验证的 v2 文件 / 248 条规则（含 first-party 与 upstream；Hover Zoom+ 批量迁移 63 个域、Image Max URL 批量迁移 120 个域，另有 GitHub、Flickr、Reddit、Wikimedia Commons 等前序样板；2026-12-02 新增 5 个国内第一方站：猫眼、美叶、BOSS直聘、斗鱼、千图，随后补美团、当当、bilibili 游戏 WIKI 3 站，苏宁、大众点评、网易、凤凰网 4 站，以及吾爱破解、虎扑、家电论坛、耳机大家坛、汽车之家论坛 5 个论坛；2026-12-08 新增少数派、界面新闻、澎湃新闻 3 个国内第一方站，京东、天猫、拼多多 3 个电商站，登录态下取的抖音，以及 QQ音乐）；**2026-12-02 起已并入 `index.json`，作为公共包源样板。**
- `rules/hoverzoom/`：Hover Zoom+ 332 个插件的逐条核查目录、130 个候选站点的验证记录和结果表。
- `rules/candidates/`：已写 v2 结构但未完成真实页面验证的候选规则；不能进入公共包。
- `tools/rule-v2-check.mjs`：无第三方依赖的校验器；`--public` 会拒绝 `legacy` 和 `allowedInPublicPack: false` 的来源。

```bash
node tools/rule-v2-check.mjs
node tools/rule-v2-check.mjs --public
```

规则 ID 约定：第一方使用 `hv-` 前缀；PhotoShow 遗留规则保持 `ps-`，不要只改前缀冒充第一方。

## 贡献新规则

1. 在目标网站用脚本面板「图片地址规则」区调好正则（**即时测试框**可直接看效果）；
2. 点「📤 导出为可提交的规则包片段」，得到 `<domain>.json` 的 JSON；
3. 补 `schemaVersion: 2`、`provenance.sourceRef` 和 `verified` 字段，通过 `node tools/rule-v2-check.mjs --public`；
4. 提交 PR 或 Issue。
