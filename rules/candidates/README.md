# 候选规则（不进入公共包）

这里放已经写成 v2 结构、但还没有完成真实页面验证的规则。

- `rules/pilot/`：已验证，`node tools/rule-v2-check.mjs --public` 必须通过。
- `rules/candidates/`：候选，`verified: untested` 或仍需复测；`--public` 必须失败。
- 候选规则只有完成真实页面取样、改写后的地址可加载、且尺寸更大，才移到 `rules/pilot/`。

当前候选：

| 文件 | 来源 | 状态 |
|---|---|---|
| `github.com.json` | Hover Zoom+ MIT | 头像已移入 pilot；blob 与 data-canonical-src 两条仍未验证 |

已撤回：

- `sohu.com.json`：真实首页取样后，去掉 `q_` 段得到 557×371，比 640×426 的缩略图更小，规则无效；等重新取样后再写。
- `bilibili.com.json`：已验证，已移入 `rules/pilot/`。
- `weibo.com.json`：已验证，已移入 `rules/pilot/`。
- `xiaohongshu.com.json`：已验证，已移入 `rules/pilot/`。
- `youtube.com.json`：已验证，已移入 `rules/pilot/`。
- `imgur.com.json`：已验证，已移入 `rules/pilot/`。
- `behance.net.json`：已通过 CDN 直测，已移入 `rules/pilot/`。
- `github.com.json`：头像去 query 已移入 `rules/pilot/`；blob/source 仍留候选。
- `pinterest.com.json`：改用 `1200x` 规则后已验证，已移入 `rules/pilot/`。
- `reddit.com.json`：用 PullPush 归档的 Reddit submission JSON 里的 `preview.resolutions` 验证 preview → i.redd.it 有提升，已移入 `rules/pilot/`。

校验：

```bash
node tools/rule-v2-check.mjs --dir rules/candidates
node tools/rule-v2-check.mjs --dir rules/candidates --public   # 预期失败
```

不要因为候选文件结构合法就搬进 `rules/`；候选状态本身不代表可发布。
