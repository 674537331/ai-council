import { CHATGPT_INSTRUCTIONS, listModels, review, reviewGemini, testConnection } from "./council.ts";
import type { CouncilEnv } from "./council.ts";
import { GEMINI_RESULT_HTML, GEMINI_RESULT_MIME, GEMINI_RESULT_URI } from "./gemini-result.ts";
import { CouncilError, object, readJson } from "./newapi.ts";

const PROTOCOL_VERSION = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER = { name: "AI Council", version: "1.0.2" };
const CAPABILITIES = { tools: {}, resources: {} };
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, openWorldHint: true };
const MODEL = { type: "string", minLength: 1, maxLength: 200, description: "可选。站点已配置的完整模型 ID，省略则使用默认 Gemini。" };
const GEMINI_RESULT = { uri: GEMINI_RESULT_URI, name: "Gemini 复审结果", mimeType: GEMINI_RESULT_MIME };
const TOKEN_USAGE = { type: ["integer", "null"], minimum: 0 };

const TOOLS = [
  {
    name: "council_test_connection",
    title: "测试 Gemini 连接",
    description: "使用固定短问题发起一次真实的 Gemini 请求，验证 NewAPI 鉴权、指定模型和文本响应。不会发送用户的聊天内容。",
    inputSchema: { type: "object", properties: { model: MODEL }, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "council_list_models",
    title: "查询 NewAPI 可用模型",
    description: "查询当前令牌所属分组可访问的模型 ID，并返回所有已配置的模型及其可用状态。用于查询模型或确认用户指定的模型 ID。",
    inputSchema: {
      type: "object",
      properties: { gemini_only: { type: "boolean", default: false, description: "只列出名称含 Gemini 的模型或已配置的模型。" } },
      additionalProperties: false,
    },
    annotations: { ...READ_ONLY, idempotentHint: true },
  },
  {
    name: "council_gemini_review",
    title: "单独请 Gemini 复审或作答",
    description: "仅 Gemini 复审、只问 Gemini 或要求直接看到 Gemini 结论时使用。只调用 Gemini 一次。可传待审材料，也可只传问题。展示返回的 gemini_response 原文，并标明 Gemini 和实际模型 ID。不要改写或追加 ChatGPT 的结论，不要续轮。",
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", minLength: 1, maxLength: 5000, description: "复审任务或希望 Gemini 回答的问题。最多 5000 UTF-8 字节。" },
        draft: { type: "string", minLength: 1, maxLength: 8000, description: "可选。需要复审的回答或用户材料，最多 8000 UTF-8 字节。和问题合计最多 10 KiB。" },
        model: MODEL,
      },
      required: ["question"],
      additionalProperties: false,
    },
    outputSchema: {
      type: "object",
      properties: {
        model: { type: "string" },
        gemini_response: { type: "string" },
        truncated: { type: "boolean" },
        usage: {
          type: "object",
          properties: { input_tokens: TOKEN_USAGE, output_tokens: TOKEN_USAGE, total_tokens: TOKEN_USAGE },
          required: ["input_tokens", "output_tokens", "total_tokens"],
          additionalProperties: false,
        },
      },
      required: ["model", "gemini_response", "truncated", "usage"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
    _meta: { ui: { resourceUri: GEMINI_RESULT_URI }, "openai/outputTemplate": GEMINI_RESULT_URI },
  },
  {
    name: "council_review",
    title: "让 Gemini 参与 AI Council",
    description: CHATGPT_INSTRUCTIONS,
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", minLength: 1, maxLength: 5000, description: "用户的问题和相关背景。续轮保持同一问题。最多 5000 UTF-8 字节。" },
        mode: { type: "string", enum: ["quick", "deep", "independent", "discussion"], description: "仅首轮。快速审核、深度互审、独立作答或自由讨论。省略则用站点默认模式。" },
        rounds: { type: "integer", minimum: 1, maximum: 3, description: "仅首轮。省略则用站点默认轮数。独立作答固定一轮。" },
        model: { ...MODEL, description: "仅首轮。" + MODEL.description },
        chatgpt_position: { type: "string", minLength: 1, maxLength: 3500, description: "ChatGPT 可公开的答案、修订或反驳。独立作答时省略。最多 3500 UTF-8 字节。" },
        previous_gemini: { type: "string", minLength: 1, maxLength: 3000, description: "上一轮 Gemini 主要观点，必要时可概括。仅续轮必填。最多 3000 UTF-8 字节。" },
        next_token: { type: "string", minLength: 36, maxLength: 36, description: "上一次工具响应提供的单次续轮凭据。首轮省略。续轮省略 mode、rounds 和 model。" },
      },
      required: ["question"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
];

type ToolHandler = (...args: Parameters<typeof testConnection>) => Promise<object>;
const HANDLERS = new Map<string, ToolHandler>([
  ["council_test_connection", testConnection],
  ["council_list_models", listModels],
  ["council_gemini_review", reviewGemini],
  ["council_review", review],
]);

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
};

type RpcId = string | number | null;

function rpcError(id: RpcId, code: number, message: string, status = 200) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { headers: HEADERS, status });
}

function toolContent(result: object, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    ...(isError ? { isError } : {}),
  };
}

export async function handleMcp(request: Request, env: CouncilEnv, fetcher: typeof fetch = fetch) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...HEADERS, Allow: "POST" } });
  }
  let message: Record<string, unknown> | null;
  try {
    message = object(await readJson(request, 40 * 1024));
  } catch {
    return rpcError(null, -32700, "Invalid JSON or request too large", 400);
  }

  const rawId = message?.id;
  const id = typeof rawId === "number" || typeof rawId === "string" ? rawId : null;
  if (
    !message || message.jsonrpc !== "2.0" || typeof message.method !== "string"
    || (rawId !== undefined && rawId !== null && id === null)
  ) {
    return rpcError(null, -32600, "Invalid Request", 400);
  }
  if (rawId === undefined) return new Response(null, { status: 202, headers: HEADERS });

  const params = object(message.params);
  let result: object;
  switch (message.method) {
    case "server/discover":
      result = { supportedVersions: [PROTOCOL_VERSION], capabilities: CAPABILITIES };
      break;
    case "initialize": {
      const requested = params?.protocolVersion;
      const supported = typeof requested === "string" && [PROTOCOL_VERSION, ...LEGACY_VERSIONS].includes(requested);
      result = {
        protocolVersion: supported ? requested : LEGACY_VERSIONS[0],
        capabilities: CAPABILITIES,
        serverInfo: SERVER,
        instructions: CHATGPT_INSTRUCTIONS,
      };
      break;
    }
    case "ping":
      result = {};
      break;
    case "tools/list":
      result = { tools: TOOLS };
      break;
    case "resources/list":
      result = { resources: [GEMINI_RESULT] };
      break;
    case "resources/templates/list":
      result = { resourceTemplates: [] };
      break;
    case "resources/read":
      if (params?.uri !== GEMINI_RESULT_URI) return rpcError(id, -32002, "Resource not found");
      result = { contents: [{
        uri: GEMINI_RESULT_URI,
        mimeType: GEMINI_RESULT_MIME,
        text: GEMINI_RESULT_HTML,
        _meta: { ui: { prefersBorder: false } },
      }] };
      break;
    case "tools/call": {
      const name = params?.name;
      if (typeof name !== "string" || !HANDLERS.has(name)) return rpcError(id, -32602, "Unknown tool");
      const args = params?.arguments === undefined ? {} : object(params.arguments);
      if (!args) return rpcError(id, -32602, "Invalid tool arguments");
      const ctx = {
        signal: request.signal,
        fetcher,
        owner: request.headers.get("oai-authenticated-user-id") ?? "site-service",
      };
      try {
        const output = await HANDLERS.get(name)!(args, env, ctx);
        result = name === "council_gemini_review"
          ? { ...toolContent(output), structuredContent: output }
          : toolContent(output);
      } catch (error) {
        result = toolContent(error instanceof CouncilError
          ? {
              error: error.code,
              message: error.message,
              ...(error.missingSecrets.length ? { missing_secrets: error.missingSecrets } : {}),
            }
          : { error: "internal_error", message: "AI Council 暂时无法完成本次调用。" }, true);
      }
      break;
    }
    default:
      return rpcError(id, -32601, "Method not found");
  }
  return Response.json({ jsonrpc: "2.0", id, result }, { headers: HEADERS });
}

