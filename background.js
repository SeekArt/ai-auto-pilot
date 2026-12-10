importScripts("defaults.js");

const {
  DEFAULT_CONFIG,
  clone,
  mergeConfigWithDefaults,
  sendWeComWebhook
} = globalThis.AIPilotShared;

let logQueue = Promise.resolve();

async function getConfig() {
  const { config } = await chrome.storage.local.get("config");
  return mergeConfigWithDefaults(config);
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(["config", "logs"]);
  const merged = mergeConfigWithDefaults(existing.config);
  await chrome.storage.local.set({ config: merged });
  if (!existing.logs) {
    await chrome.storage.local.set({ logs: [] });
  }
});

function appendLog(entry) {
  logQueue = logQueue.then(async () => {
    const { logs = [] } = await chrome.storage.local.get("logs");
    const next = [
      {
        time: new Date().toLocaleTimeString("zh-CN", { hour12: false }),
        ...entry
      },
      ...logs
    ].slice(0, 50);
    await chrome.storage.local.set({ logs: next });
  }).catch(() => {});
  return logQueue;
}

function extractJsonObject(rawText) {
  if (!rawText) throw new Error("决策模型返回内容为空");
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    const match = trimmed.match(/\{[\s\S]*\}/);
    if (match) {
      return JSON.parse(match[0]);
    }
    throw new Error("无法从模型输出解析 JSON: " + trimmed.slice(0, 120));
  }
}

async function callDecisionLLM(llmConfig, latestResponseText) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), llmConfig.timeoutMs || 25000);

  const maxChars = Math.max(500, Number(llmConfig.maxInputChars) || 3500);
  const snippet = latestResponseText.length > maxChars
    ? "...(前文已省略)...\n" + latestResponseText.slice(-maxChars)
    : latestResponseText;

  const headers = {
    "Content-Type": "application/json"
  };
  if (llmConfig.apiKey && llmConfig.apiKey.trim()) {
    headers["Authorization"] = `Bearer ${llmConfig.apiKey.trim()}`;
  }

  const body = {
    model: llmConfig.model,
    temperature: Number(llmConfig.temperature ?? 0.1),
    messages: [
      { role: "system", content: llmConfig.systemPrompt },
      {
        role: "user",
        content: `以下是 AI 最新一条回复：\n\n---\n${snippet}\n---\n\n请返回 JSON 决策结果。`
      }
    ]
  };

  try {
    const resp = await fetch(llmConfig.apiUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => "");
      throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 200)}`);
    }

    const data = await resp.json();
    const content = data?.choices?.[0]?.message?.content;
    const parsed = extractJsonObject(content);
    const action = ["reply", "stop", "wait"].includes(parsed.action) ? parsed.action : "stop";
    return {
      ok: true,
      decision: {
        action,
        reply_text: typeof parsed.reply_text === "string" ? parsed.reply_text.trim() : "",
        reason: typeof parsed.reason === "string" ? parsed.reason.trim() : ""
      }
    };
  } catch (err) {
    return {
      ok: false,
      error: err.name === "AbortError" ? "决策模型请求超时" : String(err.message || err)
    };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "GET_CONFIG") {
    getConfig().then((config) => sendResponse({ config }));
    return true;
  }

  if (message.type === "GET_DEFAULT_CONFIG") {
    sendResponse({ config: clone(DEFAULT_CONFIG) });
    return false;
  }

  if (message.type === "OPEN_OPTIONS") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "APPEND_LOG") {
    appendLog(message.entry).then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message.type === "NOTIFY") {
    try {
      chrome.notifications.create({
        type: "basic",
        iconUrl: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        title: message.title || "AI Auto-Pilot",
        message: message.body || ""
      }, () => { void chrome.runtime.lastError; });
    } catch (_) {}
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === "LLM_DECIDE") {
    callDecisionLLM(message.llmConfig, message.latestResponseText).then(sendResponse);
    return true;
  }

  if (message.type === "WECOM_PUSH") {
    (async () => {
      try {
        const freshCfg = await getConfig();
        const wecomCfg = message.wecomConfig?.webhookUrl
          ? { ...freshCfg.wecom, ...message.wecomConfig }
          : freshCfg.wecom;
        const res = await sendWeComWebhook(wecomCfg, message.payloadVars || {});
        if (message.logResult !== false) {
          const sitePrefix = message.payloadVars?.site ? `[${message.payloadVars.site}] ` : "";
          await appendLog({
            level: res.ok ? "info" : "error",
            action: res.ok ? "WECOM_PUSH" : "WECOM_ERROR",
            detail: res.ok
              ? `${sitePrefix}企微推送成功（${message.payloadVars?.trigger || "STOP"}）`
              : `${sitePrefix}企微推送失败: ${res.error}`
          });
        }
        sendResponse(res);
      } catch (err) {
        const msg = String(err?.message || err);
        if (message.logResult !== false) {
          await appendLog({
            level: "error",
            action: "WECOM_ERROR",
            detail: `企微推送异常: ${msg}`
          });
        }
        sendResponse({ ok: false, error: msg });
      }
    })();
    return true;
  }

  return false;
});
