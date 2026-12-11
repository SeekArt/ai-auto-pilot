(() => {
  if (window.__AI_AUTOPILOT_LOADED__) return;
  window.__AI_AUTOPILOT_LOADED__ = true;

  const { mergeConfigWithDefaults } = globalThis.AIPilotShared;

  function detectSite() {
    const host = location.hostname.toLowerCase();
    if (host.includes("chatgpt.com") || host.includes("openai.com")) {
      return { key: "chatgpt", label: "ChatGPT" };
    }
    return { key: "gemini", label: "Gemini" };
  }

  const SITE = detectSite();

  let config = null;
  const SCRIPT_VERSION = chrome.runtime.getManifest().version;

  let state = {
    scriptVersion: SCRIPT_VERSION,
    siteKey: SITE.key,
    siteLabel: SITE.label,
    autoTurns: 0,
    maxTurnsNotified: false,
    lastActionAt: 0,
    lastButtonClickAt: 0,
    lastHandledSignature: "",
    observedText: "",
    observedSince: 0,
    inFlight: false,
    drawerOpen: false,
    statusText: "初始化中...",
    statusKind: "active"
  };

  let rootEl = null;
  let hudEl = null;
  let drawerEl = null;
  let pollTimer = null;
  let contextInvalidated = false;

  function isContextAlive() {
    try {
      return !contextInvalidated && !!(chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function handleContextInvalidated() {
    if (contextInvalidated) return;
    contextInvalidated = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (hudEl) {
      hudEl.classList.remove("active", "paused", "thinking");
      hudEl.classList.add("stopped");
      const statusNode = hudEl.querySelector(".gap-status");
      if (statusNode) statusNode.textContent = "插件已更新，请刷新页面";
    }
  }

  function safeSendMessage(message) {
    if (!isContextAlive()) {
      handleContextInvalidated();
      return Promise.resolve(null);
    }
    try {
      return chrome.runtime.sendMessage(message).catch((err) => {
        if (/Extension context invalidated/i.test(String(err?.message || err))) {
          handleContextInvalidated();
        }
        return null;
      });
    } catch (err) {
      if (/Extension context invalidated/i.test(String(err?.message || err))) {
        handleContextInvalidated();
      }
      return Promise.resolve(null);
    }
  }

  function getSiteSelectors() {
    return config?.sites?.[SITE.key] || {};
  }

  function simpleHash(str) {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash) ^ str.charCodeAt(i);
    }
    return (hash >>> 0).toString(36) + "_" + str.length;
  }

  async function logEvent(level, action, detail) {
    const entry = { level, action, detail: `[${SITE.label}] ${detail}` };
    try {
      const res = await chrome.runtime.sendMessage({ type: "APPEND_LOG", entry });
      if (res?.ok) return;
    } catch (_) {}
    // 兜底直接写入本地日志，确保绝不丢日志
    try {
      const { logs = [] } = await chrome.storage.local.get("logs");
      const next = [
        { time: new Date().toLocaleTimeString("zh-CN", { hour12: false }), ...entry },
        ...logs
      ].slice(0, 50);
      await chrome.storage.local.set({ logs: next });
    } catch (_) {}
  }

  function queryDeepAll(selector, root = document) {
    const results = [];
    const visit = (node) => {
      if (!node || !node.querySelectorAll) return;
      try {
        results.push(...node.querySelectorAll(selector));
      } catch (_) {}
      const all = node.querySelectorAll("*");
      for (const el of all) {
        if (el.shadowRoot) visit(el.shadowRoot);
      }
    };
    visit(root);
    return results;
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findFirstVisibleWithMeta(selectors) {
    for (const sel of selectors || []) {
      const nodes = queryDeepAll(sel);
      for (const node of nodes) {
        if (isVisible(node)) return { el: node, selector: sel };
      }
    }
    return { el: null, selector: "" };
  }

  function findFirstVisible(selectors) {
    return findFirstVisibleWithMeta(selectors).el;
  }

  function isGenerating() {
    const stopSelectors = getSiteSelectors().stopButton || [];
    if (findFirstVisible(stopSelectors)) return true;

    const buttons = queryDeepAll("button");
    for (const btn of buttons) {
      if (!isVisible(btn)) continue;
      const label = (btn.getAttribute("aria-label") || btn.innerText || "").trim();
      if (/^(停止回答|停止生成|Stop response|Stop generating|Stop streaming)$/i.test(label)) {
        return true;
      }
    }
    return false;
  }

  function isUserTurnNode(el) {
    if (!el) return false;
    if (el.getAttribute?.("data-message-author-role") === "user") return true;
    if (el.getAttribute?.("data-turn") === "user") return true;
    if (el.closest?.("[data-message-author-role='user'], [data-turn='user']")) return true;
    if (el.querySelector?.("[data-message-author-role='user']") && !el.querySelector?.("[data-message-author-role='assistant']")) {
      return true;
    }
    return false;
  }

  function getVisiblePageErrorText() {
    const errSelectors = [
      "[role='alert']",
      ".text-token-text-error",
      "div[class*='border-red']",
      "div[class*='text-red']"
    ];
    for (const sel of errSelectors) {
      const nodes = queryDeepAll(sel).filter(isVisible);
      for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        if (node.closest("#gemini-autopilot-root")) continue;
        const txt = (node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
        if (txt && txt.length >= 4 && txt.length <= 240 && /(超时|重试|出错|错误|failed|error|retry|timed out|something went wrong)/i.test(txt)) {
          return txt;
        }
      }
    }
    return "";
  }

  function getLatestResponseInfo() {
    const selectors = getSiteSelectors().responseContainers || [];
    const pageError = getVisiblePageErrorText();
    for (const sel of selectors) {
      const nodes = queryDeepAll(sel).filter((el) => isVisible(el) && !el.closest("#gemini-autopilot-root") && !isUserTurnNode(el));
      if (nodes.length > 0) {
        const last = nodes[nodes.length - 1];
        const baseText = (last.innerText || last.textContent || "").trim();
        if (baseText) {
          const fullText = pageError && !baseText.includes(pageError)
            ? `${baseText}\n\n[页面错误提示] ${pageError}`
            : baseText;
          return { text: fullText, count: nodes.length, el: last, selector: sel };
        }
      }
    }
    if (pageError) {
      return { text: `[页面错误提示] ${pageError}`, count: 1, el: null, selector: "[role='alert']" };
    }
    return { text: "", count: 0, el: null, selector: "" };
  }

  function sendMessageWithTimeout(message, timeoutMs = 50000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          reject(new Error(`后台消息通信超时（>${Math.round(timeoutMs / 1000)}s），可能是后台 Worker 被浏览器回收或模型响应过慢`));
        }
      }, timeoutMs);

      chrome.runtime.sendMessage(message).then((res) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(res);
        }
      }).catch((err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      });
    });
  }

  function findAllowButton() {
    const targets = (config?.clickButtonTexts || [])
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (targets.length === 0) return null;

    const candidates = queryDeepAll("button, [role='button']");
    for (const btn of candidates) {
      if (!isVisible(btn) || btn.disabled || btn.getAttribute("aria-disabled") === "true") {
        continue;
      }
      if (btn.closest("#gemini-autopilot-root")) continue;

      const text = (btn.innerText || btn.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
      const aria = (btn.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().toLowerCase();

      const matched = targets.find((t) => text === t || aria === t || text.includes(t));
      if (matched) {
        return { btn, label: btn.innerText?.trim() || matched };
      }
    }
    return null;
  }

  function getDiagnostics() {
    const sels = getSiteSelectors();
    const resp = getLatestResponseInfo();
    const input = findFirstVisibleWithMeta(sels.inputBox);
    const send = findFirstVisibleWithMeta(sels.sendButton);
    const generating = isGenerating();
    const allow = findAllowButton();

    return {
      siteKey: SITE.key,
      siteLabel: SITE.label,
      responseFound: !!resp.el,
      responseCount: resp.count,
      responseSelector: resp.selector,
      responsePreview: resp.text ? resp.text.slice(-120) : "",
      inputFound: !!input.el,
      inputSelector: input.selector,
      sendFound: !!send.el,
      sendSelector: send.selector,
      sendDisabled: !!(send.el && (send.el.disabled || send.el.getAttribute("aria-disabled") === "true")),
      generating,
      allowFound: !!allow,
      allowLabel: allow ? allow.label : ""
    };
  }

  function highlightDetectedElements() {
    const sels = getSiteSelectors();
    const resp = getLatestResponseInfo();
    const input = findFirstVisible(sels.inputBox);
    const send = findFirstVisible(sels.sendButton);
    const targets = [resp.el, input, send].filter(Boolean);

    targets.forEach((el) => el.classList.add("gap-highlight-outline"));
    setTimeout(() => {
      targets.forEach((el) => el.classList.remove("gap-highlight-outline"));
    }, 3000);
    return targets.length;
  }

  async function triggerStopNotification(trigger, reason, latestReplyText) {
    // 每次触发停止通知时都读取最新存储配置，避免旧标签页持有过期的 wecom 开关状态
    try {
      const stored = await chrome.storage.local.get("config");
      if (stored?.config) {
        config = mergeConfigWithDefaults(stored.config);
      }
    } catch (_) {}

    if (config?.notifyOnStop) {
      chrome.runtime.sendMessage({
        type: "NOTIFY",
        title: `${SITE.label} Auto-Pilot 已停止`,
        body: reason || "当前状态无法自动推进，请查看页面。"
      }).catch(() => {});
    }

    const wecom = config?.wecom;
    if (!wecom?.enabled) {
      await logEvent("info", "WECOM_SKIP", `企微推送：未执行（未开启企微推送开关，触发=${trigger}）`);
      return { ok: false, skipped: true };
    }
    if (!wecom?.webhookUrl || !wecom.webhookUrl.trim()) {
      await logEvent("error", "WECOM_SKIP", `企微推送：未执行（未填写 Webhook URL，触发=${trigger}）`);
      return { ok: false, skipped: true };
    }

    if (trigger === "MAX_TURNS" && !wecom.notifyOnMaxTurns) {
      await logEvent("info", "WECOM_SKIP", "企微推送：未执行（设置中未勾选“达到最大自动轮数上限”）");
      return { ok: false, skipped: true };
    }
    if (trigger === "LLM_ERROR" && !wecom.notifyOnLlmError) {
      await logEvent("info", "WECOM_SKIP", "企微推送：未执行（设置中未勾选“决策模型调用失败”）");
      return { ok: false, skipped: true };
    }
    if (trigger === "SEND_FAILED" && !wecom.notifyOnSendFailed) {
      await logEvent("info", "WECOM_SKIP", "企微推送：未执行（设置中未勾选“找不到输入框发送失败”）");
      return { ok: false, skipped: true };
    }
    if (trigger === "NO_RULE_MATCH" && !wecom.notifyOnNoRuleMatch) {
      return { ok: false, skipped: true };
    }

    try {
      const res = await chrome.runtime.sendMessage({
        type: "WECOM_PUSH",
        logResult: false,
        wecomConfig: wecom,
        payloadVars: {
          site: SITE.label,
          trigger,
          reason,
          reply: latestReplyText || "",
          title: document.title || SITE.label,
          url: location.href,
          turns: `${state.autoTurns}/${config?.maxAutoTurns ?? 10}`
        }
      });
      if (!res) {
        await logEvent("error", "WECOM_ERROR", `企微推送：已触发 -> 失败（后台未响应，触发=${trigger}）`);
        return { ok: false, error: "后台未响应" };
      }
      if (res.ok) {
        await logEvent("info", "WECOM_PUSH", `企微推送：已执行 -> 成功（触发=${trigger}）`);
      } else {
        await logEvent("error", "WECOM_ERROR", `企微推送：已执行 -> 失败（${res.error || "未知错误"}）`);
      }
      return res;
    } catch (err) {
      const msg = String(err?.message || err);
      await logEvent("error", "WECOM_ERROR", `企微推送：已触发 -> 异常（${msg}）`);
      return { ok: false, error: msg };
    }
  }

  function tryAutoClickButtons() {
    if (!config?.autoClickEnabled) return false;
    const now = Date.now();
    if (now - state.lastButtonClickAt < 1500) return false;

    const found = findAllowButton();
    if (found) {
      found.btn.click();
      state.lastButtonClickAt = now;
      updateHud(`已自动点击: ${found.label}`, "active");
      logEvent("info", "AUTO_CLICK", `点击按钮「${found.label}」`);
      return true;
    }
    return false;
  }

  function matchRules(responseText) {
    const rules = config?.rules || [];
    for (const rule of rules) {
      if (!rule.enabled || !rule.pattern || !rule.replyText) continue;
      try {
        let hit = false;
        if (rule.matchType === "regex") {
          const re = new RegExp(rule.pattern, "i");
          hit = re.test(responseText);
        } else {
          hit = responseText.toLowerCase().includes(rule.pattern.toLowerCase());
        }
        if (hit) return rule;
      } catch (err) {
        logEvent("error", "RULE_ERROR", `规则「${rule.name}」正则无效: ${err.message}`);
      }
    }
    return null;
  }

  async function sendReplyText(replyText) {
    const sels = getSiteSelectors();
    const inputEl = findFirstVisible(sels.inputBox);
    if (!inputEl) {
      logEvent("error", "SEND_FAILED", "未找到输入框，请在设置中检查选择器");
      return false;
    }

    inputEl.focus();

    if (inputEl.tagName === "TEXTAREA" || inputEl.tagName === "INPUT") {
      const proto = inputEl.tagName === "TEXTAREA"
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) {
        setter.call(inputEl, replyText);
      } else {
        inputEl.value = replyText;
      }
      inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      try {
        const sel = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(inputEl);
        sel.removeAllRanges();
        sel.addRange(range);
        document.execCommand("delete", false, null);
      } catch (_) {
        inputEl.textContent = "";
      }

      let inserted = false;
      try {
        inserted = document.execCommand("insertText", false, replyText);
      } catch (_) {
        inserted = false;
      }

      if (!inserted || !(inputEl.innerText || "").includes(replyText)) {
        inputEl.textContent = replyText;
        inputEl.dispatchEvent(new InputEvent("input", {
          bubbles: true,
          cancelable: true,
          inputType: "insertText",
          data: replyText
        }));
      }
    }

    await new Promise((r) => setTimeout(r, 300));

    const sendBtn = findFirstVisible(sels.sendButton);
    if (sendBtn && !sendBtn.disabled && sendBtn.getAttribute("aria-disabled") !== "true") {
      sendBtn.click();
      return true;
    }

    inputEl.dispatchEvent(new KeyboardEvent("keydown", {
      key: "Enter",
      code: "Enter",
      keyCode: 13,
      which: 13,
      bubbles: true
    }));
    return true;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function renderDrawer() {
    if (!drawerEl) return;
    drawerEl.classList.toggle("hidden", !state.drawerOpen);
    if (!state.drawerOpen) return;

    const d = getDiagnostics();
    const sendText = d.sendFound
      ? (d.sendDisabled ? `<span class="gap-badge-warn">已识别(当前禁用)</span>` : `<span class="gap-badge-ok">✓ 已识别</span>`)
      : `<span class="gap-badge-warn">未显示(空输入时正常)</span>`;

    drawerEl.innerHTML = `
      <div class="gap-drawer-title">
        <span>${escapeHtml(SITE.label)} 实时 DOM 诊断 (v${escapeHtml(SCRIPT_VERSION)})</span>
        <span style="font-weight:400;color:#94a3b8;font-size:11px;">${config?.wecom?.enabled ? "企微推送已开" : "企微推送未开"}</span>
      </div>
      <div class="gap-diag-row">
        <span>输入框</span>
        ${d.inputFound ? `<span class="gap-badge-ok">✓ 已锁定</span>` : `<span class="gap-badge-err">✗ 未找到</span>`}
      </div>
      <div class="gap-diag-row">
        <span>发送按钮</span>
        ${sendText}
      </div>
      <div class="gap-diag-row">
        <span>回复区域</span>
        ${d.responseFound ? `<span class="gap-badge-ok">✓ 已捕获 ${d.responseCount} 条</span>` : `<span class="gap-badge-warn">暂无回复或未匹配</span>`}
      </div>
      <div class="gap-diag-row">
        <span>生成状态</span>
        <span>${d.generating ? "⏳ AI 输出中" : "✅ 空闲待命"}</span>
      </div>
      <div class="gap-diag-row">
        <span>快捷按钮</span>
        <span>${d.allowFound ? `<span class="gap-badge-ok">检测到「${escapeHtml(d.allowLabel)}」</span>` : "无"}</span>
      </div>
      <div class="gap-preview">${d.responsePreview ? "最新回复末尾：" + escapeHtml(d.responsePreview) : "尚未捕获到回复文本"}</div>
      <div class="gap-drawer-actions">
        <button type="button" data-gap-action="highlight">高亮定位元素</button>
        <button type="button" data-gap-action="test-wecom">测试企微推送</button>
        <button type="button" data-gap-action="open-options">完整设置</button>
      </div>
    `;
  }

  function ensureHud() {
    if (!rootEl) {
      rootEl = document.createElement("div");
      rootEl.id = "gemini-autopilot-root";

      drawerEl = document.createElement("div");
      drawerEl.id = "gemini-autopilot-drawer";
      drawerEl.className = "hidden";

      hudEl = document.createElement("div");
      hudEl.id = "gemini-autopilot-hud";
      hudEl.innerHTML = `
        <span class="gap-dot"></span>
        <span class="gap-site-tag">${escapeHtml(SITE.label)}</span>
        <span class="gap-status">监听中</span>
        <span class="gap-dom-pill" data-gap-action="drawer" title="点击展开 DOM 识别诊断详情">诊断</span>
        <span class="gap-count">0/10</span>
        <button type="button" data-gap-action="toggle">暂停</button>
        <button type="button" data-gap-action="reset" title="重置连续自动回复计数">重置</button>
        <button type="button" data-gap-action="open-options" title="打开规则、模型与企微配置页">设置</button>
      `;

      rootEl.appendChild(drawerEl);
      rootEl.appendChild(hudEl);

      rootEl.addEventListener("click", async (e) => {
        const action = e.target?.getAttribute?.("data-gap-action");
        if (!action) return;
        if (action === "toggle" && config) {
          config.enabled = !config.enabled;
          if (!isContextAlive()) { handleContextInvalidated(); return; }
          try { await chrome.storage.local.set({ config }); } catch (_) { handleContextInvalidated(); return; }
          updateHud(config.enabled ? "监听中" : "已暂停", config.enabled ? "active" : "paused");
        } else if (action === "reset") {
          state.autoTurns = 0;
          state.maxTurnsNotified = false;
          state.lastHandledSignature = "";
          updateHud("计数已重置，监听中", config?.enabled ? "active" : "paused");
        } else if (action === "drawer") {
          state.drawerOpen = !state.drawerOpen;
          renderDrawer();
        } else if (action === "open-options") {
          safeSendMessage({ type: "OPEN_OPTIONS" });
        } else if (action === "highlight") {
          const n = highlightDetectedElements();
          updateHud(`已高亮 ${n} 个页面元素`, state.statusKind);
        } else if (action === "test-wecom") {
          const latest = getLatestResponseInfo().text;
          updateHud("正在测试企微推送...", "thinking");
          const res = await triggerStopNotification("TEST", "从当前对话页手动触发的停止推送测试", latest);
          updateHud(res?.ok ? "企微测试推送成功" : "企微推送未成功（看日志）", res?.ok ? "active" : "stopped");
        }
      });

      document.documentElement.appendChild(rootEl);
    }
    rootEl.classList.toggle("hidden", !config?.showHud);
  }

  function updateHud(text, kind = "active") {
    state.statusText = text;
    state.statusKind = kind;
    ensureHud();
    if (!hudEl) return;
    hudEl.classList.remove("active", "paused", "thinking", "stopped");
    hudEl.classList.add(kind);

    const d = getDiagnostics();
    const statusNode = hudEl.querySelector(".gap-status");
    const domPill = hudEl.querySelector(".gap-dom-pill");
    const countNode = hudEl.querySelector(".gap-count");
    const toggleBtn = hudEl.querySelector("[data-gap-action='toggle']");

    if (statusNode) statusNode.textContent = text;
    if (domPill) {
      domPill.textContent = `框${d.inputFound ? "✓" : "✗"} 回${d.responseFound ? "✓" : "✗"}`;
    }
    if (countNode) countNode.textContent = `${state.autoTurns}/${config?.maxAutoTurns ?? 10}`;
    if (toggleBtn) toggleBtn.textContent = config?.enabled ? "暂停" : "恢复";
    renderDrawer();
  }

  document.addEventListener("keydown", (e) => {
    if (e.isTrusted && e.key === "Enter" && !e.shiftKey) {
      if (state.autoTurns > 0 || state.maxTurnsNotified) {
        state.autoTurns = 0;
        state.maxTurnsNotified = false;
        updateHud("用户接管，计数已重置", config?.enabled ? "active" : "paused");
      }
    }
  }, true);

  async function evaluateAndAct() {
    if (!isContextAlive()) { handleContextInvalidated(); return; }
    if (!config || !config.enabled || state.inFlight) return;

    if (tryAutoClickButtons()) {
      return;
    }

    if (isGenerating()) {
      state.observedSince = 0;
      updateHud(`${SITE.label} 生成中...`, "active");
      return;
    }

    const now = Date.now();
    if (now - state.lastActionAt < (config.cooldownMs || 3000)) {
      return;
    }

    const { text, count } = getLatestResponseInfo();

    if (state.autoTurns >= (config.maxAutoTurns || 10)) {
      updateHud("已达最大自动轮数，已暂停", "stopped");
      if (!state.maxTurnsNotified) {
        state.maxTurnsNotified = true;
        const reason = `已达到最大连续自动回复次数（${state.autoTurns}/${config.maxAutoTurns}），为防死循环已暂停`;
        await logEvent("info", "MAX_TURNS", `停止信号(MAX_TURNS)：${reason}`);
        await triggerStopNotification("MAX_TURNS", reason, text);
      }
      return;
    }

    if (!text) {
      updateHud("监听中", "active");
      return;
    }

    const signature = `${count}_${simpleHash(text)}`;
    if (signature === state.lastHandledSignature) {
      updateHud("监听中", "active");
      return;
    }

    if (text !== state.observedText) {
      state.observedText = text;
      state.observedSince = now;
      updateHud("等待输出稳定...", "active");
      return;
    }

    if (now - state.observedSince < (config.stableMs || 1800)) {
      return;
    }

    state.inFlight = true;
    try {
      let chosenReply = null;
      let reason = "";

      if (config.replyMode === "rules_only" || config.replyMode === "rules_then_llm") {
        const hitRule = matchRules(text);
        if (hitRule) {
          chosenReply = hitRule.replyText;
          reason = `命中规则「${hitRule.name}」`;
        }
      }

      const shouldCallLlm =
        !chosenReply &&
        config.llm?.enabled &&
        (config.replyMode === "llm_only" || config.replyMode === "rules_then_llm");

      if (shouldCallLlm) {
        const startedAt = Date.now();
        updateHud("决策模型判断中(0s)...", "thinking");
        const tickTimer = setInterval(() => {
          const sec = Math.floor((Date.now() - startedAt) / 1000);
          updateHud(`决策模型判断中(${sec}s)...`, "thinking");
        }, 1000);

        let res = null;
        try {
          const msgTimeout = Math.max(15000, (Number(config.llm?.timeoutMs) || 45000) + 8000);
          res = await sendMessageWithTimeout({
            type: "LLM_DECIDE",
            llmConfig: config.llm,
            latestResponseText: text
          }, msgTimeout);
        } catch (err) {
          res = { ok: false, error: String(err?.message || err) };
        } finally {
          clearInterval(tickTimer);
        }

        if (res?.ok && res.decision) {
          const { action, reply_text, reason: llmReason } = res.decision;
          if (action === "reply" && reply_text) {
            chosenReply = reply_text;
            reason = `决策模型: ${llmReason || "建议继续"}`;
          } else if (action === "stop") {
            state.lastHandledSignature = signature;
            const stopReason = llmReason || "决策模型判断无法继续推进，需人工确认";
            updateHud(`已停止: ${stopReason}`, "stopped");
            await logEvent("info", "LLM_STOP", `停止信号(LLM_STOP)：${stopReason}`);
            await triggerStopNotification("LLM_STOP", stopReason, text);
            return;
          } else {
            updateHud("模型建议等待...", "active");
            return;
          }
        } else {
          state.lastHandledSignature = signature;
          const errReason = `决策模型调用失败: ${res?.error || "未知错误"}`;
          updateHud("决策模型调用失败", "stopped");
          await logEvent("error", "LLM_ERROR", `停止信号(LLM_ERROR)：${errReason}`);
          await triggerStopNotification("LLM_ERROR", errReason, text);
          return;
        }
      }

      state.lastHandledSignature = signature;

      if (chosenReply) {
        const sent = await sendReplyText(chosenReply);
        if (sent) {
          state.autoTurns += 1;
          state.lastActionAt = Date.now();
          updateHud(`已发送「${chosenReply}」`, "active");
          logEvent("info", "AUTO_REPLY", `${reason} -> 发送「${chosenReply}」`);
        } else {
          const failReason = `准备发送「${chosenReply}」失败：未找到页面输入框`;
          updateHud("发送失败（未找到输入框）", "stopped");
          await triggerStopNotification("SEND_FAILED", failReason, text);
        }
      } else {
        updateHud("监听中（未命中规则）", "active");
        if (config?.wecom?.notifyOnNoRuleMatch) {
          await triggerStopNotification("NO_RULE_MATCH", "AI 已回复完成，但未命中自动续跑规则", text);
        }
      }
    } finally {
      state.inFlight = false;
    }
  }

  async function init() {
    const stored = await chrome.storage.local.get("config");
    config = mergeConfigWithDefaults(stored.config);

    const initial = getLatestResponseInfo();
    if (initial.text) {
      state.lastHandledSignature = `${initial.count}_${simpleHash(initial.text)}`;
    }

    ensureHud();
    updateHud(config.enabled ? "监听中" : "已暂停", config.enabled ? "active" : "paused");

    if (pollTimer) clearInterval(pollTimer);
    pollTimer = setInterval(evaluateAndAct, Math.max(500, config.pollIntervalMs || 1200));
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.config?.newValue) {
      config = mergeConfigWithDefaults(changes.config.newValue);
      ensureHud();
      updateHud(config.enabled ? "监听中" : "已暂停", config.enabled ? "active" : "paused");
      if (pollTimer) clearInterval(pollTimer);
      pollTimer = setInterval(evaluateAndAct, Math.max(500, config.pollIntervalMs || 1200));
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === "GET_TAB_STATE") {
      sendResponse({ state, diagnostics: getDiagnostics() });
      return false;
    }
    if (msg.type === "HIGHLIGHT_DOM") {
      const count = highlightDetectedElements();
      sendResponse({ ok: true, count });
      return false;
    }
    if (msg.type === "RESET_TAB_COUNTER") {
      state.autoTurns = 0;
      state.maxTurnsNotified = false;
      state.lastHandledSignature = "";
      updateHud("计数已重置，监听中", config?.enabled ? "active" : "paused");
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  init();
})();
