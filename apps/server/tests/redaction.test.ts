import { describe, expect, it } from "vitest";
import { redactString, redactUnknown } from "../src/ai/redaction";

describe("redaction", () => {
  it("masks common OAuth and token keys in structured payloads", () => {
    const redacted = redactUnknown({
      access_token: "access-value",
      refresh_token: "refresh-value",
      id_token: "id-value",
      client_secret: "client-value",
      nested: { session_token: "session-value" },
      safe: "keep-me"
    });

    expect(redacted).toEqual({
      access_token: "[REDACTED]",
      refresh_token: "[REDACTED]",
      id_token: "[REDACTED]",
      client_secret: "[REDACTED]",
      nested: { session_token: "[REDACTED]" },
      safe: "keep-me"
    });
  });

  it("masks JWT, GitLab, Slack, and GitHub token shapes in free text", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature123";
    const gitlab = `glpat-${"a".repeat(20)}`;
    const slack = "xoxb-1234567890-abcdefghij";
    const github = `ghp_${"b".repeat(24)}`;

    const output = redactString(
      `jwt=${jwt} gitlab=${gitlab} slack=${slack} github=${github}`
    );

    for (const secret of [jwt, gitlab, slack, github]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain("[REDACTED]");
  });
});
