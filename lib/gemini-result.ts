export const GEMINI_RESULT_URI = "ui://ai-council/gemini-review.html";
export const GEMINI_RESULT_MIME = "text/html;profile=mcp-app";

export const GEMINI_RESULT_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gemini 复审</title>
<style>
:root { color-scheme: light dark; font: 14px/1.65 system-ui, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; }
article { padding: .85rem 1rem; border: 1px solid color-mix(in srgb, currentColor 24%, transparent); border-radius: .65rem; }
header { display: flex; gap: .3rem .7rem; align-items: baseline; flex-wrap: wrap; }
header strong { font-size: 1.05rem; }
#model { opacity: .75; overflow-wrap: anywhere; }
#answer { margin: .55rem 0 0; max-height: 30rem; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
#notice { margin: .55rem 0 0; opacity: .75; }
</style>
</head>
<body>
<article aria-label="Gemini 复审结果">
  <header><strong>Gemini 复审</strong><span id="model"></span></header>
  <p id="answer" aria-live="polite" tabindex="0">等待 Gemini 返回结果…</p>
  <p id="notice" hidden>上游模型提前结束了输出。</p>
</article>
<script>
const answer = document.getElementById("answer");
const model = document.getElementById("model");
const notice = document.getElementById("notice");
let initialized = false;
let lastHeight = 0;
const send = (message) => window.parent.postMessage({ jsonrpc: "2.0", ...message }, "*");

function render(value) {
  if (typeof value?.gemini_response === "string") {
    model.textContent = value.model ?? "";
    answer.textContent = value.gemini_response;
    notice.hidden = value.truncated !== true;
  } else if (typeof value?.error === "string" && typeof value.message === "string") {
    model.textContent = "";
    answer.textContent = value.message;
    notice.hidden = true;
  }
}

function toolResult(result) {
  if (result?.structuredContent) {
    render(result.structuredContent);
  } else if (result?.content?.[0]?.type === "text") {
    try { render(JSON.parse(result.content[0].text)); } catch {}
  }
}

function resize() {
  if (!initialized) return;
  const height = Math.ceil(document.body.getBoundingClientRect().height);
  if (height === lastHeight) return;
  lastHeight = height;
  send({ method: "ui/notifications/size-changed", params: { height } });
}

window.addEventListener("message", ({ source, data }) => {
  if (source !== window.parent || data?.jsonrpc !== "2.0") return;
  if (data.id === "gemini-ui" && data.result && !initialized) {
    initialized = true;
    send({ method: "ui/notifications/initialized" });
    resize();
  } else if (data.method === "ui/notifications/tool-result") {
    toolResult(data.params);
  } else if (data.method === "ui/notifications/tool-cancelled") {
    answer.textContent = "本次 Gemini 请求已取消。";
  } else if (data.id !== undefined && ["ping", "ui/resource-teardown"].includes(data.method)) {
    send({ id: data.id, result: {} });
  }
});
window.addEventListener("openai:set_globals", (event) => render(event.detail?.globals?.toolOutput));
render(window.openai?.toolOutput);
if (window.parent !== window) {
  new ResizeObserver(resize).observe(document.body);
  send({
    id: "gemini-ui",
    method: "ui/initialize",
    params: {
      protocolVersion: "2026-01-26",
      appInfo: { name: "Gemini 复审", version: "1.0.0" },
      appCapabilities: { availableDisplayModes: ["inline"] }
    }
  });
}
</script>
</body>
</html>`;
