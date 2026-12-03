export type NewApiSecrets = {
  NEWAPI_BASE_URL?: string;
  NEWAPI_API_KEY?: string;
  GEMINI_MODEL?: string;
};

export type NewApiConfig = {
  base: string;
  key: string;
  model?: string;
};

export class CouncilError extends Error {
  readonly code: string;
  readonly missingSecrets: string[];

  constructor(code: string, message: string, missingSecrets: string[] = []) {
    super(message);
    this.code = code;
    this.missingSecrets = missingSecrets;
  }
}

class JsonBodyLimitError extends Error {}

const encoder = new TextEncoder();

export function byteLength(text: string) {
  return encoder.encode(text).byteLength;
}

export function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export async function readJson(message: Request | Response, maxBytes: number): Promise<unknown> {
  if (!message.body) throw new SyntaxError("Missing JSON body");
  const reader = message.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new JsonBodyLimitError();
      parts.push(decoder.decode(value, { stream: true }));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join(""));
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export function newApiConfig(env: NewApiSecrets, needsModel: boolean): NewApiConfig {
  const keys = needsModel
    ? ["NEWAPI_BASE_URL", "NEWAPI_API_KEY", "GEMINI_MODEL"] as const
    : ["NEWAPI_BASE_URL", "NEWAPI_API_KEY"] as const;
  const missing = keys.filter((name) => !env[name]?.trim());
  if (missing.length) {
    throw new CouncilError("configuration_required", "请在 AI Council 的 Sites 设置中补齐 Secrets，并应用到生产部署。", missing);
  }
  const key = env.NEWAPI_API_KEY!.trim();
  if (!/^[\x21-\x7e]+$/.test(key)) {
    throw new CouncilError("invalid_configuration", "NEWAPI_API_KEY 格式无效，请填写令牌本身。");
  }
  const model = env.GEMINI_MODEL?.trim();
  if (model && (byteLength(model) > 200 || /[\x00-\x1f\x7f]/.test(model) || model.includes(key))) {
    throw new CouncilError("invalid_configuration", "GEMINI_MODEL 必须是 NewAPI 中显示的完整模型 ID。");
  }

  let base: URL;
  try {
    base = new URL(env.NEWAPI_BASE_URL!.trim());
    if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash) {
      throw new Error();
    }
  } catch {
    throw new CouncilError("invalid_configuration", "NEWAPI_BASE_URL 需要是可从云端访问的 HTTPS 接口地址。");
  }
  const pathname = base.pathname.replace(/\/+$/, "");
  const apiPath = pathname.endsWith("/v1") ? pathname : pathname + "/v1";
  return { base: base.origin + apiPath, key, model };
}

function upstreamHttpError(status: number) {
  if (status >= 300 && status < 400) {
    return new CouncilError("upstream_redirect", "NewAPI 返回了重定向。请使用能直接访问的 HTTPS 接口地址。");
  }
  if (status === 401 || status === 403) {
    return new CouncilError("upstream_auth", "NewAPI 拒绝访问。请检查令牌、分组和模型权限。");
  }
  if (status === 429) return new CouncilError("upstream_rate_limit", "NewAPI 或 Gemini 触发限流。");
  if (status === 404) return new CouncilError("upstream_not_found", "NewAPI 未找到接口或模型。请检查地址和完整模型 ID。");
  if (status >= 500) return new CouncilError("upstream_unavailable", "NewAPI 或 Gemini 暂时无法响应。");
  return new CouncilError("upstream_rejected", "NewAPI 拒绝了请求。请检查选定 Gemini 渠道的 OpenAI 兼容设置。");
}

async function callNewApi(
  config: NewApiConfig,
  route: "/models" | "/chat/completions",
  body: unknown,
  timeoutMs: number,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), timeoutMs);
  try {
    const headers = new Headers({ Authorization: "Bearer " + config.key, Accept: "application/json" });
    if (body !== null) headers.set("Content-Type", "application/json");
    const response = await fetcher(config.base + route, {
      method: body === null ? "GET" : "POST",
      headers,
      body: body === null ? undefined : JSON.stringify(body),
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.any([signal, timeout.signal]),
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      throw upstreamHttpError(response.status);
    }
    return await readJson(response, route === "/models" ? 512 * 1024 : 64 * 1024);
  } catch (error) {
    if (error instanceof CouncilError) throw error;
    if (signal.aborted) throw new CouncilError("cancelled", "本次请求已取消。");
    if (timeout.signal.aborted) throw new CouncilError("upstream_timeout", "NewAPI 或 Gemini 超过本次请求的等待时间。");
    if (error instanceof JsonBodyLimitError || error instanceof SyntaxError || error instanceof TypeError && error.message.includes("encoded data")) {
      throw new CouncilError("invalid_upstream_response", "NewAPI 返回的内容超出大小限制或不符合 JSON 格式。");
    }
    throw new CouncilError("upstream_network", "无法连接 NewAPI。请检查 HTTPS 地址和云端访问权限。");
  } finally {
    clearTimeout(timer);
  }
}

export async function getModels(config: NewApiConfig, signal: AbortSignal, fetcher: typeof fetch) {
  const reply = object(await callNewApi(config, "/models", null, 10_000, signal, fetcher));
  if (!Array.isArray(reply?.data)) {
    throw new CouncilError("invalid_upstream_response", "NewAPI 的模型列表格式无效。");
  }
  const ids = new Set<string>();
  for (const item of reply.data) {
    const id = object(item)?.id;
    if (typeof id === "string" && id.length && byteLength(id) <= 200 && !/[\x00-\x1f\x7f]/.test(id) && !id.includes(config.key)) {
      ids.add(id);
    }
  }
  return [...ids].sort();
}

type Message = { role: "system" | "user"; content: string };

export async function complete(
  config: NewApiConfig,
  messages: Message[],
  maxTokens: number,
  timeoutMs: number,
  signal: AbortSignal,
  fetcher: typeof fetch,
) {
  const payload = {
    model: config.model,
    messages,
    stream: false,
    max_tokens: maxTokens,
  };
  const reply = object(await callNewApi(config, "/chat/completions", payload, timeoutMs, signal, fetcher));
  const choice = Array.isArray(reply?.choices) ? object(reply.choices[0]) : null;
  const message = object(choice?.message);
  if (choice?.finish_reason === "content_filter") {
    throw new CouncilError("model_filtered", "Gemini 过滤了本轮输出。");
  }
  if (typeof message?.content !== "string" || !message.content.trim()) {
    if (choice?.finish_reason === "length") {
      throw new CouncilError("output_budget_exhausted", "Gemini 用完了本轮的 Token 额度，尚未生成可展示的正文。");
    }
    throw new CouncilError("empty_model_response", "Gemini 没有返回可展示的文本。请检查模型路线或改用响应较快的 Gemini 模型。");
  }
  const usage = object(reply?.usage);
  const used = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  const text = message.content.trim().split(config.key).join("[已隐藏]");
  const limit = 5_000;
  const wasClipped = byteLength(text) > limit;
  const clipped = wasClipped ? new TextDecoder().decode(encoder.encode(text).slice(0, limit)).replace(/\uFFFD$/, "") : text;
  return {
    text: clipped,
    truncated: wasClipped || choice?.finish_reason === "length",
    usage: {
      input_tokens: used(usage?.prompt_tokens),
      output_tokens: used(usage?.completion_tokens),
      total_tokens: used(usage?.total_tokens),
    },
  };
}

