const {
  WECOM_TEMPLATES,
  DEFAULT_SITES,
  DEFAULT_CONFIG,
  clone,
  mergeConfigWithDefaults,
  sendWeComWebhook
} = globalThis.AIPilotShared;

let config = clone(DEFAULT_CONFIG);
let activeSiteTab = "gemini";

function linesToArray(text) {
  return text.split("\n").map((s) => s.trim()).filter(Boolean);
}

function arrayToLines(arr) {
  return (arr || []).join("\n");
}

function escapeAttr(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function renderRules() {
  const container = document.getElementById("rulesList");
  container.innerHTML = "";
  (config.rules || []).forEach((rule, idx) => {
    const div = document.createElement("div");
    div.className = "rule-card";
    div.innerHTML = `
      <div class="rule-top">
        <label><input type="checkbox" data-field="enabled" ${rule.enabled ? "checked" : ""} /> 启用</label>
        <input type="text" data-field="name" value="${escapeAttr(rule.name)}" placeholder="规则名称" />
        <select data-field="matchType" style="width: 130px;">
          <option value="regex" ${rule.matchType === "regex" ? "selected" : ""}>正则匹配</option>
          <option value="contains" ${rule.matchType === "contains" ? "selected" : ""}>关键词包含</option>
        </select>
        <button type="button" class="btn danger" data-delete="${idx}">删除</button>
      </div>
      <div class="grid-2">
        <div class="field" style="margin-bottom:0;">
          <label>匹配条件（正则或关键词）</label>
          <input type="text" data-field="pattern" value="${escapeAttr(rule.pattern)}" placeholder="例如：受单轮工具调用次数上限中断|请输入继续" />
        </div>
        <div class="field" style="margin-bottom:0;">
          <label>命中后自动发送内容</label>
          <input type="text" data-field="replyText" value="${escapeAttr(rule.replyText)}" placeholder="例如：继续" />
        </div>
      </div>
    `;

    div.querySelectorAll("[data-field]").forEach((el) => {
      el.addEventListener("change", () => {
        const field = el.getAttribute("data-field");
        config.rules[idx][field] = el.type === "checkbox" ? el.checked : el.value;
      });
    });

    div.querySelector("[data-delete]").addEventListener("click", () => {
      config.rules.splice(idx, 1);
      renderRules();
    });

    container.appendChild(div);
  });
}

function loadSiteSelectorsToForm(siteKey) {
  const fallback = DEFAULT_SITES[siteKey] || DEFAULT_SITES.gemini;
  const sels = config.sites?.[siteKey] || fallback;
  document.getElementById("selResponse").value = arrayToLines(
    sels.responseContainers?.length ? sels.responseContainers : fallback.responseContainers
  );
  document.getElementById("selInput").value = arrayToLines(
    sels.inputBox?.length ? sels.inputBox : fallback.inputBox
  );
  document.getElementById("selSend").value = arrayToLines(
    sels.sendButton?.length ? sels.sendButton : fallback.sendButton
  );
  document.getElementById("selStop").value = arrayToLines(
    sels.stopButton?.length ? sels.stopButton : fallback.stopButton
  );
}

function saveSiteSelectorsFromForm(siteKey) {
  config.sites = config.sites || clone(DEFAULT_SITES);
  const fallback = DEFAULT_SITES[siteKey] || DEFAULT_SITES.gemini;
  const r = linesToArray(document.getElementById("selResponse").value);
  const i = linesToArray(document.getElementById("selInput").value);
  const s = linesToArray(document.getElementById("selSend").value);
  const st = linesToArray(document.getElementById("selStop").value);
  config.sites[siteKey] = {
    responseContainers: r.length ? r : clone(fallback.responseContainers),
    inputBox: i.length ? i : clone(fallback.inputBox),
    sendButton: s.length ? s : clone(fallback.sendButton),
    stopButton: st.length ? st : clone(fallback.stopButton)
  };
}

function populateForm() {
  document.getElementById("enabled").checked = !!config.enabled;
  document.getElementById("showHud").checked = !!config.showHud;
  document.getElementById("notifyOnStop").checked = !!config.notifyOnStop;
  document.getElementById("replyMode").value = config.replyMode || "rules_then_llm";
  document.getElementById("maxAutoTurns").value = config.maxAutoTurns ?? 10;
  document.getElementById("stableMs").value = config.stableMs ?? 1800;
  document.getElementById("cooldownMs").value = config.cooldownMs ?? 3000;
  document.getElementById("pollIntervalMs").value = config.pollIntervalMs ?? 1200;

  document.getElementById("autoClickEnabled").checked = !!config.autoClickEnabled;
  document.getElementById("clickButtonTexts").value = arrayToLines(config.clickButtonTexts);

  document.getElementById("llmEnabled").checked = !!config.llm?.enabled;
  document.getElementById("llmApiUrl").value = config.llm?.apiUrl || "";
  document.getElementById("llmModel").value = config.llm?.model || "";
  document.getElementById("llmApiKey").value = config.llm?.apiKey || "";
  document.getElementById("llmMaxChars").value = config.llm?.maxInputChars ?? 3500;
  document.getElementById("llmSystemPrompt").value = config.llm?.systemPrompt || "";

  const msgType = config.wecom?.msgType || "markdown";
  document.getElementById("wecomEnabled").checked = !!config.wecom?.enabled;
  document.getElementById("wecomWebhookUrl").value = config.wecom?.webhookUrl || "";
  document.getElementById("wecomMsgType").value = msgType;
  document.getElementById("wecomMaxReplyChars").value = config.wecom?.maxReplyChars ?? 800;
  document.getElementById("wecomMentionedList").value = config.wecom?.mentionedList || "";
  document.getElementById("wecomOnMaxTurns").checked = !!config.wecom?.notifyOnMaxTurns;
  document.getElementById("wecomOnLlmError").checked = !!config.wecom?.notifyOnLlmError;
  document.getElementById("wecomOnSendFailed").checked = !!config.wecom?.notifyOnSendFailed;
  document.getElementById("wecomOnNoRuleMatch").checked = !!config.wecom?.notifyOnNoRuleMatch;
  document.getElementById("wecomTemplate").value =
    (config.wecom?.template && config.wecom.template.trim())
      ? config.wecom.template
      : WECOM_TEMPLATES[msgType];

  loadSiteSelectorsToForm(activeSiteTab);
  renderRules();
}

function collectForm() {
  config.enabled = document.getElementById("enabled").checked;
  config.showHud = document.getElementById("showHud").checked;
  config.notifyOnStop = document.getElementById("notifyOnStop").checked;
  config.replyMode = document.getElementById("replyMode").value;
  config.maxAutoTurns = Math.max(1, Number(document.getElementById("maxAutoTurns").value) || 10);
  config.stableMs = Math.max(500, Number(document.getElementById("stableMs").value) || 1800);
  config.cooldownMs = Math.max(1000, Number(document.getElementById("cooldownMs").value) || 3000);
  config.pollIntervalMs = Math.max(500, Number(document.getElementById("pollIntervalMs").value) || 1200);

  config.autoClickEnabled = document.getElementById("autoClickEnabled").checked;
  config.clickButtonTexts = linesToArray(document.getElementById("clickButtonTexts").value);

  config.llm = {
    ...config.llm,
    enabled: document.getElementById("llmEnabled").checked,
    apiUrl: document.getElementById("llmApiUrl").value.trim(),
    model: document.getElementById("llmModel").value.trim(),
    apiKey: document.getElementById("llmApiKey").value.trim(),
    maxInputChars: Math.max(500, Number(document.getElementById("llmMaxChars").value) || 3500),
    systemPrompt: document.getElementById("llmSystemPrompt").value
  };

  const msgType = document.getElementById("wecomMsgType").value;
  const tplVal = document.getElementById("wecomTemplate").value;
  config.wecom = {
    ...config.wecom,
    enabled: document.getElementById("wecomEnabled").checked,
    webhookUrl: document.getElementById("wecomWebhookUrl").value.trim(),
    msgType,
    maxReplyChars: Math.max(100, Number(document.getElementById("wecomMaxReplyChars").value) || 800),
    mentionedList: document.getElementById("wecomMentionedList").value.trim(),
    notifyOnMaxTurns: document.getElementById("wecomOnMaxTurns").checked,
    notifyOnLlmError: document.getElementById("wecomOnLlmError").checked,
    notifyOnSendFailed: document.getElementById("wecomOnSendFailed").checked,
    notifyOnNoRuleMatch: document.getElementById("wecomOnNoRuleMatch").checked,
    template: tplVal.trim() ? tplVal : WECOM_TEMPLATES[msgType]
  };

  saveSiteSelectorsFromForm(activeSiteTab);
}

async function init() {
  const { config: stored } = await chrome.storage.local.get("config");
  config = mergeConfigWithDefaults(stored);
  populateForm();
}

document.querySelectorAll("[data-site-tab]").forEach((btn) => {
  btn.addEventListener("click", () => {
    saveSiteSelectorsFromForm(activeSiteTab);
    activeSiteTab = btn.getAttribute("data-site-tab");
    document.querySelectorAll("[data-site-tab]").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    loadSiteSelectorsToForm(activeSiteTab);
  });
});

document.getElementById("resetSiteSelectorsBtn").addEventListener("click", () => {
  config.sites[activeSiteTab] = clone(DEFAULT_SITES[activeSiteTab]);
  loadSiteSelectorsToForm(activeSiteTab);
});

document.getElementById("wecomMsgType").addEventListener("change", (e) => {
  const nextType = e.target.value;
  const tplEl = document.getElementById("wecomTemplate");
  const cur = tplEl.value.trim();
  const isDefaultTemplate = !cur || Object.values(WECOM_TEMPLATES).some((t) => t.trim() === cur);
  if (isDefaultTemplate) {
    tplEl.value = WECOM_TEMPLATES[nextType];
  }
});

document.getElementById("fillWecomTemplateBtn").addEventListener("click", () => {
  const msgType = document.getElementById("wecomMsgType").value;
  document.getElementById("wecomTemplate").value = WECOM_TEMPLATES[msgType];
});

document.getElementById("varChips").addEventListener("click", (e) => {
  const token = e.target?.getAttribute?.("data-var");
  if (!token) return;
  const textarea = document.getElementById("wecomTemplate");
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  textarea.value = textarea.value.slice(0, start) + token + textarea.value.slice(end);
  textarea.focus();
  textarea.selectionStart = textarea.selectionEnd = start + token.length;
});

document.getElementById("addRuleBtn").addEventListener("click", () => {
  config.rules = config.rules || [];
  config.rules.push({
    id: "rule_" + Date.now(),
    name: "新规则",
    enabled: true,
    matchType: "regex",
    pattern: "",
    replyText: "继续"
  });
  renderRules();
});

document.getElementById("saveBtn").addEventListener("click", async () => {
  collectForm();
  await chrome.storage.local.set({ config });
  const status = document.getElementById("saveStatus");
  status.textContent = "已保存并实时生效";
  setTimeout(() => { status.textContent = ""; }, 2500);
});

document.getElementById("resetDefaultBtn").addEventListener("click", async () => {
  if (!confirm("确定要恢复所有默认配置吗？")) return;
  config = clone(DEFAULT_CONFIG);
  await chrome.storage.local.set({ config });
  populateForm();
});

document.getElementById("testLlmBtn").addEventListener("click", async () => {
  collectForm();
  const out = document.getElementById("llmTestResult");
  out.className = "hint";
  out.textContent = "测试请求中...";
  try {
    const res = await chrome.runtime.sendMessage({
      type: "LLM_DECIDE",
      llmConfig: config.llm,
      latestResponseText: "受单轮工具调用次数上限中断，下一轮将继续推进剩余文件整理，请输入“继续”。"
    });
    if (res?.ok) {
      out.className = "status-ok";
      out.textContent = `成功 -> action=${res.decision.action}, reply="${res.decision.reply_text}", reason="${res.decision.reason}"`;
    } else {
      out.className = "status-err";
      out.textContent = `失败 -> ${res?.error || "后台服务未响应，请先在 chrome://extensions/ 刷新扩展"}`;
    }
  } catch (err) {
    out.className = "status-err";
    out.textContent = `失败 -> ${err.message}`;
  }
});

document.getElementById("testWecomBtn").addEventListener("click", async () => {
  collectForm();
  const out = document.getElementById("wecomTestResult");
  out.className = "hint";
  out.textContent = "正在推送测试消息...";
  let res = null;
  try {
    res = await chrome.runtime.sendMessage({
      type: "WECOM_PUSH",
      logResult: false,
      wecomConfig: config.wecom,
      payloadVars: {
        site: "Gemini / ChatGPT",
        trigger: "TEST",
        reason: "测试推送：检测到需要人工决策的步骤",
        reply: "已完成前两步分析，接下来需要你确认是否覆盖生产环境配置后再继续。",
        title: "自动化任务测试会话",
        url: "https://gemini.google.com/",
        turns: "2/10"
      }
    });
  } catch (_) {}
  if (!res) {
    res = await sendWeComWebhook(config.wecom, {
      site: "Gemini / ChatGPT",
      trigger: "TEST",
      reason: "测试推送：检测到需要人工决策的步骤",
      reply: "已完成前两步分析，接下来需要你确认是否覆盖生产环境配置后再继续。",
      title: "自动化任务测试会话",
      url: "https://gemini.google.com/",
      turns: "2/10"
    });
  }
  if (res?.ok) {
    out.className = "status-ok";
    out.textContent = "推送成功，请在企业微信群中查收。";
  } else {
    out.className = "status-err";
    out.textContent = `推送失败 -> ${res?.error || "未知错误"}`;
  }
});

init();
