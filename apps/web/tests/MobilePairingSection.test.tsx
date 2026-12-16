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
  pairingServerOrigin,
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

  it("builds a deep-link payload with server and token using the server hint on localhost", () => {
    const payload = buildPairingPayload(pairing);
    expect(payload.startsWith("malamin://pair?server=")).toBe(true);
    expect(payload).toContain(`server=${encodeURIComponent("http://192.168.1.20:3040")}`);
    expect(payload).toContain(encodeURIComponent("pair_tok_abc"));
    expect(payload).not.toContain("&base=");
  });

  it("uses the browser origin when it is authoritative, including HTTPS behind a proxy", () => {
    const httpsPayload = buildPairingPayload(
      { ...pairing, pairing_url_hint: "http://malamin.wawuhost.my.id/v1/auth/pair" },
      "https://malamin.wawuhost.my.id/settings"
    );
    expect(httpsPayload).toContain(
      `server=${encodeURIComponent("https://malamin.wawuhost.my.id")}`
    );
    expect(httpsPayload).not.toContain(encodeURIComponent("http://malamin.wawuhost.my.id"));
    expect(pairingServerOrigin("http://192.168.1.20:3040/v1/auth/pair", "https://malamin.wawuhost.my.id/settings")).toBe(
      "https://malamin.wawuhost.my.id"
    );
    expect(buildPairingPayload({ token: "pair_tok_abc", expires_at: pairing.expires_at }, "https://malamin.example/app")).toBe(
      "malamin://pair?server=https%3A%2F%2Fmalamin.example&token=pair_tok_abc"
    );
  });

  it("renders a valid, explicitly sized QR SVG for the pairing payload", () => {
    const svg = renderPairingQrSvg(buildPairingPayload(pairing));
    expect(svg.trimStart().startsWith("<svg")).toBe(true);
    expect(svg).toContain("</svg>");
    expect(svg).toContain('role="img"');
    expect(svg).toContain('aria-label="Kode QR pairing MalamIn"');
    expect(svg).toContain('width="184"');
    expect(svg).toContain('height="184"');
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain('fill="white"');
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
    const qr = screen.getByRole("img", { name: "Kode QR pairing MalamIn" });
    expect(qr.tagName.toLowerCase()).toBe("svg");
    expect(qr.getAttribute("width")).toBe("184");
    expect(qr.getAttribute("height")).toBe("184");
    expect(qr.getAttribute("viewBox")).toMatch(/^0 0 \d+ \d+$/);
    expect(qr.innerHTML).toContain("<rect");
    expect(qr.innerHTML).toContain("<path");
    expect(screen.getByText("pair_tok_abc")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Salin" })).toBeTruthy();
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
