# Legacy 规则隔离区

## 现状

`legacy/photoshow-4.92.2/` 记录 5.9.4 及以前使用的 325 个规则文件，状态为 `legacy-unverified`；5.9.5 起公共包已切换为 224 个已验证 v2 域，旧 325 个不再进入 `rules/index.json`。

- 323/325 个文件标注 `adaptedFrom: PhotoShow 4.92.2`
- 299/325 个文件标注“未逐站实测”
- PhotoShow 的 `LICENSE`：MIT 截止 2024-07-11，2024-07-12 起 `all rights reserved`
- 最后 MIT 版本：`4.36.0`（提交 `5ae8167`）

## 为什么不直接删

`rules/` 里保留的旧文件不再被 5.9.5 公共包引用；直接删除会让本地回归语料缺失。当前策略是：

1. 现有 325 条冻结，不再新增、不再重签；
2. 用 `MANIFEST.json` 记录每个文件的 SHA-256，防止“改几个字符再发布”；
3. 新的 v2 规则在 `rules/pilot/` 通过真实页面验证后，才替换对应站点；
4. 下一次公共规则包发布前，必须确认没有未改写的 legacy 文件进入 `rules/index.json`。

## 可用性分层

`TRIAGE.md` / `TRIAGE.json` 把 325 个 legacy 域逐域分层：只有 100 个 v2 pilot 站点经过真实页面/CDN 验证；其余大多是“结构自测通过、但仍未线上抽测”的候选，另有死规则、替换表达式风险和样本不可用项。先看 `TRIAGE.md`，不要按文件名直接相信旧规则。

```bash
node tools/legacy-triage.mjs
```

## MANIFEST

`photoshow-4.92.2/MANIFEST.json` 只包含域名、文件路径、哈希和条数，不包含规则正文。

```bash
node tools/legacy-check.mjs            # 报告当前有多少 legacy / 已重写 / 缺失
node tools/legacy-check.mjs --strict   # 公共发布闸门：仍有 legacy 就退出 1
```

5.9.5 起公共包已切到 224 个 v2 域；`--strict` 仍会报告 `rules/` 中保留的旧文件，这是本地回归语料，不再等同于线上包。
