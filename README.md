# AI Auto-Pilot 浏览器插件（Manifest V3, v1.2.1）

同时兼容 **Gemini (`gemini.google.com`)** 与 **ChatGPT (`chatgpt.com` / `chat.openai.com`)**：
1. **自动点击快捷/权限按钮**：支持 `始终允许`、`Always allow`、`Continue generating`、`继续生成` 等自定义按钮文案。
2. **规则引擎 + 小模型决策**：支持正则/关键词自动回复，以及接入本地 Ollama 或 OpenAI 兼容决策模型。
3. **停止时企微机器人 Webhook 推送**：在决策模型判定 `stop`、达到最大自动轮数上限、模型异常或发送失败时，按 `markdown`、`text` 或 `raw_json` 模板自动推送，内置三套默认示例模板与一键填充，并自动做 UTF-8 字节上限截断。
4. **分站点 DOM 选择器与自愈配置**：通过共享 `defaults.js` 直接加载并合并默认值，Gemini / ChatGPT 默认选择器开箱即用，支持一键恢复默认。

## 升级步骤

1. 解压覆盖原有 `gemini-autopilot` 文件夹。
2. 打开 `chrome://extensions/` 点击该扩展的 **刷新图标**。
3. 关闭旧的设置页重新打开，并刷新已打开的 Gemini / ChatGPT 页面即可生效。
