const { mergeConfigWithDefaults } = globalThis.AIPilotShared;

const MODE_LABELS = {
  rules_only: "仅规则匹配",
  rules_then_llm: "规则优先 + 小模型兜底",
  llm_only: "全部交由决策模型"
};

let currentConfig = null;

function isSupportedUrl(url = "") {
  return (
    url.startsWith("https://gemini.google.com/") ||
    url.startsWith("https://chatgpt.com/") ||
    url.startsWith("https://chat.openai.com/")
  );
}

function setBadge(id, text, cls) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.className = cls;
}

async function loadPopup() {
  const verEl = document.getElementById("extVersion");
  if (verEl) verEl.textContent = "v" + chrome.runtime.getManifest().version;
  const { config, logs = [] } = await chrome.storage.local.get(["config", "logs"]);
  currentConfig = mergeConfigWithDefaults(config);

  document.getElementById("enabledToggle").checked = !!currentConfig.enabled;
  document.getElementById("autoClickToggle").checked = !!currentConfig.autoClickEnabled;
  document.getElementById("modeBadge").textContent = MODE_LABELS[currentConfig.replyMode] || currentConfig.replyMode;
  setBadge(
    "wecomBadge",
    currentConfig.wecom?.enabled && currentConfig.wecom?.webhookUrl ? "已开启" : "未开启",
    currentConfig.wecom?.enabled && currentConfig.wecom?.webhookUrl ? "ok" : "muted"
  );

  renderLogs(logs);

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id && isSupportedUrl(tab.url)) {
    chrome.tabs.sendMessage(tab.id, { type: "GET_TAB_STATE" }, (res) => {
      if (chrome.runtime.lastError || !res?.state) {
        setBadge("tabStatus", "请刷新当前 AI 页面以激活脚本", "warn");
        return;
      }
      setBadge(
        "tabStatus",
        `[${res.state.siteLabel} v${res.state.scriptVersion || "?"}] ${res.state.statusText} (${res.state.autoTurns}/${currentConfig.maxAutoTurns})`,
        "ok"
      );

      const d = res.diagnostics;
      if (d) {
        document.getElementById("diagTitle").textContent = `${d.siteLabel} DOM 识别诊断`;
        setBadge("diagInput", d.inputFound ? "✓ 已识别" : "✗ 未找到", d.inputFound ? "ok" : "err");
        setBadge(
          "diagSend",
          d.sendFound ? (d.sendDisabled ? "已识别(当前禁用)" : "✓ 已识别") : "未显示(空输入时正常)",
          d.sendFound ? (d.sendDisabled ? "warn" : "ok") : "warn"
        );
        setBadge(
          "diagResp",
          d.responseFound ? `✓ 已捕获 ${d.responseCount} 条` : "暂无回复或未匹配",
          d.responseFound ? "ok" : "warn"
        );
      }
    });
  }
}

function renderLogs(logs) {
  const container = document.getElementById("logsContainer");
  if (!logs.length) {
    container.innerHTML = `<div class="muted" style="padding: 8px 0;">暂无执行记录</div>`;
    return;
  }
  container.innerHTML = logs.slice(0, 15).map((item) => `
    <div class="log-item ${item.level === "error" ? "log-error" : ""}">
      <span class="log-time">${item.time || ""}</span>
      <span>${escapeHtml(item.detail || item.action || "")}</span>
    </div>
  `).join("");
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

document.getElementById("enabledToggle").addEventListener("change", async (e) => {
  if (!currentConfig) return;
  currentConfig.enabled = e.target.checked;
  await chrome.storage.local.set({ config: currentConfig });
});

document.getElementById("autoClickToggle").addEventListener("change", async (e) => {
  if (!currentConfig) return;
  currentConfig.autoClickEnabled = e.target.checked;
  await chrome.storage.local.set({ config: currentConfig });
});

document.getElementById("openOptionsBtn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

document.getElementById("highlightLink").addEventListener("click", async (e) => {
  e.preventDefault();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: "HIGHLIGHT_DOM" });
  }
});

document.getElementById("resetBtn").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) {
    chrome.tabs.sendMessage(tab.id, { type: "RESET_TAB_COUNTER" }, () => {
      loadPopup();
    });
  }
});

document.getElementById("clearLogsLink").addEventListener("click", async (e) => {
  e.preventDefault();
  await chrome.storage.local.set({ logs: [] });
  renderLogs([]);
});

loadPopup();
