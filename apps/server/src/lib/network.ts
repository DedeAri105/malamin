import { networkInterfaces } from "node:os";

const LOOPBACK_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]"] as const;

export function localInterfaceHosts(): Set<string> {
  const hosts = new Set<string>(LOOPBACK_HOSTS);
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === "IPv4" && !entry.internal) hosts.add(entry.address);
    }
  }
  return hosts;
}

export function hostnameOf(host: string): string | null {
  const trimmed = host.trim().toLowerCase();
  if (trimmed.startsWith("[")) {
    const end = trimmed.indexOf("]");
    if (end === -1) return null;
    return trimmed.slice(0, end + 1);
  }
  const colon = trimmed.lastIndexOf(":");
  return colon === -1 ? trimmed : trimmed.slice(0, colon);
}

export function isAllowedHost(host: string | undefined, allowedHosts: Set<string>): boolean {
  if (!host) return false;
  const hostname = hostnameOf(host);
  return hostname !== null && allowedHosts.has(hostname);
}

export function isAllowedOrigin(
  origin: string | undefined,
  allowedHosts: Set<string>,
  allowedOrigins: Set<string>
): boolean {
  if (origin === undefined) return true;
  if (origin === "null" || origin === "") return false;

  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (allowedOrigins.size > 0) {
    return allowedOrigins.has(parsed.origin);
  }
  return isAllowedHost(parsed.host, allowedHosts);
}

export function lanAddresses(port: number): string[] {
  return [...localInterfaceHosts()]
    .filter((host) => !LOOPBACK_HOSTS.includes(host as (typeof LOOPBACK_HOSTS)[number]))
    .sort()
    .map((host) => `http://${host}:${port}`);
}
