import { handleMcp } from "./lib/council-mcp.ts";
import type { CouncilEnv } from "./lib/council.ts";
import { setupPage } from "./lib/setup-page.ts";

const home = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="description" content="用 ChatGPT 和 Gemini 做多轮交叉审核。">
<title>AI Council</title>
<style>
:root { color-scheme: dark; background: #121b22; color: #e8f1f2; font-family: system-ui, sans-serif; }
* { box-sizing: border-box; }
body { margin: 0; }
main { margin: 0 auto; max-width: 50rem; padding: clamp(1.25rem, 5vw, 3.5rem); }
header { padding: 1.25rem 0 2rem; }
.actions { display: flex; gap: .65rem; flex-wrap: wrap; }
h1 { margin: 0 0 .65rem; font-size: clamp(2.7rem, 9vw, 4.8rem); line-height: 1.04; letter-spacing: -.055em; }
h2 { font-size: 1.25rem; }
p, dd, blockquote { line-height: 1.65; }
section { border-top: 1px solid #3c5156; padding: 1rem 0; }
a { display: inline-block; min-height: 2.75rem; padding: .63rem .95rem; border-radius: .5rem; background: #a9e6d9; color: #102921; font-weight: 650; text-decoration: none; }
a:focus-visible { outline: 3px solid #f4fffc; outline-offset: 4px; }
blockquote { margin: 0 0 1rem; padding: .8rem 1rem; border-inline-start: 2px solid #a9e6d9; background: #1d2b31; }
dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .9rem 1rem; }
dt { font-weight: 680; }
dd { margin: .25rem 0 0; color: #bdd0d3; }
@media (max-width: 36rem) { dl { grid-template-columns: 1fr; } }
</style>
</head>
<body>
<main>
<header>
<h1>AI Council</h1>
<p>在 ChatGPT 对话里直接读 Gemini 的复审原文，或让两位模型逐轮互审。</p>
<div class="actions"><a href="https://chatgpt.com/plugins">打开 ChatGPT 插件页</a><a href="/setup">配置向导</a></div>
</header>
<section aria-labelledby="use">
<h2 id="use">在对话中使用</h2>
<p>连接自己的 AI Council 插件后，在新对话中提及它。</p>
<blockquote>@AI Council 只请 Gemini 复审上一条回答，展示原文。</blockquote>
<blockquote>@AI Council 深度互审两轮，展示逐轮意见和最终结论。</blockquote>
<dl>
<div><dt>快速审核</dt><dd>核对会影响结论的错误与遗漏。</dd></div>
<div><dt>深度互审</dt><dd>检查证据、假设和反例，逐轮审阅修订。</dd></div>
<div><dt>独立作答</dt><dd>两边分别作答，由 ChatGPT 对照并归纳。</dd></div>
<div><dt>自由讨论</dt><dd>交换观点，整理共识和剩余分歧。</dd></div>
</dl>
<p>互审默认两轮，最多三轮。独立作答一轮。</p>
</section>
<section aria-labelledby="privacy">
<h2 id="privacy">审核如何处理数据</h2>
<p>问题和必要上下文经部署者配置的 NewAPI 发送给 Gemini。站点只保留短时调用计数和续轮状态。</p>
</section>
</main>
</body>
</html>`;

export default {
  fetch(request: Request, env: CouncilEnv) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return handleMcp(request, env);
    if (pathname === "/setup" || pathname === "/setup/") return setupPage(request);
    if (pathname !== "/") return new Response("Not found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    return new Response(request.method === "HEAD" ? null : home, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  },
};

