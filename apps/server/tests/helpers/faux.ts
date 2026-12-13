import { fauxProvider, type FauxProviderHandle, type MutableModels } from "@earendil-works/pi-ai";
import { builtinModels } from "@earendil-works/pi-ai/providers/all";
import { EncryptedCredentialStore } from "../../src/ai/credential-store";
import { createEnvMasterKeyProtector } from "../../src/ai/env-key-protector";
import { TEST_MASTER_KEY } from "../support";

type FauxModel = {
  id: string;
  name: string;
  contextWindow: number;
  reasoning?: boolean;
};

const DEFAULT_MODELS: FauxModel[] = [
  { id: "faux-chat-1", name: "Faux Chat 1", contextWindow: 32_000 },
  { id: "faux-reason-1", name: "Faux Reason 1", reasoning: true, contextWindow: 32_000 }
];

/** Credentials + model catalog backed by the deterministic faux provider. */
export function createFauxRuntime(
  credentialsDir: string,
  options: { tokensPerSecond?: number; models?: FauxModel[] } = {}
): {
  credentials: EncryptedCredentialStore;
  faux: FauxProviderHandle;
  models: MutableModels;
} {
  const credentials = new EncryptedCredentialStore(
    credentialsDir,
    createEnvMasterKeyProtector(TEST_MASTER_KEY)
  );
  const faux = fauxProvider({
    provider: "faux-ai",
    models: options.models ?? DEFAULT_MODELS,
    tokensPerSecond: options.tokensPerSecond ?? 100_000
  });
  const models = builtinModels({ credentials });
  models.setProvider(faux.provider);
  return { credentials, faux, models };
}
