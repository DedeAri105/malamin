import type * as ClientModule from "../src/api/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { harness } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    states: [] as unknown[]
  }
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    createPairingToken: vi.fn()
  };
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      if (!harness.active) return actual.useState(initial);
      const idx = harness.hookIndex++;
      if (!(idx in harness.states)) {
        harness.states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const current = harness.states[idx] as T;
        harness.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      };
      return [harness.states[idx] as T, setState] as const;
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
    }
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

interface TestElement {
  type?: unknown;
  props?: Record<string, unknown>;
}

function findElement(
  node: unknown,
  predicate: (element: TestElement) => boolean
): TestElement | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  const element = node as TestElement;
  if (predicate(element)) return element;
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
  } else if (children) {
    return findElement(children, predicate);
  }
  return null;
}

function collectText(node: unknown): string {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  const element = node as TestElement;
  return collectText(element.props?.children);
}

function innerHtmlOf(element: TestElement): string {
  const value = element.props?.dangerouslySetInnerHTML;
  if (value && typeof value === "object" && "__html" in value) {
    return String(value.__html);
  }
  return "";
}

function findButton(tree: unknown, label: string): TestElement {
  const button = findElement(
    tree,
    (element) =>
      typeof element.type === "function" &&
      typeof element.props?.onClick === "function" &&
      collectText(element.props?.children).includes(label)
  );
  expect(button).not.toBeNull();
  return button!;
}

function seedPairing(opts: { pairing?: PairingTokenView | null; nowMs?: number }) {
  // Hook order: 0 pairing, 1 loading, 2 error, 3 nowMs, 4 copied.
  harness.states[0] = opts.pairing ?? null;
  harness.states[1] = false;
  harness.states[2] = null;
  harness.states[3] = opts.nowMs ?? Date.now();
  harness.states[4] = false;
}

function renderTree(): unknown {
  harness.active = true;
  harness.hookIndex = 0;
  const tree = MobilePairingSection();
  harness.active = false;
  return tree;
}

const pairing: PairingTokenView = {
  token: "pair_tok_abc",
  expires_at: "2026-01-01T10:05:00Z",
  pairing_url_hint: "http://192.168.1.20:3040/v1/auth/pair"
};

describe("MobilePairingSection", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T10:00:00Z"));
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    vi.clearAllMocks();
  });

  afterEach(() => {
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
    seedPairing({ pairing: null });

    const button = findButton(renderTree(), "Buat Kode QR Pairing");
    await (button.props!.onClick as () => Promise<void>)();

    expect(createPairingToken).toHaveBeenCalledTimes(1);
    expect(harness.states[0]).toMatchObject({ token: "pair_tok_abc" });

    const tree = renderTree();
    const text = collectText(tree);
    const qr = findElement(tree, (element) => element.props?.role === "img");
    expect(qr).not.toBeNull();
    expect(innerHtmlOf(qr!)).toContain("<svg");
    expect(text).toContain("pair_tok_abc");
    expect(text).toContain("Berlaku 05:00");
    expect(text).toContain("192.168.1.20:3040");
  });

  it("shows the regenerate action once the token is expired", () => {
    vi.setSystemTime(new Date("2026-01-01T10:06:00Z"));
    seedPairing({ pairing, nowMs: Date.now() });
    harness.active = true;
    harness.hookIndex = 0;
    const html = renderToStaticMarkup(<MobilePairingSection />);
    harness.active = false;

    expect(html).toContain("Buat Ulang Kode QR");
    expect(html).toContain("Token kedaluwarsa");
    expect(html).not.toContain('role="img"');
  });
});
