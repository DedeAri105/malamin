import type {
  Api,
  ClientIdentity,
  Credential,
  CredentialInfo,
  CredentialStore,
  Model,
  MutableModels
} from "@earendil-works/pi-ai";
import { createProvider, withClientIdentity } from "@earendil-works/pi-ai";
import { openAICompletionsApi } from "@earendil-works/pi-ai/api/openai-completions.lazy";
import { builtinModels, getBuiltinProviders } from "@earendil-works/pi-ai/providers/all";
import {
  createId,
  notFound,
  type AiModelInfo,
  type AiProviderCredentialStatus
} from "@malamin/core";
import {
  credentialFingerprint,
  getCredentialBaseUrl,
  type ProviderVerificationRecord,
  type RecordProviderVerificationInput
} from "./credential-store";
import {
  getLiveModels as fetchProviderLiveModels,
  invalidateLiveModelsCache,
  type LiveModelsResult
} from "./live-models";

export const MALAMIN_AI_IDENTITY: ClientIdentity = {
  userAgent: { custom: "MalamIn/1.0" },
  attribution: {
    name: "malamin",
    url: "http://127.0.0.1:3040",
    categories: ["planning-agent"]
  }
};

export function createAiSessionId(): string {
  return createId("ais");
}

/**
 * Public BYOK catalog: only pure API-key providers that were verified against
 * the pi-ai registry (`providers/all.js` registers each of these factories).
 * OAuth-only / IAM providers (amazon-bedrock, azure, github-copilot,
 * openai-codex, ant-ling, baseten, ...) stay available internally as static
 * fallback metadata but are not exposed. Order is display order:
 * opencode-go and the popular providers first.
 */
export const CURATED_AI_PROVIDER_IDS = [
  "opencode-go",
  "openai",
  "anthropic",
  "google",
  "openrouter",
  "groq",
  "deepseek",
  "mistral",
  "xai"
] as const;

export type CuratedAiProviderId = (typeof CURATED_AI_PROVIDER_IDS)[number];

/** Lokal/Custom OpenAI-compatible provider (api_key optional, base_url stored). */
export const CUSTOM_OPENAI_PROVIDER_ID = "custom-openai";
export const CUSTOM_OPENAI_PROVIDER_NAME = "Lokal / Custom OpenAI-Compatible";

export const PUBLIC_AI_PROVIDER_IDS: readonly string[] = [
  ...CURATED_AI_PROVIDER_IDS,
  CUSTOM_OPENAI_PROVIDER_ID
];

const CURATED_PROVIDER_SET = new Set<string>(CURATED_AI_PROVIDER_IDS);

function loadBuiltinProviderIds(): ReadonlySet<string> {
  try {
    return new Set(getBuiltinProviders());
  } catch {
    return new Set();
  }
}

const BUILTIN_PROVIDER_IDS: ReadonlySet<string> = loadBuiltinProviderIds();

export type AiRuntime = {
  credentials: CredentialStore;
  models: MutableModels;
  listProviders: () => string[];
  hasProvider: (providerId: string) => boolean;
  listModels: (providerId: string) => AiModelInfo[];
  getModel: (providerId: string, modelId: string) => Model<Api> | undefined;
  listConfiguredCredentials: () => Promise<AiProviderCredentialStatus[]>;
  hasConfiguredCredential: (providerId: string) => Promise<boolean>;
  /** Drops the cached credential-presence answer after a BYOK write/delete. */
  invalidateConfiguredCredential: (providerId?: string) => void;
  /** Live `/models` list with static-catalog fallback (see live-models.ts). */
  getLiveModels?: (
    providerId: string,
    options?: { refresh?: boolean }
  ) => Promise<LiveModelsResult>;
  /** Persists the last connection-test result for a provider (no secrets). */
  saveProviderVerification?: (
    providerId: string,
    input: RecordProviderVerificationInput
  ) => Promise<void>;
  readProviderVerification?: (
    providerId: string
  ) => Promise<ProviderVerificationRecord | null>;
  clearProviderVerification?: (providerId: string) => Promise<void>;
  /** Synchronous stored `base_url` lookup (custom-openai); undefined when absent. */
  getStoredBaseUrl?: (providerId: string) => string | undefined;
  isPublicProvider?: (providerId: string) => boolean;
};

type VerificationCapableStore = CredentialStore & {
  recordVerification?: (
    providerId: string,
    input: RecordProviderVerificationInput
  ) => Promise<ProviderVerificationRecord>;
  readVerification?: (
    providerId: string
  ) => Promise<ProviderVerificationRecord | null>;
  clearVerification?: (providerId: string) => Promise<void>;
  readStoredBaseUrlSync?: (providerId: string) => string | undefined;
  readStoredBaseUrl?: (providerId: string) => Promise<string | undefined>;
};

/**
 * The `custom-openai` provider registered into pi-ai's model collection.
 * `Models.streamSimple` dispatches on `model.provider`/`model.api`, resolves
 * auth through this provider, and lets an auth `baseUrl` override the model's
 * — so a stored base URL applies even to a model object created earlier.
 * A key is optional (keyless local servers); when present it is sent as a
 * Bearer token by the OpenAI-completions adapter.
 */
function createCustomOpenAiProvider() {
  return createProvider({
    id: CUSTOM_OPENAI_PROVIDER_ID,
    name: CUSTOM_OPENAI_PROVIDER_NAME,
    baseUrl: "",
    auth: {
      apiKey: {
        name: "Custom OpenAI API key (opsional)",
        resolve: async ({ credential, signal }) => {
          signal.throwIfAborted();
          const apiKey =
            credential?.type === "api_key" &&
            typeof credential.key === "string" &&
            credential.key.trim().length > 0
              ? credential.key
              : undefined;
          const baseUrl = getCredentialBaseUrl(credential);
          return {
            auth: {
              ...(apiKey !== undefined ? { apiKey } : {}),
              ...(baseUrl !== undefined ? { baseUrl } : {})
            },
            source: "stored credential"
          };
        }
      }
    },
    models: [],
    api: openAICompletionsApi()
  });
}

export function createAiRuntime(options: {
  credentials: CredentialStore;
  models?: MutableModels;
}): AiRuntime {
  const { credentials } = options;
  const baseModels = options.models ?? builtinModels({ credentials });
  const models = withClientIdentity(baseModels, MALAMIN_AI_IDENTITY);

  try {
    if (
      models.getProvider(CUSTOM_OPENAI_PROVIDER_ID) === undefined &&
      typeof models.setProvider === "function"
    ) {
      models.setProvider(createCustomOpenAiProvider());
    }
  } catch {
    // Synthetic custom models still resolve via getModel below; streaming
    // through pi-ai needs the registered provider, so surface nothing here.
  }

  const verificationStore = credentials as VerificationCapableStore;
  const memoryVerification = new Map<string, ProviderVerificationRecord>();
  let customBaseUrlCache: string | undefined;
  let customBaseUrlRefresh: Promise<string | undefined> | null = null;

  const configuredCache = new Map<string, boolean>();

  function isPublicProvider(providerId: string): boolean {
    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) return true;
    if (CURATED_PROVIDER_SET.has(providerId)) {
      // Curated ids were verified against the pi-ai registry; when the
      // injected registry contains none of them (partial test registries),
      // keep them as static-catalog metadata.
      return (
        models.getProvider(providerId) !== undefined ||
        !CURATED_AI_PROVIDER_IDS.some((id) => models.getProvider(id) !== undefined)
      );
    }
    // Providers injected at runtime that are not pi-ai built-ins (tests).
    const provider = models.getProvider(providerId);
    return provider !== undefined && !BUILTIN_PROVIDER_IDS.has(providerId);
  }

  function listProviders(): string[] {
    const presentCurated = CURATED_AI_PROVIDER_IDS.filter(
      (id) => models.getProvider(id) !== undefined
    );
    const curated =
      presentCurated.length > 0 ? presentCurated : [...CURATED_AI_PROVIDER_IDS];
    const extras = models
      .getProviders()
      .map((provider) => provider.id)
      .filter(
        (id) =>
          id !== CUSTOM_OPENAI_PROVIDER_ID &&
          !CURATED_PROVIDER_SET.has(id) &&
          !BUILTIN_PROVIDER_IDS.has(id)
      )
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return [...curated, CUSTOM_OPENAI_PROVIDER_ID, ...extras];
  }

  function hasProvider(providerId: string): boolean {
    return isPublicProvider(providerId);
  }

  function listModels(providerId: string): AiModelInfo[] {
    if (!isPublicProvider(providerId)) {
      throw notFound(`Provider AI '${providerId}' tidak ditemukan di katalog.`);
    }
    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) return [];
    return models
      .getModels(providerId)
      .map((model) => ({
        id: model.id,
        name: model.name || model.id,
        contextWindow: Number.isFinite(model.contextWindow) ? Math.max(0, model.contextWindow) : 0,
        reasoning: Boolean(model.reasoning)
      }))
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /**
   * Template static model for synthesizing unknown (custom) model ids.
   * opencode-go needs its OpenAI-compatible template, because its catalog
   * spans several APIs/base URLs (`.../go/anthropic`, `.../go/google/v1beta`,
   * `.../go/openai/v1`); the openai-completions one is the generic shape.
   */
  function staticTemplateFor(providerId: string): Model<Api> | undefined {
    const list = models.getModels(providerId);
    if (list.length === 0) return undefined;
    if (providerId === "opencode-go") {
      const openAiTemplate = list.find((model) => model.api === "openai-completions");
      if (openAiTemplate) return openAiTemplate;
    }
    return list[0];
  }

  function syncStoredBaseUrl(providerId: string): string | undefined {
    try {
      return verificationStore.readStoredBaseUrlSync?.(providerId);
    } catch {
      return undefined;
    }
  }

  function syncCustomBaseUrl(): string | undefined {
    const fromStore = syncStoredBaseUrl(CUSTOM_OPENAI_PROVIDER_ID);
    if (fromStore !== undefined) {
      customBaseUrlCache = fromStore;
      return fromStore;
    }
    return customBaseUrlCache;
  }

  function refreshCustomBaseUrl(): Promise<string | undefined> {
    if (customBaseUrlRefresh) return customBaseUrlRefresh;
    customBaseUrlRefresh = (async () => {
      try {
        const syncValue = syncStoredBaseUrl(CUSTOM_OPENAI_PROVIDER_ID);
        if (syncValue !== undefined) {
          customBaseUrlCache = syncValue;
          return syncValue;
        }
        let value: string | undefined;
        if (verificationStore.readStoredBaseUrl) {
          value = await verificationStore.readStoredBaseUrl(CUSTOM_OPENAI_PROVIDER_ID);
        } else {
          value = getCredentialBaseUrl(await credentials.read(CUSTOM_OPENAI_PROVIDER_ID));
        }
        customBaseUrlCache = value;
        return value;
      } catch {
        return customBaseUrlCache;
      } finally {
        customBaseUrlRefresh = null;
      }
    })();
    return customBaseUrlRefresh;
  }

  function getModel(providerId: string, modelId: string): Model<Api> | undefined {
    if (modelId.length === 0) return undefined;
    const exact = models.getModel(providerId, modelId);
    if (exact) return exact;

    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) {
      void refreshCustomBaseUrl();
      return {
        id: modelId,
        name: modelId,
        api: "openai-completions",
        provider: CUSTOM_OPENAI_PROVIDER_ID,
        baseUrl: syncCustomBaseUrl() ?? "",
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 128_000,
        maxTokens: 8192
      };
    }

    if (!isPublicProvider(providerId)) return undefined;
    const template = staticTemplateFor(providerId);
    if (!template) return undefined;
    return { ...template, id: modelId, name: modelId };
  }

  function credentialIsConfigured(
    providerId: string,
    credential: Credential | undefined
  ): boolean {
    if (!credential) return false;
    if (credential.type !== "api_key") return true;
    const hasKey = typeof credential.key === "string" && credential.key.trim().length > 0;
    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) {
      return hasKey || getCredentialBaseUrl(credential) !== undefined;
    }
    return hasKey;
  }

  async function readRawVerification(
    providerId: string
  ): Promise<ProviderVerificationRecord | null> {
    if (verificationStore.readVerification) {
      try {
        return await verificationStore.readVerification(providerId);
      } catch {
        return memoryVerification.get(providerId) ?? null;
      }
    }
    return memoryVerification.get(providerId) ?? null;
  }

  /**
   * Effective verification for display. `fingerprint` is the current
   * credential's fingerprint, or `null` when it could not be computed
   * (record kept as-is). A mismatch means the credential changed after the
   * test ran, so the result no longer applies.
   */
  async function readEffectiveVerification(
    providerId: string,
    fingerprint: string | undefined | null
  ): Promise<ProviderVerificationRecord | null> {
    const raw = await readRawVerification(providerId);
    if (!raw || !raw.credential_fingerprint) return raw;
    if (fingerprint === null) return raw;
    return fingerprint === raw.credential_fingerprint ? raw : null;
  }

  async function listConfiguredCredentials(): Promise<AiProviderCredentialStatus[]> {
    const entries: readonly CredentialInfo[] = await credentials.list();
    const displayOrder = listProviders();
    const out: AiProviderCredentialStatus[] = [];

    for (const entry of entries) {
      if (!isPublicProvider(entry.providerId)) continue;

      let credential: Credential | undefined;
      let credentialKnown = false;
      try {
        credential = await credentials.read(entry.providerId);
        credentialKnown = true;
      } catch {
        credentialKnown = false;
      }
      // Metadata-only fallback (previous behaviour) when decryption fails.
      const configured = credentialKnown
        ? credentialIsConfigured(entry.providerId, credential)
        : true;

      if (entry.providerId === CUSTOM_OPENAI_PROVIDER_ID && credentialKnown) {
        customBaseUrlCache = getCredentialBaseUrl(credential);
      }

      const fingerprint = credentialKnown ? credentialFingerprint(credential) : null;
      const verification = await readEffectiveVerification(entry.providerId, fingerprint);

      out.push({
        provider: entry.providerId,
        type: entry.type,
        configured,
        verification_status: verification?.verification_status ?? "untested",
        verified_at: verification?.verified_at ?? null,
        last_error_category: verification?.last_error_category ?? null,
        last_latency_ms: verification?.last_latency_ms ?? null
      });
    }

    out.sort((a, b) => {
      const aIndex = displayOrder.indexOf(a.provider);
      const bIndex = displayOrder.indexOf(b.provider);
      if (aIndex !== bIndex) return aIndex - bIndex;
      return a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : 0;
    });
    return out;
  }

  async function hasConfiguredCredential(providerId: string): Promise<boolean> {
    const cached = configuredCache.get(providerId);
    if (cached !== undefined) return cached;
    const stored = await credentials.read(providerId);
    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) {
      customBaseUrlCache = getCredentialBaseUrl(stored);
    }
    const configured = credentialIsConfigured(providerId, stored);
    configuredCache.set(providerId, configured);
    return configured;
  }

  function clearVerificationBestEffort(providerId: string): void {
    memoryVerification.delete(providerId);
    try {
      // EncryptedCredentialStore.clearVerification unlinks synchronously.
      void verificationStore.clearVerification?.(providerId);
    } catch {
      // Memory fallback already cleared; disk cleanup is best-effort here.
    }
  }

  function invalidateConfiguredCredential(providerId?: string): void {
    if (providerId === undefined) {
      configuredCache.clear();
      memoryVerification.clear();
      customBaseUrlCache = undefined;
      invalidateLiveModelsCache();
      void refreshCustomBaseUrl();
      return;
    }
    configuredCache.delete(providerId);
    invalidateLiveModelsCache(providerId);
    clearVerificationBestEffort(providerId);
    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) {
      customBaseUrlCache = undefined;
      void refreshCustomBaseUrl();
    }
  }

  async function saveProviderVerification(
    providerId: string,
    input: RecordProviderVerificationInput
  ): Promise<void> {
    if (verificationStore.recordVerification) {
      await verificationStore.recordVerification(providerId, input);
      memoryVerification.delete(providerId);
      return;
    }
    const existing = memoryVerification.get(providerId);
    let fingerprint: string | undefined;
    try {
      fingerprint = credentialFingerprint(await credentials.read(providerId));
    } catch {
      fingerprint = existing?.credential_fingerprint;
    }
    memoryVerification.set(providerId, {
      providerId,
      verification_status: input.verification_status,
      verified_at:
        input.verification_status === "verified"
          ? input.verified_at
          : (existing?.verified_at ?? input.verified_at ?? null),
      last_error_category: input.last_error_category,
      last_latency_ms: input.last_latency_ms,
      ...(fingerprint !== undefined ? { credential_fingerprint: fingerprint } : {})
    });
  }

  async function readProviderVerification(
    providerId: string
  ): Promise<ProviderVerificationRecord | null> {
    let fingerprint: string | undefined | null = null;
    try {
      fingerprint = credentialFingerprint(await credentials.read(providerId));
    } catch {
      fingerprint = null;
    }
    return readEffectiveVerification(providerId, fingerprint);
  }

  async function clearProviderVerification(providerId: string): Promise<void> {
    memoryVerification.delete(providerId);
    if (verificationStore.clearVerification) {
      await verificationStore.clearVerification(providerId);
    }
  }

  async function getLiveModels(
    providerId: string,
    runtimeOptions?: { refresh?: boolean }
  ): Promise<LiveModelsResult> {
    if (!isPublicProvider(providerId)) {
      throw notFound(`Provider AI '${providerId}' tidak ditemukan di katalog.`);
    }
    let customBaseUrl: string | undefined;
    let templateBaseUrl: string | undefined;
    if (providerId === CUSTOM_OPENAI_PROVIDER_ID) {
      customBaseUrl = (await refreshCustomBaseUrl()) ?? syncCustomBaseUrl();
    } else {
      templateBaseUrl = staticTemplateFor(providerId)?.baseUrl;
    }
    let fallbackModels: AiModelInfo[];
    try {
      fallbackModels = listModels(providerId);
    } catch {
      fallbackModels = [];
    }
    return fetchProviderLiveModels({
      providerId,
      credentials,
      fallbackModels,
      customBaseUrl,
      templateBaseUrl,
      refresh: runtimeOptions?.refresh
    });
  }

  void refreshCustomBaseUrl();

  return {
    credentials,
    models,
    listProviders,
    hasProvider,
    listModels,
    getModel,
    listConfiguredCredentials,
    hasConfiguredCredential,
    invalidateConfiguredCredential,
    getLiveModels,
    saveProviderVerification,
    readProviderVerification,
    clearProviderVerification,
    getStoredBaseUrl: syncStoredBaseUrl,
    isPublicProvider
  };
}
