import { getKeywordClassifierConfig } from "./classifier-config.mjs";
import { DeepSeekKeywordClassifier } from "./deepseek-classifier.mjs";
import { classifyKeywords as mockClassifyKeywords } from "./mock-classifier.mjs";

export function createKeywordClassifier({ config = getKeywordClassifierConfig(), deepseekClient, deepseekClientFactory, sleepFn } = {}) {
  if (config.provider === "deepseek") return new DeepSeekKeywordClassifier({ config, client: deepseekClient, clientFactory: deepseekClientFactory, sleepFn });
  return { config: { ...config, provider: "mock", model: "mock-keyword-classifier-v1", batchSize: 20, promptVersion: "mock-classifier-v1" }, async classifyKeywords(input) { return { items: mockClassifyKeywords(input), invalid: [], usage: {}, requestId: "", attempts: 0 }; } };
}
