# Changelog

## [1.2.5] - 2026-12-10
### Fixed
- 为 `content.js` 增加 `chrome.runtime?.id` 存活检测与 `safeSendMessage` 包装：当扩展被重载或更新而旧标签页尚未刷新时，自动停止轮询并在右下角浮窗提示「插件已更新，请刷新页面」，不再在扩展错误页抛出 `Extension context invalidated`。

## [1.2.4] - 2026-12-10
### Fixed
- 增强 ChatGPT 网页端回复容器识别：新增 `[data-turn='assistant']`、`article[data-testid^='conversation-turn-'] .markdown`、`main .markdown.prose` 等多级选择器并自动过滤用户消息，同时识别页面错误提示框（如「消息传输超时。请重试。」），解决 Project/Codex/错误态页面无法捕获回复的问题。
- 彻底修复自动运行时偶发卡死在「决策模型判断中...」的问题：为 `content.js -> background.js` 通信增加客户端超时保护与异常捕获、为 MV3 Service Worker 增加 15 秒保活心跳防止慢模型推理期间 Worker 被回收、HUD 实时显示推理耗时秒数，并支持自动剥离 `<think>` 思考标签。

## [1.2.3] - 2026-12-10
### Improved
- 强制每条停止信号（`LLM_STOP` / `MAX_TURNS` / `LLM_ERROR` / `SEND_FAILED`）后面紧跟记录一条明确的执行结果日志：「企微推送：已执行 -> 成功 / 失败（具体原因）」或「企微推送：未执行（原因）」，并增加直接写 `chrome.storage.local` 的日志兜底，彻底杜绝无日志黑盒。
- 在弹窗标题、当前页状态栏、页面诊断抽屉及设置页显式展示版本号（`v1.2.3`），便于一眼确认浏览器标签页是否已加载最新版本。

## [1.2.2] - 2026-12-09
### Fixed
- 修复 `content.js` 触发停止告警时可能读取到旧内存配置导致企微推送被静默跳过的问题：每次触发 `triggerStopNotification` 均实时从 `chrome.storage.local` 读取最新配置。
- 修复 `background.js` 并发写日志时的竞态覆盖问题（引入串行 `logQueue`），并避免静默吞掉 `WECOM_PUSH` 跳过或失败原因，全部明文记录到执行日志。
- 设置页「发送测试消息到企微」优先走 `background.js` 的 `WECOM_PUSH` 真实链路，并在对话页诊断抽屉新增「测试企微推送」按钮便于原地验证。

## [1.2.1] - 2026-12-09
### Fixed
- 将默认配置、三套企微消息模板（`markdown` / `text` / `raw_json`）、分站点默认选择器与企微 Webhook 发送逻辑抽离至共享模块 `defaults.js`。
- 设置页与弹窗改为直接读取本地存储并执行配置自愈合并，修复未刷新后台 Worker 时模板与选择器为空的问题。
- 企微测试按钮改为直接发起请求并按企微 UTF-8 字节上限安全截断，失败时高亮展示具体 `errcode` / HTTP 错误。
- 新增「填充当前格式示例模板」与「恢复当前站点默认选择器」快捷按钮。

## [1.2.0] - 2026-12-09
### Added
- 新增 ChatGPT（`chatgpt.com` / `chat.openai.com`）网页端兼容与分站点 DOM 选择器配置。
- 新增状态无法继续推进（`stop` / 达到最大轮数 / 模型报错 / 发送失败）时的企业微信机器人 Webhook 推送，支持 `{{site}}`、`{{reason}}`、`{{reply}}`、`{{trigger}}`、`{{turns}}`、`{{title}}`、`{{url}}`、`{{time}}` 变量。

## [1.1.0] - 2026-12-09
### Added
- 页面浮窗新增实时 DOM 识别诊断面板（输入框、发送按钮、回复区域、生成状态、权限按钮）与「高亮定位元素」功能。
- 浮窗新增直达完整配置页的「设置」按钮。

## [1.0.0] - 2026-12-09
### Added
- 初始 Manifest V3 扩展：支持 Gemini 自动点击「始终允许 / Always allow」、多条件正则/关键词回复规则、OpenAI 兼容决策模型接入及防死循环熔断机制。
