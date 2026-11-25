import { createId, type Account } from "@malamin/core";
import type { SessionRow } from "../repositories/accounts";
import { randomToken, sha256Hex } from "../http/security";

export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export function buildSession(
  accountId: string,
  deviceName: string,
  platform: string,
  createdAt: string
): { token: string; row: SessionRow } {
  const token = randomToken();
  return {
    token,
    row: {
      id: createId("ses"),
      account_id: accountId,
      token_hash: sha256Hex(token),
      device_name: deviceName,
      platform,
      created_at: createdAt,
      last_used_at: createdAt,
      expires_at: new Date(Date.parse(createdAt) + SESSION_LIFETIME_MS).toISOString(),
      revoked_at: null
    }
  };
}

export function sessionResponse(token: string, row: SessionRow, account: Account) {
  return {
    token,
    expires_at: row.expires_at,
    account
  };
}
