import type { FastifyRequest } from "fastify";

export function randomToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export function sha256Hex(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

export async function hashPin(pin: string): Promise<string> {
  return Bun.password.hash(pin, { algorithm: "argon2id" });
}

export async function verifyPin(pin: string, hash: string): Promise<boolean> {
  return Bun.password.verify(pin, hash);
}

function sanitizeDeviceName(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[\u0000-\u001f<>]/g, " ").trim().slice(0, 80);
  return cleaned.length > 0 ? cleaned : null;
}

export function deviceMetadata(request: FastifyRequest): { deviceName: string; platform: string } {
  const header = request.headers["x-device-name"];
  const deviceName = sanitizeDeviceName(typeof header === "string" ? header : undefined);

  const userAgent = request.headers["user-agent"] ?? "";
  const platform = /android/i.test(userAgent)
    ? "android"
    : /iphone|ipad|ios/i.test(userAgent)
      ? "ios"
      : /windows/i.test(userAgent)
        ? "windows"
        : /macintosh|mac os/i.test(userAgent)
          ? "macos"
          : /linux/i.test(userAgent)
            ? "linux"
            : "web";

  return { deviceName: deviceName ?? "Web Browser", platform };
}
