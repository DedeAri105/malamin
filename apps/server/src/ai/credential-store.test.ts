import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DpapiCredentialStore } from "./credential-store";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "malamin-cred-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("DpapiCredentialStore", () => {
  it("persists credentials encrypted at rest across fresh store instances and never writes plaintext keys", async () => {
    const dir = createTempDir();
    const secretKey = "sk-dpapi-roundtrip-sentinel-9876543210";

    const store1 = new DpapiCredentialStore(dir);
    await store1.modify("openai", async () => ({
      type: "api_key",
      key: secretKey
    }));

    const files = readdirSync(dir);
    expect(files).toEqual(["openai.cred.json"]);

    const diskContent = readFileSync(join(dir, "openai.cred.json"), "utf8");
    expect(diskContent).not.toContain(secretKey);
    expect(diskContent).not.toContain(Buffer.from(secretKey, "utf8").toString("base64"));

    const parsedDisk = JSON.parse(diskContent) as Record<string, unknown>;
    expect(typeof parsedDisk.wrappedKey).toBe("string");
    expect(typeof parsedDisk.ciphertext).toBe("string");
    expect(parsedDisk.ciphertext).not.toBe(secretKey);

    // Fresh store instance (simulating server restart)
    const store2 = new DpapiCredentialStore(dir);
    const loaded = await store2.read("openai");
    expect(loaded).toEqual({
      type: "api_key",
      key: secretKey
    });

    const listed = await store2.list();
    expect(listed).toEqual([{ providerId: "openai", type: "api_key" }]);
    expect(JSON.stringify(listed)).not.toContain(secretKey);
  });

  it("deletes both ciphertext and wrapped key on delete", async () => {
    const dir = createTempDir();
    const store = new DpapiCredentialStore(dir);

    await store.modify("anthropic", async () => ({
      type: "api_key",
      key: "sk-ant-delete-me-1234567890"
    }));
    expect(readdirSync(dir)).toEqual(["anthropic.cred.json"]);

    await store.delete("anthropic");
    expect(readdirSync(dir)).toEqual([]);
    expect(await store.read("anthropic")).toBeUndefined();
    expect(await store.list()).toEqual([]);
  });
});
