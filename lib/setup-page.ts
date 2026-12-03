import { COUNCIL_MODES, MAX_MODELS, NUMBER_OPTIONS } from "./council-options.ts";

const modeChoices = Object.entries(COUNCIL_MODES).map(([id, mode]) =>
  `<option value="${id}">${mode.title}</option>`
).join("");

function numberInput(name: keyof typeof NUMBER_OPTIONS) {
  const { min, max, value } = NUMBER_OPTIONS[name];
  return `<input id="${name}" type="number" min="${min}" max="${max}" step="${name === "temperature" ? "any" : "1"}"${
    value === undefined ? ' placeholder="上游默认值"' : ` value="${value}" required`
  }>`;
}

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>配置向导 · AI Council</title>
<style>
:root { color-scheme: dark; background: #121b22; color: #e8f1f2; font: 16px/1.6 system-ui, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; }
main { max-width: 51rem; padding: clamp(1rem, 5vw, 3rem); margin: auto; }
nav { margin-bottom: 1rem; }
h1 { font-size: clamp(2.05rem, 6vw, 3.2rem); line-height: 1.12; margin: 0; letter-spacing: -.04em; }
h2 { font-size: 1.35rem; line-height: 1.3; margin: 0 0 .6rem; }
section { border-top: 1px solid #3c5156; padding: 1.25rem 0; margin-top: 1.1rem; }
p { margin: .45rem 0 .8rem; }
a { color: #a9e6d9; }
dl { display: grid; grid-template-columns: max-content 1fr; row-gap: .65rem; column-gap: 1rem; }
dd { margin: 0; }
code { color: #baede3; overflow-wrap: anywhere; }
small { color: #bfced2; line-height: 1.45; display: block; margin-top: .25rem; }
.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .8rem 1rem; }
.full { grid-column: 1 / -1; }
label { display: block; font-weight: 650; margin-bottom: .2rem; }
input, select, textarea { width: 100%; border: 1px solid #526b70; border-radius: .45rem; background: #1b2a31; color: inherit; padding: .65rem; font: inherit; }
textarea { resize: vertical; min-height: 4.2rem; }
textarea[readonly] { font-family: ui-monospace, monospace; font-size: .88rem; }
.actions { display: flex; gap: .7rem; flex-wrap: wrap; align-items: center; }
.button { display: inline-flex; align-items: center; min-height: 2.75rem; padding: .55rem .9rem; border-radius: .5rem; border: 0; background: #a9e6d9; color: #102921; font: inherit; font-weight: 650; cursor: pointer; text-decoration: none; }
.button:disabled { opacity: .5; cursor: default; }
:focus-visible { outline: 2px solid #a9e6d9; outline-offset: 3px; }
#status { color: #bfced2; margin: 0; }
@media (max-width: 33rem) {
  dl, .fields { grid-template-columns: 1fr; }
  dl { gap: .25rem; }
  dd { padding-bottom: .5rem; }
}
</style>
</head>
<body>
<main>
<nav><a href="/">AI Council 首页</a></nav>
<h1>配置向导</h1>
<p>在 Sites 里保存 NewAPI 地址、令牌和默认模型，再用下方表单生成可选参数。</p>
<section aria-labelledby="connect">
  <h2 id="connect">连接 NewAPI</h2>
  <p>打开自己的 AI Council 项目，在「更多操作 → 设置 → Secrets」中添加完整连接所需的三个字段。</p>
  <a class="button" href="https://chatgpt.com/sites">打开我的 Sites</a>
  <dl>
    <dt><code>NEWAPI_BASE_URL</code></dt>
    <dd>填写 HTTPS 站点根地址或以 <code>/v1</code> 结尾的接口基址，例如 <code>https://newapi.example.com/v1</code>。请省略 <code>/chat/completions</code> 或 <code>/models</code> 等具体接口路径。</dd>
    <dt><code>NEWAPI_API_KEY</code></dt>
    <dd>把 NewAPI 令牌本身粘贴到 Sites 的 Secrets，无需 <code>Bearer</code> 前缀。向导无需令牌。</dd>
    <dt><code>GEMINI_MODEL</code></dt>
    <dd>从这个令牌的可用模型列表复制 Gemini 的完整模型 ID，作为默认模型。</dd>
  </dl>
  <p>还不知道模型 ID 时，可以先保存地址和令牌并发布。在 ChatGPT 中输入 <code>@AI Council 列出可用的 Gemini 模型</code>，选好后回到设置填写默认模型。</p>
  <p>保存并发布后，输入 <code>@AI Council 测试 Gemini 连接</code>。</p>
  <p>互审中的 ChatGPT 使用当前对话的模型。</p>
</section>
<section aria-labelledby="options-heading">
  <h2 id="options-heading">多模型和审核参数</h2>
  <p>编辑下方选项，把生成的 JSON 保存为额外的 Secret <code>COUNCIL_OPTIONS</code>，然后发布。</p>
  <p>在对话中选择其他模型时，可以说 <code>@AI Council 用模型 [完整模型 ID] 复审上一条，只展示 Gemini 原文</code>。</p>
  <form id="options">
    <div class="fields">
      <div class="full">
        <label for="models">其他可选模型 ID</label>
        <textarea id="models" rows="3" maxlength="4200" aria-describedby="models-help" placeholder="从 NewAPI 列表复制 ID，每行一个"></textarea>
        <small id="models-help">最多 ${MAX_MODELS} 个。对话里用完整 ID 指定本次模型。默认模型继续由 GEMINI_MODEL 设置。</small>
      </div>
      <div>
        <label for="default_mode">默认模式</label>
        <select id="default_mode">${modeChoices}</select>
      </div>
      <div>
        <label for="default_rounds">默认互审轮数</label>
        ${numberInput("default_rounds")}
        <small>独立作答固定一轮。</small>
      </div>
      <div>
        <label for="timeout_seconds">单次审核等待时间（秒）</label>
        ${numberInput("timeout_seconds")}
      </div>
      <div>
        <label for="rate_limit_per_minute">每分钟 NewAPI 调用上限</label>
        ${numberInput("rate_limit_per_minute")}
      </div>
      <div>
        <label for="temperature">Temperature</label>
        ${numberInput("temperature")}
        <small>可选。留空时沿用 NewAPI 通道的默认值。</small>
      </div>
      <div class="full">
        <label for="configuration">COUNCIL_OPTIONS 的值</label>
        <textarea id="configuration" rows="7" readonly spellcheck="false"></textarea>
      </div>
    </div>
    <p class="actions">
      <button type="button" class="button" id="copy" disabled>复制配置 JSON</button>
      <span role="status" id="status"></span>
    </p>
    <noscript>启用 JavaScript 可在本页生成配置 JSON，也可以按源码 README 中的示例填写。</noscript>
  </form>
</section>
</main>
<script>
const form = document.getElementById("options");
const result = document.getElementById("configuration");
const status = document.getElementById("status");
const copy = document.getElementById("copy");
const modelsInput = document.getElementById("models");
const modeInput = document.getElementById("default_mode");
const numberOptions = ${JSON.stringify(Object.keys(NUMBER_OPTIONS))};
const encoder = new TextEncoder();

function update() {
  const models = [...new Set(modelsInput.value.split(/[\\n,，]/).map((id) => id.trim()).filter(Boolean))];
  modelsInput.setCustomValidity(models.length > ${MAX_MODELS} || models.some((id) => encoder.encode(id).length > 200)
    ? "最多填写 ${MAX_MODELS} 个模型 ID，每个 ID 最多 200 UTF-8 字节。" : "");
  if (!form.checkValidity()) {
    result.value = "";
    status.textContent = "请检查填写的模型 ID 和数值范围。";
    copy.disabled = true;
    return;
  }
  const options = { models, default_mode: modeInput.value };
  for (const name of numberOptions) {
    const input = document.getElementById(name);
    if (input.value !== "") options[name] = input.valueAsNumber;
  }
  result.value = JSON.stringify(options, null, 2);
  status.textContent = "";
  copy.disabled = false;
}

form.addEventListener("submit", (event) => event.preventDefault());
form.addEventListener("input", update);
copy.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(result.value);
    status.textContent = "已复制。请粘贴到 Sites 的 COUNCIL_OPTIONS。";
  } catch {
    result.focus();
    result.select();
    status.textContent = "已选中配置，可手动复制。";
  }
});
update();
</script>
</body>
</html>`;

export function setupPage(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
