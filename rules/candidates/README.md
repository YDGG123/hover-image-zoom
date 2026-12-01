# 候选规则（不进入公共包）

这里放已经写成 v2 结构、但还没有完成真实页面验证的规则。

- `rules/pilot/`：已验证，`node tools/rule-v2-check.mjs --public` 必须通过。
- `rules/candidates/`：候选，`verified: untested` 或仍需复测；`--public` 必须失败。
- 候选规则只有完成真实页面取样、改写后的地址可加载、且尺寸更大，才移到 `rules/pilot/`。

当前候选：

| 文件 | 来源 | 状态 |
|---|---|---|
| `github.com.json` | Hover Zoom+ MIT | 头像去 query 已验证更大（60→460），blob/source 尚未复测 |
| `weibo.com.json` | Hover Zoom+ MIT | 待微博真实页复测；移动端会跳登录 |
| `xiaohongshu.com.json` | 第一方独立规则 | 待小红书真实页复测；未登录会跳登录 |
| `imgur.com.json` | Hover Zoom+ MIT | 待 Imgur 真实页复测；当前网络 TLS 失败 |
| `behance.net.json` | Hover Zoom+ MIT | 待 Behance 真实页复测；当前网络代理 502 |
| `reddit.com.json` | Hover Zoom+ MIT | 待 Reddit 真实页复测；当前网络 TLS EOF |
| `pinterest.com.json` | Hover Zoom+ MIT | 待 Pinterest 真实页复测；当前网络代理 502 |
| `youtube.com.json` | 第一方独立规则 | 待 YouTube 真实页复测；当前网络 TLS EOF |

已撤回：

- `sohu.com.json`：真实首页取样后，去掉 `q_` 段得到 557×371，比 640×426 的缩略图更小，规则无效；等重新取样后再写。
- `bilibili.com.json`：已验证，已移入 `rules/pilot/`。

校验：

```bash
node tools/rule-v2-check.mjs --dir rules/candidates
node tools/rule-v2-check.mjs --dir rules/candidates --public   # 预期失败
```

不要因为候选文件结构合法就搬进 `rules/`；候选状态本身不代表可发布。
