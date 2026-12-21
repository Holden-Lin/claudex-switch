import type { ClaudeApiProfileConfig } from "../../types";

export const VERCEL_CLAUDE_BASE_URL = "https://ai-gateway.vercel.sh/claude-code";

export function vercelTokenPassConfig(token: string, model: string): ClaudeApiProfileConfig {
  if (!token.trim()) throw new Error("Gateway Key cannot be empty");
  if (!model.trim()) throw new Error("Default model cannot be empty");
  return {
    apiKey: "",
    authToken: token.trim(),
    baseUrl: VERCEL_CLAUDE_BASE_URL,
    model: model.trim(),
    defaultFableModel: model.trim(),
    defaultOpusModel: model.trim(),
    defaultSonnetModel: model.trim(),
    defaultHaikuModel: model.trim(),
    subagentModel: model.trim(),
    env: {
      CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: "1",
      ANTHROPIC_SMALL_FAST_MODEL: model.trim(),
      CLAUDE_CODE_AUTO_MODE_MODEL: model.trim(),
    },
  };
}
