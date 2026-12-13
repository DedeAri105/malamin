import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProposalPreviewModel } from "../src/components/hybrid/types";

const harness = vi.hoisted(() => ({
  active: false,
  index: 0,
  states: [] as unknown[]
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      if (!harness.active) return actual.useState(initial);
      const idx = harness.index++;
      if (!(idx in harness.states)) {
        harness.states[idx] =
          typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const current = harness.states[idx] as T;
        harness.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(current) : next;
      };
      return [harness.states[idx] as T, setState] as const;
    }
  };
});

import {
  ProposalPreviewCard,
  type ProposalPreviewCardProps
} from "../src/components/hybrid/ProposalPreviewCard";

const preview: ProposalPreviewModel = {
  proposalId: "aprop_1",
  title: "Rencana belajar ujian",
  summary: "3 blok disusun mengelilingi acara ujian.",
  kind: "strategy_plan",
  anchorEvent: {
    title: "Ujian SPK",
    startAt: "2026-12-14T02:00:00Z",
    endAt: "2026-12-14T04:00:00Z"
  },
  blocks: [
    {
      id: "blk_1",
      title: "Latihan soal",
      startAt: "2026-12-14T04:30:00Z",
      endAt: "2026-12-14T05:30:00Z",
      reason: "Ditempatkan setelah ujian agar materi masih segar.",
      enabledByDefault: true,
      editable: true
    },
    {
      id: "blk_2",
      title: "Review catatan",
      startAt: "2026-12-14T06:00:00Z",
      endAt: "2026-12-14T07:00:00Z",
      reason: "Malam hari lebih tenang untuk mengulang.",
      enabledByDefault: true,
      editable: true
    }
  ],
  hasConflict: true,
  displacedCount: 1
};

function collectText(node: unknown): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (node && typeof node === "object") {
    const element = node as { props?: { children?: unknown } };
    return collectText(element.props?.children);
  }
  return "";
}

type ElementLike = {
  type?: unknown;
  props: Record<string, unknown> & {
    children?: unknown;
    onClick?: () => unknown;
    onChange?: (event: { target: { value: string } }) => void;
    onSubmit?: (event: { preventDefault: () => void }) => void;
  };
};

function findElement(
  node: unknown,
  predicate: (element: ElementLike) => boolean
): ElementLike | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findElement(child, predicate);
      if (found) return found;
    }
    return null;
  }
  const element = node as ElementLike;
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

function findButton(node: unknown, label: string): ElementLike | null {
  return findElement(
    node,
    (element) =>
      (element.type === "button" || typeof element.type === "function") &&
      typeof element.props.onClick === "function" &&
      collectText(element.props.children).includes(label)
  );
}

function baseProps(
  overrides: Partial<ProposalPreviewCardProps> = {}
): ProposalPreviewCardProps {
  return {
    preview,
    timezone: "Asia/Jakarta",
    onApply: vi.fn(),
    onRevise: vi.fn(),
    onCancel: vi.fn(),
    ...overrides
  };
}

function render(props: ProposalPreviewCardProps) {
  harness.index = 0;
  return ProposalPreviewCard(props);
}

describe("ProposalPreviewCard", () => {
  beforeEach(() => {
    harness.active = true;
    harness.index = 0;
    harness.states = [];
  });

  it("renders the anchor event, chronological blocks, reasons, and conflict banner", () => {
    const tree = render(baseProps());
    const text = collectText(tree);
    expect(text).toContain("Acara Tetap");
    expect(text).toContain("Ujian SPK");
    expect(text).toContain("Latihan soal");
    expect(text).toContain("Ditempatkan setelah ujian agar materi masih segar.");
    expect(text).toContain("Review catatan");
    expect(text).toContain("Ada bentrok dengan jadwal lain");
    expect(text).toContain("1 jadwal lama akan tergeser");
  });

  it("applies the default full selection", () => {
    const onApply = vi.fn();
    const tree = render(baseProps({ onApply }));

    findButton(tree, "Terapkan ke Kalender")!.props.onClick!();

    expect(onApply).toHaveBeenCalledWith({
      blockIds: ["blk_1", "blk_2"],
      times: {}
    });
  });

  it("routes adjusted selections through an AI revision instead of dropping them", () => {
    const onApply = vi.fn();
    const onRevise = vi.fn();
    let tree = render(baseProps({ onApply, onRevise }));

    const firstCheckbox = findElement(
      tree,
      (element) =>
        element.type === "input" && element.props["aria-label"] === "Aktifkan Latihan soal"
    )!;
    (firstCheckbox.props.onChange as () => void)();

    tree = render(baseProps({ onApply, onRevise }));
    findButton(tree, "Sesuaikan dengan AI")!.props.onClick!();

    expect(onApply).not.toHaveBeenCalled();
    expect(onRevise).toHaveBeenCalledTimes(1);
    expect(String(onRevise.mock.calls[0]?.[0])).toContain("lewati Latihan soal");
  });

  it("sends an inline revision instruction to the AI", () => {
    const onRevise = vi.fn();
    let tree = render(baseProps({ onRevise }));

    findButton(tree, "Minta AI Ubah")!.props.onClick!();
    tree = render(baseProps({ onRevise }));

    const input = findElement(
      tree,
      (element) =>
        element.type === "input" &&
        element.props["aria-label"] === "Instruksi perubahan untuk AI"
    )!;
    (input.props.onChange as (event: { target: { value: string } }) => void)({
      target: { value: "geser ke malam" }
    });
    tree = render(baseProps({ onRevise }));
    const form = findElement(tree, (element) => element.type === "form")!;
    (form.props.onSubmit as (event: { preventDefault: () => void }) => void)({
      preventDefault: () => undefined
    });

    expect(onRevise).toHaveBeenCalledWith("geser ke malam");
  });

  it("offers Chat escalation only when the callback is provided", () => {
    const onEscalateToChat = vi.fn();
    let tree = render(baseProps({ onEscalateToChat }));
    findButton(tree, "Lanjut diskusi di Chat")!.props.onClick!();
    expect(onEscalateToChat).toHaveBeenCalledTimes(1);

    tree = render(baseProps());
    expect(findButton(tree, "Lanjut diskusi di Chat")).toBeNull();
  });
});
