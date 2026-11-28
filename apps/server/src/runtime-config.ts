import { hostnameOf, localInterfaceHosts } from "./lib/network";

export type TrustProxySetting = boolean | string | string[];

export type DeploymentConfig = {
  host: string;
  port: number;
  allowedHosts: Set<string>;
  /** Exact browser origins. Empty means host-based checks for local/LAN development. */
  allowedOrigins: Set<string>;
  secureCookies: boolean;
  trustProxy: TrustProxySetting;
  apiDocs: boolean;
};

function parseBoolean(value: string | undefined, field: string): boolean | undefined {
  if (value === undefined || value.trim() === "") return undefined;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  throw new Error(`${field} harus bernilai true/false.`);
}

function parseOrigin(value: string, field: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${field} harus berupa URL origin yang valid.`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`${field} hanya mendukung http/https.`);
  }
  if (parsed.pathname !== "/" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`${field} hanya boleh berisi origin tanpa path, query, atau fragment.`);
  }
  return parsed;
}

function addHost(target: Set<string>, value: string, field: string): void {
  const trimmed = value.trim();
  if (trimmed.length === 0) return;
  if (trimmed === "*") throw new Error(`${field} tidak boleh memakai wildcard.`);

  const host = trimmed.includes("://")
    ? parseOrigin(trimmed, field).hostname.toLowerCase()
    : hostnameOf(trimmed)?.toLowerCase() ?? null;

  if (!host) throw new Error(`${field} berisi host yang tidak valid.`);
  target.add(host);
}

function parseHostList(value: string | undefined, field: string): string[] {
  if (value === undefined || value.trim() === "") return [];
  return value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function parseTrustProxy(value: string | undefined): TrustProxySetting {
  // Safe default: trust X-Forwarded-* only from a proxy on the same host
  // (Caddy/Nginx Proxy Manager on loopback). Never default to trusting every peer.
  if (value === undefined || value.trim() === "") return ["127.0.0.1", "::1"];

  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;

  const hops = value
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (hops.length === 0) return false;
  return hops.length === 1 ? hops[0]! : hops;
}

function parsePort(value: string | undefined): number {
  const port = Number(value ?? "3040");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT harus berupa angka 1-65535.");
  }
  return port;
}

/**
 * Reads deployment settings from the environment. The app itself stays opt-in:
 * local/LAN tests call `createApp()` without public origin or exact origins.
 */
export function readDeploymentConfig(env: NodeJS.ProcessEnv = process.env): DeploymentConfig {
  const allowedHosts = localInterfaceHosts();
  const allowedOrigins = new Set<string>();

  let publicOrigin: URL | null = null;
  const rawPublicOrigin = env.MALAMIN_PUBLIC_ORIGIN?.trim();
  if (rawPublicOrigin) {
    publicOrigin = parseOrigin(rawPublicOrigin, "MALAMIN_PUBLIC_ORIGIN");
    allowedHosts.add(publicOrigin.hostname.toLowerCase());
    allowedOrigins.add(publicOrigin.origin);
  }

  for (const host of parseHostList(env.MALAMIN_ALLOWED_HOSTS, "MALAMIN_ALLOWED_HOSTS")) {
    addHost(allowedHosts, host, "MALAMIN_ALLOWED_HOSTS");
  }

  for (const origin of parseHostList(env.MALAMIN_ALLOWED_ORIGINS, "MALAMIN_ALLOWED_ORIGINS")) {
    const parsed = parseOrigin(origin, "MALAMIN_ALLOWED_ORIGINS");
    allowedOrigins.add(parsed.origin);
    allowedHosts.add(parsed.hostname.toLowerCase());
  }

  const secureOverride = parseBoolean(env.MALAMIN_SECURE_COOKIES, "MALAMIN_SECURE_COOKIES");
  const hasHttpsOrigin =
    publicOrigin?.protocol === "https:" ||
    [...allowedOrigins].some((origin) => origin.startsWith("https://"));
  if (hasHttpsOrigin && secureOverride === false) {
    throw new Error("MALAMIN_SECURE_COOKIES tidak boleh false saat origin public memakai HTTPS.");
  }

  return {
    host: env.HOST?.trim() || "0.0.0.0",
    port: parsePort(env.PORT),
    allowedHosts,
    allowedOrigins,
    secureCookies: secureOverride ?? hasHttpsOrigin,
    trustProxy: parseTrustProxy(env.MALAMIN_TRUST_PROXY),
    apiDocs: parseBoolean(env.MALAMIN_ENABLE_API_DOCS, "MALAMIN_ENABLE_API_DOCS") ?? false
  };
}
