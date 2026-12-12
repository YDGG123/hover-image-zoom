# 规则包自动刷新回归

离线复现一条只在真实页面才暴露的路径：**配置面板开着 → 规则包自动更新完成 → 刷新面板状态**。

背景：`refreshPackStatusIfOpen` 曾被声明在 `createConfigPanel()` 内，却被 `mainInit()` 的自动更新回调调用。结果是每次自动更新完成都抛 `ReferenceError`，面板里的规则包状态停在旧快照。这个用例会把旧版本直接判红，防止同类作用域问题回退。

## 怎么跑

```bash
pip install playwright
playwright install chromium

python3 tools/regression/panel_refresh_check.py
```

通过时输出 `PASS：面板状态已刷新，无 ReferenceError`，退出码 0。

验证用例本身有效（对 5.9.6 旧代码应当失败）：

```bash
git show 722d32f:hover-image-zoom.user.js > /tmp/user-596.js
python3 tools/regression/panel_refresh_check.py --user-js /tmp/user-596.js
```

旧版会输出 `pageerror: refreshPackStatusIfOpen is not defined`，退出码 1。

## 原理

- 页面固定为 `https://www.52pojie.cn/thread-regression.html`，命中 `52pojie.cn` 规则；HTML 由 Playwright 直接返回，不启动服务器。
- 所有规则包请求（raw.githubusercontent.com 与 jsDelivr 镜像）都被拦截，映射到仓库 `rules/` 里的同名文件，因此签名、逐域哈希校验仍走真实逻辑，但不需要外网。
- 启动 1.5s 后脚本会自动更新规则包；用例在此之前用 `#zoomSettings` 打开面板，更新完成后断言：无 `ReferenceError`、状态行变成「已加载规则包 v…」、出现「本站命中：吾爱破解」与「签名校验通过」。
- 已接入 `.github/workflows/ci.yml` 的 `regression` job。

# 规则包更新提示回归（`pack_update_notice_check.py`）

本次改动起，云端规则包在用户端更新时会知会一声。这个用例把那条链路的几种真实使用方式都跑一遍，
全部离线（同样把规则包请求映射到仓库 `rules/`，签名与逐域哈希仍走真实逻辑）：

| 场景 | 前置 | 期望 |
| --- | --- | --- |
| S1 首装静默 | 本地无缓存 | 拉到整包，但**不弹提示、不亮小点** |
| S2 版本变了 | 旧版 v2026120101（224 站）、校验时间 3 天前 | 底部弹「规则包已更新到 v… · 新增 8 站」+「回滚」按钮，齿轮亮柔粉小点 |
| S3 提示内回滚 | 承接 S2 | 点「回滚」→ 包回到 v2026120101、小点熄灭、再弹「已回滚到 v…」 |
| S4 版本没变 | 缓存版本已是当前包 | 会联网重校验（写回时间戳），但**版本相同 → 静默** |
| S5 打开面板即读过 | 预置未读小点后刷新 | 小点还在；点齿轮打开面板 → 小点与未读标记一起清掉 |
| S6 固定版本 | 钉住当前版本 + 缓存已过陈旧阈值 | 一次 index 请求都不发（固定真的阻断了自动升级） |
| S7 固定开关 | 面板里点开关，再点「立即更新」 | 写入固定版本、UI 变已固定；手动更新后自动解除 |
| S8 老用户首次更新 | 旧缓存里没有 `domainTotal` | 提示退化为「规则包已更新到 v… · 共 232 站」 |
| S9 本版新增 | 拿到新包后打开面板规则页 | 「本版新增：少数派、界面新闻…」按 `highlights` 列出（不依赖旧基线） |

另有静态断言：陈旧阈值是 24 小时（`RULE_PACK_STALE_MS`）、`#izPackNewDot` 与 `.hv-t-act` 的样式/DOM 都在。

```bash
python3 tools/regression/pack_update_notice_check.py
```

通过时输出 `PASS：首装静默 / 版本变了提示可回滚 / 版本没变静默 / 打开面板即读过 / 固定版本不联网 / 固定开关与解除 / 老用户首次更新 / 本版新增`。
用改动前的脚本跑应当失败（无小点、无提示）。

# 悬浮球气泡收起回归（`dock_tip_check.py`）

气泡只靠 dockZone 的 `mouseleave` 收起，而浏览器并不总会派发它（快速甩出窗口、指针被别的
窗口或输入法抢走、页面重排/iframe 盖上来）。结果是气泡一直挂在屏幕上——用户反馈过两次，
5.9.7 那次只补了 `document`/`blur`/`visibilitychange` 兜底，仍然会漏。

本次补了三层，用例逐条验证：

| 场景 | 做法 | 期望 |
| --- | --- | --- |
| T1 主路径 | 悬停球 → 移开 | 气泡亮起后收起 |
| T2 看门狗 | 悬停后鼠标原地不动 7 秒 | 6 秒到点自动收起 |
| T3 指针兜底 | 指针不动，只补一个区域外的 `pointermove` | 立刻收起（等价于 mouseleave 丢失） |
| T4 resize | 悬停中改窗口尺寸 | 收起 |
| T5 残留 | 全程检查气泡节点数 | 始终 2 个（球 + 齿轮），没有重复 |
| T6 球→齿轮 | 从球心慢慢挪到齿轮再点一下 | dock 不被中途收掉，齿轮能打开面板 |
| T7 空白处 | 展开时取悬浮区里非球非齿轮的一点 | `elementFromPoint` 是页面元素而不是 `zoomDockZone`（110×120 那块不再吞点击） |

```bash
python3 tools/regression/dock_tip_check.py
```

对改动前的脚本跑，T2/T3 会红。

# 跨 frame 仲裁回归（`arbiter_check.py`）

同一页面里多个 frame 各跑一份脚本，谁都想弹预览。`ARBITER_*` 那套机制（心跳续约、140ms 复核
窗口、800ms 静默期、5000ms 空闲让锁）修过好几次竞态，但一直没有用例——回退的表现是**两个
预览叠在一起**，用户一眼就能看见。本用例把这条链路钉住：

| 场景 | 做法 | 期望 |
| --- | --- | --- |
| A1 单帧基线 | 只在 A 帧悬停 | A 出图、B 无容器 |
| A2 不叠加 | A 的预览锁定（光标离开也不收）后，光标移到 B 悬停 | B 拿不到预览、A 不被顶掉 |
| A3 让位接管 | A 按 Esc 收起，再回 B 悬停 | B 正常出图，A 不复活 |
| A4 同时抢 | 两帧几乎同时声明 | 最终只有一个预览（先声明者胜） |
| A5 陈旧条目 | 存储里留一条 9 秒没续约的 frame | 不挡新预览，且被清理 |
| A6 准入检查 | 已 ACTIVE 的是「更晚声明者」 | 选举会让行，但准入检查仍然挡住 |

A4 与 A6 是两条独立的防线：把 `arbiterElectionLost()` 的回滚删掉，A4 变红（两帧各出一个预览）；
把 `arbiterCanAcquire()` 改成恒真，A6 变红。改动其中任何一处都能被单独抓到，所以别合并这两条。

```bash
python3 tools/regression/arbiter_check.py
```

页面结构：顶层页 `arb-case.test/top.html` 里并排两个同源 iframe，各自一张 600×400 的图。
同源 iframe 共享 `localStorage`，`gm-shim.js` 正好把 GM 存储映射到它上面，因此仲裁走的仍是
真实的多 frame 读写路径，不需要外网、也不需要真站点。
