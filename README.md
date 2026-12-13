# YouTube Clean for Surge · 0.1.0

这是独立编写的实验模块，目标是处理 iOS 原生 YouTube 和 Mac Chrome / iOS Safari 网页的贴片、首页、搜索及推荐列表广告。脚本从本仓库公开地址下载，由 Surge 缓存并在本机执行；运行时不访问外部 Worker，也不上传请求或账号信息。

**这是可安装、已通过合成样本测试的第一版，不代表已经在你的账号和 iOS 设备上验证去广告成功。** 尤其是新版 iOS 加密播放流，以及与视频合并下发的服务端广告，目前无法保证处理。

## 安装

在 Surge「模块」中选择「从 URL 安装」，粘贴以下公开链接：

- **主模块（iOS + Mac 网页）**：[YouTubeClean.sgmodule](https://raw.githubusercontent.com/zhoulianglen/youtube-clean-surge/main/YouTubeClean.sgmodule)
- **可选 iOS 回退模块**：[YouTubeClean.iOS-Fallback.sgmodule](https://raw.githubusercontent.com/zhoulianglen/youtube-clean-surge/main/YouTubeClean.iOS-Fallback.sgmodule)

主模块已使用 GitHub Raw 脚本地址，Surge 会自动下载脚本，无需手动复制文件，也无需安装 Node。iOS 与 Mac 的模块启用状态需要分别设置。先只安装主模块；可选回退模块的用途和限制见下文。

如果以前安装过本地版，先停用同名本地模块，再安装 URL 版，避免重复。

然后：

1. 停用其他 YouTube 去广告模块，避免脚本优先级冲突。
2. 启用 Surge 的脚本、MITM，并安装及信任 Surge 的 MITM CA 证书；iOS 还需要在系统「证书信任设置」中开启完全信任。已有证书可继续使用。
3. 确保 YouTube 请求经过 Surge。启用 MITM 的自动阻止 QUIC，使请求能够回退到可改写的 HTTP/2；无需全局封禁 UDP。主模块只追加 YouTube 网页和 API 域名，并启用 HTTP/2。
4. Mac Chrome 关闭所有 YouTube 标签页后重新打开；首次测试可打开开发者工具，勾选 Network 的 Disable cache 后刷新。已有浏览器缓存、Service Worker 或已加载播放器不会自动被重新处理。
5. iOS 完全退出 YouTube 后重新打开，分别测试首页、搜索、视频页和连续播放。

`debug` 默认 `false`，设为 `true` 后脚本输出接口类型与删除数量；不会打印请求头、Cookie、令牌或响应内容。`web_skip` 默认 `true`，仅控制网页播放器自动点击已经可见且可用的「跳过广告」按钮，数据层广告清理始终执行。

## 工作范围

| 场景 | 第一版的实现 | 边界 |
|---|---|---|
| 网页视频贴片 | 清理 `player` / JSON `player/ad_break` 的广告字段；清理 HTML 初始播放器数据；页面内初始数据赋值及 fetch JSON 清理 | 未匹配的新字段、服务端拼接广告、缓存读取路径可能漏网 |
| 网页首页、搜索、推荐及列表 | 删除已知广告 renderer；处理 `browse` / `next` / `search` 和初始数据；隐藏已知广告容器 | 保留普通视频及翻页 token；新 renderer 需要更新 |
| 网页广告跳过兜底 | 播放器明确处于广告状态时点击可见的 skip 按钮 | 不能提前跳过不可跳广告；不快进、不静音、不改播放速度 |
| iOS 原生视频贴片 | 删除传统 `player` 和 `get_watch` 中已知 Protobuf 广告位字段 | 加密 `initplayback` / UMP 流未实现解密，可能绕过清理 |
| iOS 原生首页、搜索及推荐列表 | 按已知 Protobuf 容器路径定位列表，仅移除含明确广告布局或广告链接标记的项目 | 不支持的容器、新布局及无标记广告会保留 |
| 新版 iOS `player/ad_break` | 处理 JSON；识别二进制请求并在调试模式提示 | 二进制 schema 未确认，原样放行；没有假装它等同于 Player |

仅修改成功的 200 响应；单个响应最多缓冲 8 MiB，超出时 Surge 放行。JSON 解析失败、二进制损坏或未知线格式均放行。二进制重写保留未知字段的原始字节，不修改签名视频 URL、字幕和普通播放状态。没有硬编码代理节点，也不更改分流策略。

网页引导脚本使用页面现有 script nonce，不降低 Content Security Policy。存在 CSP 而没有可复用 nonce 时，只改写可识别的初始 JSON，跳过页面脚本注入。仅支持首页、watch、playlist、results、feed、shorts、embed 初始文档以及所列 API；其他页面通过站内跳转时可能被已加载脚本覆盖，直接打开未列出的页面则不会注入。

## 可选 iOS 旧接口回退

主模块无效、且请求记录显示原生 App 主要使用 `*.googlevideo.com/initplayback?...ack...` 时，可以额外启用 **YouTube Clean iOS Legacy Fallback (Experimental)**。

这个模块仅对识别为原生 YouTube User-Agent 的指定请求返回空响应，尝试促使 App 使用可清理的传统播放器接口。它不会修改或解密媒体流，也不会把请求重定向到第三方服务。由于不同 App 版本的回退行为不同，**可能导致转圈、播放报错或无法播放**，出现异常先关闭此实验模块。Mac Chrome 不需要它；该模块限制为 iOS，并额外追加 `*.googlevideo.com` 的 MITM 范围。

没有在主模块里默认拦截 `player/ad_break` 或广告统计请求，因为盲目拦截可能使播放器重试或停在广告状态。

## 验证与排障

交付验证包括：Node 合成夹具测试、独立 headless Mac Chrome 合成页面测试、Surge 配置语法检查，以及真实 Surge JavaScript 引擎的合成响应测试。**合成测试证明处理逻辑可以运行，不证明真实 YouTube 账号已无广告。**

```sh
npm ci
npm test
npx playwright install chromium
npm run test:browser
```

浏览器测试使用 Playwright Chromium 的独立临时浏览器，不接触你的浏览器资料或 Google 账号。要指定本机 Chrome，可设置 `YOUTUBE_CLEAN_CHROME` 为浏览器可执行文件路径。GitHub Actions 自动执行单元测试和合成浏览器测试。

实际验收时，分别打开三次不同视频、首页、搜索页、推荐列表和第二页列表，确认没有广告，同时确认正片、字幕、翻页及自动播放正常。iOS 与 Mac 需要分别验收。

遇到广告时打开 `debug=true` 并查看 Surge 请求记录，区分以下情况：

- 没有脚本运行记录：检查模块是否启用、MITM 证书是否信任、QUIC 是否回退、请求是否经过 Surge，以及是否有另一个脚本先匹配。
- 网页控制台运行 `window.__lenYouTubeClean`：有版本和计数说明引导脚本已运行；没有则检查缓存、CSP 和初始页面路径。
- 脚本运行但广告仍在：需要对应接口的去敏响应样本；只提供不含 Cookie、Authorization、账号或设备标识的样本。不要分享完整配置或原始 HAR。
- 播放转圈：先关闭可选回退模块，再关闭主模块，重新打开 App/页面。需要按具体接口完善适配，不能以“删除更多字段”代替定位。

回滚：在 Surge 中关闭两个 YouTube Clean 模块，退出并重新打开 YouTube。可以保留原有 MITM 设置；如果你只为本模块开启 MITM，也可以关闭它。脚本不会写入持久化存储。

## 协议与文档参考

代码为独立实现，参考以下公开资料中的接口、字段及兼容性信息，未捆绑或执行其脚本：

- [Maasea/sgmodule](https://github.com/Maasea/sgmodule) 的 Player / Browse / Next / Search / Watch 消息字段元数据。
- [app2smile/rules](https://github.com/app2smile/rules) 的早期列表广告定位信息。
- [新版 player/ad_break 接口反馈](https://github.com/Maasea/sgmodule/issues/110)：响应结构不能直接假定为 Player。
- [Surge 响应脚本](https://manual.nssurge.com/scripting/http-response.html)、[脚本声明](https://manual.nssurge.com/scripting/overview.html)、[模块](https://manual.nssurge.com/profile/module.html)、[MITM / QUIC](https://manual.nssurge.com/http/mitm.html)。

## 许可证

[MIT](LICENSE) · Copyright (c) 2026 Len Zhou。
