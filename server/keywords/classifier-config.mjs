const PROVIDERS = new Set(["mock", "deepseek"]);

function positiveInteger(value, fallback, min, max) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function boolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  return String(value).trim().toLowerCase() === "true";
}

export function getKeywordClassifierConfig(env = process.env) {
  const provider = PROVIDERS.has(env.KEYWORD_CLASSIFIER_PROVIDER) ? env.KEYWORD_CLASSIFIER_PROVIDER : "mock";
  const thinkingEnabled = boolean(env.DEEPSEEK_THINKING_ENABLED);
  return {
    provider,
    baseUrl: String(env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, ""),
    apiKey: String(env.DEEPSEEK_API_KEY || "").trim(),
    model: String(env.DEEPSEEK_MODEL || "deepseek-v4-flash").trim() || "deepseek-v4-flash",
    thinkingEnabled,
    reasoningEffort: thinkingEnabled ? "high" : null,
    requestTimeoutMs: positiveInteger(env.DEEPSEEK_REQUEST_TIMEOUT_MS, 60000, 1000, 180000),
    maxRetries: positiveInteger(env.DEEPSEEK_MAX_RETRIES, 3, 0, 5),
    batchSize: positiveInteger(env.DEEPSEEK_KEYWORD_BATCH_SIZE, 20, 1, 50),
    maxOutputTokens: positiveInteger(env.DEEPSEEK_MAX_OUTPUT_TOKENS, 8000, 256, 16000),
    taxonomyVersion: String(env.KEYWORD_TAXONOMY_VERSION || "kw-taxonomy-v1").slice(0, 80),
    promptVersion: String(env.KEYWORD_PROMPT_VERSION || "deepseek-classifier-v1").slice(0, 80),
  };
}

export function publicClassifierConfig(config = getKeywordClassifierConfig()) {
  return {
    provider: config.provider,
    model: config.provider === "deepseek" ? config.model : "mock-keyword-classifier-v1",
    configured: config.provider === "mock" || Boolean(config.apiKey),
    batchSize: config.provider === "deepseek" ? config.batchSize : 20,
    taxonomyVersion: config.taxonomyVersion,
    promptVersion: config.provider === "deepseek" ? config.promptVersion : "mock-classifier-v1",
    thinkingEnabled: config.provider === "deepseek" ? config.thinkingEnabled : false,
  };
}

export class ClassifierConfigurationError extends Error {
  constructor(message = "DeepSeek 分类器尚未配置 API Key。") { super(message); this.name = "ClassifierConfigurationError"; this.code = "classifier_not_configured"; }
}
