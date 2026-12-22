import "expo-sqlite/localStorage/install";
import { gameLogger } from "../../utils/gameLogger";
import {
  DEFAULT_API_URL,
  DEFAULT_MODEL_SENTINEL,
  isDefaultModelSelection,
} from "./llmModels";

export const LLM_CONFIG_STORAGE_KEY = "tractor_llm_config";

export interface LLMConfig {
  enabled: boolean;
  apiKey: string;
  model: string;
  apiUrl: string;
  timeoutMs: number;
  applyToPlayers: string[];
}

export const DEFAULT_LLM_CONFIG: LLMConfig = {
  enabled: false,
  apiKey: "",
  model: DEFAULT_MODEL_SENTINEL,
  apiUrl: DEFAULT_API_URL,
  timeoutMs: 20000,
  applyToPlayers: ["bot1", "bot2", "bot3"],
};

// Raw-string-keyed memory cache: avoids repeated JSON.parse while staying
// coherent when tests mock `localStorage.getItem` directly.
let cachedRawValue: string | null | undefined = undefined;
let cachedConfig: LLMConfig | null = null;
let configVersion = 0;

const configChangeListeners = new Set<() => void>();

export function registerLLMConfigChangeListener(
  listener: () => void,
): () => void {
  configChangeListeners.add(listener);
  return () => {
    configChangeListeners.delete(listener);
  };
}

export function getLLMConfigVersion(): number {
  return configVersion;
}

export function invalidateLLMConfigCache(): void {
  cachedRawValue = undefined;
  cachedConfig = null;
}

function cloneConfig(config: LLMConfig): LLMConfig {
  return {
    ...config,
    applyToPlayers: [...config.applyToPlayers],
  };
}

/**
 * Retrieve the active LLM configuration.
 * Source of truth is localStorage (set via the in-app settings UI).
 * Falls back to DEFAULT_LLM_CONFIG only — never reads from .env.
 */
export function getLLMConfig(): LLMConfig {
  try {
    if (typeof localStorage !== "undefined" && localStorage !== null) {
      const stored = localStorage.getItem(LLM_CONFIG_STORAGE_KEY);
      if (stored === cachedRawValue && cachedConfig !== null) {
        return cloneConfig(cachedConfig);
      }
      if (stored) {
        const savedConfig = JSON.parse(stored) as Partial<LLMConfig>;
        const rawModel = savedConfig.model ?? "";
        // Default sentinel + legacy concrete default id normalize to sentinel;
        // any other non-empty id is preserved as a user-supplied OpenRouter id.
        const model = isDefaultModelSelection(rawModel)
          ? DEFAULT_MODEL_SENTINEL
          : rawModel.trim();
        const normalized: LLMConfig = {
          enabled: savedConfig.enabled ?? DEFAULT_LLM_CONFIG.enabled,
          apiKey: savedConfig.apiKey ?? DEFAULT_LLM_CONFIG.apiKey,
          model,
          apiUrl: savedConfig.apiUrl || DEFAULT_LLM_CONFIG.apiUrl,
          timeoutMs: savedConfig.timeoutMs || DEFAULT_LLM_CONFIG.timeoutMs,
          applyToPlayers:
            savedConfig.applyToPlayers || DEFAULT_LLM_CONFIG.applyToPlayers,
        };
        cachedRawValue = stored;
        cachedConfig = normalized;
        return cloneConfig(normalized);
      }
      cachedRawValue = stored;
      cachedConfig = { ...DEFAULT_LLM_CONFIG };
      return cloneConfig(cachedConfig);
    }
  } catch (error) {
    gameLogger.warn("llm_config_storage_read_error", { error });
  }

  return cloneConfig(DEFAULT_LLM_CONFIG);
}

/**
 * Save LLM configuration to localStorage
 */
export function saveLLMConfig(config: LLMConfig): void {
  try {
    if (typeof localStorage !== "undefined" && localStorage !== null) {
      const serialized = JSON.stringify(config);
      localStorage.setItem(LLM_CONFIG_STORAGE_KEY, serialized);
      invalidateLLMConfigCache();
      configVersion++;
      configChangeListeners.forEach((listener) => {
        try {
          listener();
        } catch {
          // Ignore listener errors during config update
        }
      });
      gameLogger.info("llm_config_saved", {
        enabled: config.enabled,
        model: config.model,
      });
    }
  } catch (error) {
    gameLogger.error("llm_config_save_error", { error });
  }
}

/**
 * Helper to quickly check if LLM decisions are enabled
 */
export function isLLMEnabled(): boolean {
  const config = getLLMConfig();
  return config.enabled && !!config.apiKey;
}
