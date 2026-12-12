# 发布流程

发布只有一条主线：**改代码和规则包 → 打标签 → 推 GitHub → 三个渠道自动跟上**。Greasy Fork 已接 webhook，`push` 即同步，不再需要手动点"立即同步"。

## 1. 版本号只需要改一处

`hover-image-zoom.user.js` 头部的 `// @version` 是唯一真源。其余位置必须跟着改，改完由 `node tools/version-check.mjs` 一次性核对：

| 位置 | 说明 |
| --- | --- |
| `hover-image-zoom.user.js` | `@version` 与 `SCRIPT_VERSION` 兜底值；另含应用内「更新说明」正文与英文词条 |
| `hover-image-zoom.meta.js` | 由 `update-meta` 工作流自动生成；本地可用 `sed -n '/==UserScript==/,/==\/UserScript==/p'` 同步，不要手改 |
| `README.md` | 首屏徽章版本 + 最新一条 `### vX.Y.Z` 更新日志 |
| `CHANGELOG.md` | 最新一节 `## vX.Y.Z` |
| `docs/index.html` | "产品介绍站 vX.Y.Z"、品牌角标、菜单文案、更新日志版本号 |
| `docs/readme-gf.md` | 由 `node tools/build-mirror-docs.mjs` 从 README 生成，不要手改 |
| `.github/ISSUE_TEMPLATE/broken-site.yml` | `placeholder` 里的示例版本号 |

> 版本边界：一次发版只承载一个版本号下的改动。开发期不对外可见的小改（回归用例、CI、文档措辞）
> 不单独升号，攒进下一个对外版本，避免发出一版「没有内容的 Release」。

## 2. 规则包口径必须自洽

`rules/index.json` 是规则包的清单：`domains`（域名白名单）、`hashes`、`stats`、`signature`。校验脚本会按 `domains` 逐个读 `rules/<domain>.json`，统计 `hd` / `source` / `clean` 三个数组的长度，再和下面两处对上：

- `rules/index.json` 的 `stats` 合计
- `rules/README.md` 顶部那行"站点数 / 规则条数（hd + source）"

> `rules/` 目录里还混着 325 个 legacy 回归语料，**不要直接扫目录计数**，只认 `index.json` 的 `domains`。

### 重签规则包（`tools/build-rulepack.mjs`）

`index.json` 必须由私钥重签，否则客户端整包拒收（`sig-invalid`，沿用旧缓存）。私钥不进仓库，放在发布机的 `悬景…/HoverVista-测试/signing/hovervista-rules-key.pem`（配套公钥 `hovervista-rules-pub.b64`，与 `hover-image-zoom.user.js` 里的 `RULE_PACK_PUBKEY_SPKI` 必须一致）。

```bash
# ⓿ 先改 rules/highlights.json：本版新增的站点 + 中文名（发版后清空 items，避免下一版重复宣称）
# ① 构建：同步 rules/<domain>.json（pilot 逐字节副本）+ 写 payload，不动 index.json
node tools/build-rulepack.mjs                 # 默认 payload 落 /tmp/hovervista-rulepack-payload.json

# ② 在持有私钥的机器上对 payload 原文签名（ECDSA P-256 / SHA-256，raw r||s 的 base64，88 字符）
#    私钥不在手边时，把 payload 传过去签，只把签名串带回来

# ③ 写回 index.json（复用同一份 payload，保证签名字节对得上）
node tools/build-rulepack.mjs --signature '<88 字符 base64>'
```

`--sign key.pem` 可在持有私钥的机器上一步到位。改完跑 `node tools/version-check.mjs` 与 `python3 tools/regression/panel_refresh_check.py`（会校验新包能否被脚本验签加载）。

## 3. 发布步骤

```bash
node tools/version-check.mjs          # 版本号 + 统计口径
node tools/rule-v2-check.mjs --public # 规则包 schema
node --check hover-image-zoom.user.js # 语法
git commit -am "release: vX.Y.Z"
git tag vX.Y.Z && git push origin main --tags
gh release create vX.Y.Z --notes-file <(sed -n '/### vX.Y.Z/,/### v/p' README.md)
```

推送后自动发生：

1. **CI**（`.github/workflows/ci.yml`）跑上面三道校验，任何一处口径不一致直接红。
2. **update-meta** 从 `user.js` 抽出 UserScript 头重写 `meta.js` 并回推。
3. **Pages** 重建 `docs/`。
4. **Greasy Fork** 收到 `push` webhook，拉 `raw/refs/heads/main/hover-image-zoom.user.js` 生成新版本（代码和规则包一起进去）。

## 4. 两个镜像站

- **Greasy Fork**：用户级 webhook 指向 `https://api.greasyfork.org/zh-CN/users/<id>/webhook`，仓库里那条 `web` hook（events: push、release，带 secret）就是它。首次真实推送后，脚本管理页的同步类型会从"自动"变成 webhook，之后不再每 10 小时轮询。**如果这个 hook 被删，必须回 Greasy Fork 管理页把同步方式改回"自动"，否则会静默不同步。**
- **ScriptCat**：没有仓库级 webhook，发布后到脚本页核对版本号是否已是新版；未跟上时走站点的"更新"入口。

## 5. 发布后

- 装一次新版，确认版本号、内置规则数（224 域）、签名状态正常。
- 抽 2~3 个新域实测（本轮是 52pojie、虎扑、汽车之家），确认原图能出。
- `docs/demo_shots/` 是本地测试素材，不入库。
