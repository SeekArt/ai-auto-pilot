(function (root) {
  const WECOM_TEMPLATES = {
    markdown: `### ⚠️ {{site}} 自动续跑已停止
> **原因**：{{reason}}
> **触发类型**：{{trigger}}
> **自动轮数**：{{turns}}
> **页面**：[{{title}}]({{url}})
> **时间**：{{time}}

**AI 最新回复摘录**：
{{reply}}`,
    text: `【{{site}} 自动续跑已停止】
原因：{{reason}}
触发类型：{{trigger}}
自动轮数：{{turns}}
页面：{{title}}
链接：{{url}}
时间：{{time}}

AI 最新回复摘录：
{{reply}}`,
    raw_json: `{
  "msgtype": "markdown",
  "markdown": {
    "content": "### ⚠️ {{site}} 自动续跑已停止\\n> **原因**：{{reason}}\\n> **触发类型**：{{trigger}}\\n> **轮数**：{{turns}}\\n> **链接**：[{{title}}]({{url}})\\n\\n**最新回复**：\\n{{reply}}"
  }
}`
  };

  const DEFAULT_SITES = {
    gemini: {
      responseContainers: [
        "model-response",
        "message-content",
        ".model-response-text",
        "[data-message-author-role='model']"
      ],
      inputBox: [
        "rich-textarea .ql-editor[contenteditable='true']",
        "div.ql-editor[contenteditable='true']",
        "div[role='textbox'][contenteditable='true']",
        "rich-textarea [contenteditable='true']"
      ],
      sendButton: [
        "button.send-button",
        "button[aria-label*='发送']",
        "button[aria-label*='Send']",
        "button[data-test-id='send-button']",
        "button[mattooltip*='发送']",
        "button[mattooltip*='Send']"
      ],
      stopButton: [
        "button[aria-label*='停止']",
        "button[aria-label*='Stop']",
        "button.stop-button",
        "[data-test-id='stop-button']"
      ]
    },
    chatgpt: {
      responseContainers: [
        "[data-message-author-role='assistant'] .markdown",
        "[data-message-author-role='assistant']",
        "[data-turn='assistant'] .markdown",
        "[data-turn='assistant']",
        "article[data-testid^='conversation-turn-'] .markdown",
        "main .markdown.prose",
        "main .prose",
        "article[data-testid^='conversation-turn-']"
      ],
      inputBox: [
        "#prompt-textarea",
        "div#prompt-textarea[contenteditable='true']",
        "textarea#prompt-textarea",
        "div[role='textbox'][contenteditable='true']"
      ],
      sendButton: [
        "button[data-testid='send-button']",
        "button[aria-label='Send prompt']",
        "button[aria-label*='发送']",
        "button[aria-label*='Send']"
      ],
      stopButton: [
        "button[data-testid='stop-button']",
        "button[aria-label='Stop streaming']",
        "button[aria-label*='停止']",
        "button[aria-label*='Stop']"
      ]
    }
  };

  const DEFAULT_CONFIG = {
    enabled: true,
    showHud: true,
    autoClickEnabled: true,
    clickButtonTexts: ["始终允许", "Always allow", "Continue generating", "继续生成"],
    replyMode: "rules_then_llm",
    maxAutoTurns: 10,
    stableMs: 1800,
    cooldownMs: 3000,
    pollIntervalMs: 1200,
    notifyOnStop: true,
    rules: [
      {
        id: "rule_tool_limit",
        name: "单轮工具调用上限中断",
        enabled: true,
        matchType: "regex",
        pattern: "受单轮工具调用次数上限中断|下一轮继续推进|请输入[“\"']?继续[”\"']?|工具调用次数.*上限",
        replyText: "继续"
      },
      {
        id: "rule_confirm_continue",
        name: "请求确认继续（示例）",
        enabled: false,
        matchType: "regex",
        pattern: "是否继续执行|请回复[“\"']?确认[”\"']?以继续",
        replyText: "确认，请继续"
      }
    ],
    llm: {
      enabled: false,
      apiUrl: "http://localhost:11434/v1/chat/completions",
      apiKey: "",
      model: "qwen2.5:7b",
      temperature: 0.1,
      timeoutMs: 45000,
      maxInputChars: 3500,
      systemPrompt: `你是一个运行在浏览器插件中的“AI 自动化流程决策器”（兼容 Gemini 与 ChatGPT）。
你会收到 AI 在网页端刚生成的最新一条回复（截取末尾部分）。
请判断当前任务状态，并严格输出 JSON（不要包含 Markdown 代码块或多余文字）：
{
  "action": "reply" | "stop" | "wait",
  "reply_text": "当 action 为 reply 时要自动发送的内容，否则为空字符串",
  "reason": "简短中文理由（20字以内）"
}

决策准则：
1. 如果回复明确因工具调用次数上限、步数限制或上下文分段而暂停，提示用户输入“继续”以推进下一阶段 -> action="reply", reply_text="继续"。
2. 如果回复提出了需要用户做主观业务决策、提供敏感信息/密码/验证码、或任务已全部完成 -> action="stop"。
3. 如果回复看起来只是常规阶段性询问确认，且无高风险操作 -> 可按需要 action="reply", reply_text="继续，按推荐方案推进"。
4. 如果内容不完整或无法判断 -> action="stop"。`
    },
    wecom: {
      enabled: false,
      webhookUrl: "",
      msgType: "markdown",
      mentionedList: "",
      maxReplyChars: 800,
      notifyOnMaxTurns: true,
      notifyOnLlmError: true,
      notifyOnSendFailed: true,
      notifyOnNoRuleMatch: false,
      template: WECOM_TEMPLATES.markdown
    },
    sites: DEFAULT_SITES
  };

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function nonEmptyArray(candidate, fallback) {
    return Array.isArray(candidate) && candidate.length > 0 ? candidate : clone(fallback);
  }

  function mergeWithNewDefaults(candidate, fallback) {
    if (!Array.isArray(candidate) || candidate.length === 0) return clone(fallback);
    const out = [...candidate];
    for (const sel of fallback) {
      if (!out.includes(sel)) out.push(sel);
    }
    return out;
  }

  function mergeSiteSelectors(candidate, fallback, appendMissing = false) {
    const src = candidate && typeof candidate === "object" ? candidate : {};
    const mergeArr = appendMissing ? mergeWithNewDefaults : nonEmptyArray;
    return {
      responseContainers: mergeArr(src.responseContainers, fallback.responseContainers),
      inputBox: nonEmptyArray(src.inputBox, fallback.inputBox),
      sendButton: nonEmptyArray(src.sendButton, fallback.sendButton),
      stopButton: nonEmptyArray(src.stopButton, fallback.stopButton)
    };
  }

  function mergeConfigWithDefaults(stored) {
    const base = clone(DEFAULT_CONFIG);
    if (!stored || typeof stored !== "object") {
      return base;
    }

    const storedWecom = stored.wecom && typeof stored.wecom === "object" ? stored.wecom : {};
    const msgType = ["markdown", "text", "raw_json"].includes(storedWecom.msgType)
      ? storedWecom.msgType
      : base.wecom.msgType;
    const template = typeof storedWecom.template === "string" && storedWecom.template.trim()
      ? storedWecom.template
      : WECOM_TEMPLATES[msgType];

    const merged = {
      ...base,
      ...stored,
      clickButtonTexts: nonEmptyArray(stored.clickButtonTexts, base.clickButtonTexts),
      rules: Array.isArray(stored.rules) ? stored.rules : base.rules,
      llm: {
        ...base.llm,
        ...(stored.llm || {}),
        systemPrompt:
          typeof stored.llm?.systemPrompt === "string" && stored.llm.systemPrompt.trim()
            ? stored.llm.systemPrompt
            : base.llm.systemPrompt
      },
      wecom: {
        ...base.wecom,
        ...storedWecom,
        msgType,
        template
      },
      sites: {
        gemini: mergeSiteSelectors(
          { ...(stored.selectors || {}), ...(stored.sites?.gemini || {}) },
          DEFAULT_SITES.gemini
        ),
        chatgpt: mergeSiteSelectors(stored.sites?.chatgpt, DEFAULT_SITES.chatgpt, true)
      }
    };
    delete merged.selectors;
    return merged;
  }

  function formatNow() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function truncateUtf8Bytes(str, maxBytes) {
    const encoder = new TextEncoder();
    const bytes = encoder.encode(str);
    if (bytes.length <= maxBytes) return str;
    let lo = 0;
    let hi = str.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (encoder.encode(str.slice(0, mid)).length <= maxBytes - 15) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return str.slice(0, lo) + "\n...(已截断)";
  }

  function renderTemplate(template, vars, jsonEscapeValues = false) {
    return String(template || "").replace(/\{\{\s*(\w+)\s*\}\}/g, (_m, key) => {
      const raw = vars[key] != null ? String(vars[key]) : "";
      if (jsonEscapeValues) {
        return JSON.stringify(raw).slice(1, -1);
      }
      return raw;
    });
  }

  function buildWeComPayload(wecomConfig, payloadVars) {
    const msgType = ["markdown", "text", "raw_json"].includes(wecomConfig?.msgType)
      ? wecomConfig.msgType
      : "markdown";
    const templateText =
      typeof wecomConfig?.template === "string" && wecomConfig.template.trim()
        ? wecomConfig.template
        : WECOM_TEMPLATES[msgType];

    const maxReplyChars = Math.max(100, Number(wecomConfig?.maxReplyChars) || 800);
    const rawReply = String(payloadVars?.reply || "").trim();
    const clippedReply = rawReply.length > maxReplyChars
      ? "...(前文已省略)...\n" + rawReply.slice(-maxReplyChars)
      : rawReply;

    const vars = {
      site: payloadVars?.site || "AI",
      reason: payloadVars?.reason || "无法继续推进，需人工处理",
      reply: clippedReply || "(无回复内容)",
      title: payloadVars?.title || "当前对话",
      url: payloadVars?.url || "",
      turns: payloadVars?.turns || "0/10",
      trigger: payloadVars?.trigger || "STOP",
      time: payloadVars?.time || formatNow()
    };

    if (msgType === "raw_json") {
      const renderedJson = renderTemplate(templateText, vars, true);
      try {
        return { ok: true, body: JSON.parse(renderedJson) };
      } catch (err) {
        return { ok: false, error: "自定义 JSON 模板格式错误: " + err.message };
      }
    }

    if (msgType === "text") {
      const content = truncateUtf8Bytes(renderTemplate(templateText, vars, false), 2000);
      const mentioned = String(wecomConfig?.mentionedList || "")
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        ok: true,
        body: {
          msgtype: "text",
          text: {
            content,
            ...(mentioned.length ? { mentioned_list: mentioned } : {})
          }
        }
      };
    }

    const content = truncateUtf8Bytes(renderTemplate(templateText, vars, false), 4000);
    return {
      ok: true,
      body: {
        msgtype: "markdown",
        markdown: { content }
      }
    };
  }

  async function sendWeComWebhook(wecomConfig, payloadVars) {
    const url = (wecomConfig?.webhookUrl || "").trim();
    if (!url) {
      return { ok: false, error: "请先填写企业微信机器人 Webhook URL" };
    }
    if (!/^https?:\/\//i.test(url)) {
      return { ok: false, error: "Webhook URL 必须以 https:// 或 http:// 开头" };
    }

    const built = buildWeComPayload(wecomConfig, payloadVars);
    if (!built.ok) {
      return built;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(built.body),
        signal: controller.signal
      });
      const text = await resp.text();
      let parsed = null;
      try { parsed = JSON.parse(text); } catch (_) {}

      if (!resp.ok) {
        return { ok: false, error: `HTTP ${resp.status}: ${text.slice(0, 180)}` };
      }
      if (parsed && typeof parsed.errcode === "number" && parsed.errcode !== 0) {
        return { ok: false, error: `企微返回错误(${parsed.errcode}): ${parsed.errmsg || text}` };
      }
      return { ok: true, response: parsed || text };
    } catch (err) {
      return {
        ok: false,
        error: err.name === "AbortError" ? "Webhook 推送超时（15秒）" : String(err.message || err)
      };
    } finally {
      clearTimeout(timer);
    }
  }

  root.AIPilotShared = {
    WECOM_TEMPLATES,
    DEFAULT_SITES,
    DEFAULT_CONFIG,
    clone,
    mergeConfigWithDefaults,
    renderTemplate,
    buildWeComPayload,
    sendWeComWebhook
  };
})(globalThis);
