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
