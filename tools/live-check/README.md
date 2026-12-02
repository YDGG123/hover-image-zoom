# 真实站点悬停验收

把 `hover-image-zoom.user.js` 注入真实站点，用真实鼠标移动触发悬停，检查四件事：

- 是否触发（`#izImageInfo` 是否出现）
- 信息栏原文（尺寸 / 格式 / 域名 / 第几张）
- 预览宽高比与源图是否一致（判断有没有黑边或裁切）
- 页面有没有脚本相关报错

只用于**手动验收**，不进 CI：云端 IP 容易触发反爬，结果是环境相关的，不适合卡合并。

## 用法

```bash
pip install playwright
playwright install chromium

# 默认跑 sites.json 里的 20 站（<img> + CSS 背景图都测）
python3 tools/live-check/live_check.py

# 只测 CSS 背景图（验证 5.9.1 的背景图预览链路）
python3 tools/live-check/live_check.py --mode bg --only douban

# 只测 <img>，跳过背景图
python3 tools/live-check/live_check.py --mode img

# 只跑前 3 站，命中时截图，结果落 JSON
python3 tools/live-check/live_check.py --limit 3 --shots /tmp/hv-shots --json /tmp/hv-live.json

# 只测指定站点
python3 tools/live-check/live_check.py --only bilibili github

# 直接给 URL（标题用域名）
python3 tools/live-check/live_check.py https://www.52pojie.cn/thread-2097399-1-1.html
```

浏览器默认按 `CHROME_PATH` → `/usr/local/bin/chromium` → 系统 Chrome 的顺序查找。

## 怎么读结果

| 结果 | 含义 |
|---|---|
| `pass` | 悬停触发，读到信息栏 |
| `no-trigger` | 页面有图，但试了前 N 张都没触发（可能是背景图、canvas、覆盖层拦截，或规则/脚本问题） |
| `no-image` | 页面没有 ≥200×120 的候选（`<img>` 或背景图），不算失败 |
| `blocked` | 403 / 验证码 / 反爬页 |
| `crash` | 浏览器或页面加载异常 |

`no-image` / `no-trigger` 会自动换新上下文重试 1 次（`--retries 0` 可关），抵消反爬和懒加载抖动。

`aspectDeltaPct` 是预览显示比例与源图自然比例的偏差，正常应 <1%；偏大说明预览被裁切或拉伸。
`upgraded=true` 表示预览的自然尺寸比页面源图更大，说明规则包的高清替换生效了。

## 已知边界

- `gm-shim.js` 是测试替身，不是油猴实现；`GM_xmlhttpRequest` 走 `fetch`，启动参数带 `--disable-web-security` 来模拟脚本特权跨域。
- 云主机 IP 会遇到登录墙、验证码、地域限制；`blocked` 不代表脚本本身有问题。
- 只测页面首屏附近、面积最大的前几个候选，不覆盖滚动到很深的懒加载图。
- 背景图无法从 DOM 读自然尺寸，因此不计算比例偏差，只记录信息栏。
- 登录态站点（小红书、微博部分页面）匿名访问的结果不能外推到登录后。
