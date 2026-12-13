import type {
  Api,
  ClientIdentity,
  CredentialInfo,
  CredentialStore,
  Model,
  MutableModels
} from "@earendil-works/pi-ai";
import { withClientIdentity } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { createId, notFound, type AiModelInfo, type AiProviderCredentialStatus } from "@malamin/core";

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
};

export function createAiRuntime(options: {
  credentials: CredentialStore;
  models?: MutableModels;
}): AiRuntime {
  const { credentials } = options;
  const baseModels = options.models ?? builtinModels({ credentials });
  const models = withClientIdentity(baseModels, MALAMIN_AI_IDENTITY);

  function listProviders(): string[] {
    return models
      .getProviders()
      .map((provider) => provider.id)
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  function hasProvider(providerId: string): boolean {
    return models.getProvider(providerId) !== undefined;
  }

  function listModels(providerId: string): AiModelInfo[] {
    if (!hasProvider(providerId)) {
      throw notFound(`Provider AI '${providerId}' tidak ditemukan di katalog.`);
    }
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

  function getModel(providerId: string, modelId: string): Model<Api> | undefined {
    return models.getModel(providerId, modelId);
  }

  async function listConfiguredCredentials(): Promise<AiProviderCredentialStatus[]> {
    const entries: readonly CredentialInfo[] = await credentials.list();
    return entries
      .map((entry) => ({
        provider: entry.providerId,
        type: entry.type,
        configured: true as const
      }))
      .sort((a, b) => (a.provider < b.provider ? -1 : a.provider > b.provider ? 1 : 0));
  }

  const configuredCache = new Map<string, boolean>();

  async function hasConfiguredCredential(providerId: string): Promise<boolean> {
    const cached = configuredCache.get(providerId);
    if (cached !== undefined) return cached;
    const stored = await credentials.read(providerId);
    const configured = stored
      ? stored.type !== "api_key" ||
        (typeof stored.key === "string" && stored.key.trim().length > 0)
      : false;
    configuredCache.set(providerId, configured);
    return configured;
  }

  function invalidateConfiguredCredential(providerId?: string): void {
    if (providerId === undefined) configuredCache.clear();
    else configuredCache.delete(providerId);
  }

  return {
    credentials,
    models,
    listProviders,
    hasProvider,
    listModels,
    getModel,
    listConfiguredCredentials,
    hasConfiguredCredential,
    invalidateConfiguredCredential
  };
}
