// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    createPairingToken: vi.fn()
  };
});

import {
  buildPairingPayload,
  formatPairingCountdown,
  MobilePairingSection,
  renderPairingQrSvg,
  type PairingTokenView
} from "../src/components/MobilePairingSection";
import { createPairingToken } from "../src/api/client";

const pairing: PairingTokenView = {
  token: "pair_tok_abc",
  expires_at: "2026-01-01T10:05:00Z",
  pairing_url_hint: "http://192.168.1.20:3040/v1/auth/pair"
};

describe("MobilePairingSection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("builds a deep-link payload from the server hint and keeps the token when no hint exists", () => {
    const payload = buildPairingPayload(pairing);
    expect(payload.startsWith("malamin://pair?v=1&base=")).toBe(true);
    expect(payload).toContain(encodeURIComponent("http://192.168.1.20:3040"));
    expect(payload).toContain(encodeURIComponent("pair_tok_abc"));
    expect(buildPairingPayload({ token: "pair_tok_abc", expires_at: pairing.expires_at })).toBe(
      "pair_tok_abc"
    );
  });

  it("renders a valid QR SVG for the pairing payload", () => {
    const svg = renderPairingQrSvg(buildPairingPayload(pairing));
    expect(svg.trimStart().startsWith("<svg")).toBe(true);
    expect(svg).toContain("</svg>");
  });

  it("counts down to expiry with fake timers", () => {
    expect(formatPairingCountdown(pairing.expires_at, Date.now())).toBe("05:00");
    vi.advanceTimersByTime(65_000);
    expect(formatPairingCountdown(pairing.expires_at, Date.now())).toBe("03:55");
    vi.advanceTimersByTime(4 * 60_000);
    expect(formatPairingCountdown(pairing.expires_at, Date.now())).toBe("Kedaluwarsa");
  });

  it("generates a pairing token and renders the QR, text code, and countdown", async () => {
    vi.mocked(createPairingToken).mockResolvedValue(pairing);
    render(<MobilePairingSection />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Buat Kode QR Pairing/ }));
    });

    expect(createPairingToken).toHaveBeenCalledTimes(1);
    const qr = screen.getByRole("img");
    expect(qr.innerHTML).toContain("<svg");
    expect(screen.getByText("pair_tok_abc")).toBeTruthy();
    expect(screen.getByText(/Berlaku 05:00/)).toBeTruthy();
    expect(screen.getByText(/192\.168\.1\.20:3040/)).toBeTruthy();
  });

  it("shows the regenerate action once the token is expired", async () => {
    vi.setSystemTime(new Date("2026-01-01T10:06:00Z"));
    vi.mocked(createPairingToken).mockResolvedValue(pairing);
    render(<MobilePairingSection />);

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Buat Kode QR Pairing/ }));
    });

    expect(screen.getByText("Token kedaluwarsa")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Buat Ulang Kode QR/ })).toBeTruthy();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
