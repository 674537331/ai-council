import { byteLength, CouncilError, object } from "./newapi.ts";

export const COUNCIL_MODES = {
  quick: {
    title: "快速审核",
    prompt: "聚焦会影响结论的错误和遗漏。给出最重要的修正和依据；后续轮只核对改动及残留问题。",
  },
  deep: {
    title: "深度互审",
    prompt: "独立核对关键事实、假设、推导和可行性。找出反例、边界条件和容易忽略的取舍。按影响排序，指出应修改什么、为何、哪些仍待验证。后续轮具体回应 ChatGPT 的修订和质疑。",
  },
  independent: {
    title: "独立作答",
    prompt: "只根据用户提供的问题独立作答。说明你的答案、关键依据和不确定点。ChatGPT 将独立写出自己的答案，再对照两份结果。",
  },
  discussion: {
    title: "自由讨论",
    prompt: "与 ChatGPT 就同一问题交换观点。提出值得讨论的不同角度，回应对方的论点，并指出可达成的共识、未解决的分歧和具体下一步。",
  },
} as const;

export type Mode = keyof typeof COUNCIL_MODES;

export const MAX_MODELS = 20;
export const NUMBER_OPTIONS = {
  default_rounds: { min: 1, max: 3, value: 2 },
  timeout_seconds: { min: 5, max: 45, value: 25 },
  rate_limit_per_minute: { min: 1, max: 60, value: 12 },
  temperature: { min: 0, max: 2, value: undefined },
} as const;

export function isMode(value: unknown): value is Mode {
  return typeof value === "string" && Object.hasOwn(COUNCIL_MODES, value);
}

function invalidOption(field: string): never {
  throw new CouncilError("invalid_configuration", "COUNCIL_OPTIONS 的 " + field + " 格式无效。请检查配置向导。");
}

function numericOption(options: Record<string, unknown>, name: keyof typeof NUMBER_OPTIONS) {
  const value = options[name];
  if (value === undefined) return NUMBER_OPTIONS[name].value;
  const { min, max } = NUMBER_OPTIONS[name];
  if (
    typeof value !== "number" || !Number.isFinite(value) || value < min || value > max
    || (name !== "temperature" && !Number.isInteger(value))
  ) invalidOption(name);
  return value;
}

export function councilOptions(raw: string | undefined, key: string, defaultModel?: string) {
  let options: Record<string, unknown> = {};
  if (raw?.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      invalidOption("JSON");
    }
    const record = object(parsed);
    if (!record) invalidOption("JSON");
    options = record;
  }
  const allowed = ["models", "default_mode", ...Object.keys(NUMBER_OPTIONS)];
  if (Object.keys(options).some((name) => !allowed.includes(name))) invalidOption("字段");

  const models = options.models === undefined ? [] : options.models;
  if (
    !Array.isArray(models) || models.length > MAX_MODELS || models.some((id) =>
      typeof id !== "string" || !id.trim() || byteLength(id) > 200 || /[\x00-\x1f\x7f]/.test(id) || id.includes(key)
    )
  ) invalidOption("models");
  const mode = options.default_mode === undefined ? "quick" : options.default_mode;
  if (!isMode(mode)) invalidOption("default_mode");
  return {
    models: [...new Set([...(defaultModel ? [defaultModel] : []), ...models.map((id: string) => id.trim())])],
    mode,
    rounds: numericOption(options, "default_rounds") ?? NUMBER_OPTIONS.default_rounds.value,
    timeoutMs: 1000 * (numericOption(options, "timeout_seconds") ?? NUMBER_OPTIONS.timeout_seconds.value),
    callsPerMinute: numericOption(options, "rate_limit_per_minute") ?? NUMBER_OPTIONS.rate_limit_per_minute.value,
    temperature: numericOption(options, "temperature"),
  };
}
