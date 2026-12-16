import { describe, expect, it, vi } from "vitest";
import {
  AutoAppliedReceiptCard,
  type AutoAppliedReceiptCardProps
} from "../src/components/hybrid/AutoAppliedReceiptCard";
import type { ReceiptCardModel } from "../src/components/hybrid/types";

const receipt: ReceiptCardModel = {
  receiptId: "rct_1",
  title: "Belajar kalkulus",
  startAt: "2026-12-14T02:00:00Z",
  endAt: "2026-12-14T03:00:00Z",
  flexibility: "fixed",
  summary: "Blok belajar tercatat dan bisa dibatalkan.",
  undoable: true,
  proposalId: "aprop_1"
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

function render(overrides: Partial<AutoAppliedReceiptCardProps> = {}) {
  return AutoAppliedReceiptCard({
    receipt,
    timezone: "Asia/Jakarta",
    ...overrides
  });
}

describe("AutoAppliedReceiptCard", () => {
  it("shows the recorded badge, schedule, flexibility label, and actions", () => {
    const text = collectText(render({ onUndo: vi.fn(), onEdit: vi.fn() }));
    expect(text).toContain("Tercatat");
    expect(text).toContain("Belajar kalkulus");
    expect(text).toContain("Tetap");
    expect(text).toContain("09.00–10.00");
    expect(text).toContain("Batalkan");
    expect(text).toContain("Ubah");
  });

  it("labels flexible blocks and omits actions that have no handler", () => {
    const text = collectText(
      render({ receipt: { ...receipt, flexibility: "flexible" } })
    );
    expect(text).toContain("Fleksibel");
    expect(text).not.toContain("Batalkan");
    expect(text).not.toContain("Ubah");
  });

  it("wires Undo and Edit to the receipt id", () => {
    const onUndo = vi.fn();
    const onEdit = vi.fn();
    const tree = render({ onUndo, onEdit });

    findButton(tree, "Batalkan")!.props.onClick!();
    findButton(tree, "Ubah")!.props.onClick!();

    expect(onUndo).toHaveBeenCalledWith("rct_1");
    expect(onEdit).toHaveBeenCalledWith("rct_1");
  });

  it("surfaces an undo error next to the actions", () => {
    const text = collectText(render({ undoError: "Undo gagal diproses." }));
    expect(text).toContain("Undo gagal diproses.");
  });

  it("renders a pending strategy as waiting for approval instead of Tercatat + Tetap", () => {
    const text = collectText(
      render({
        receipt: {
          ...receipt,
          title: "Deadline tugas Grid and Co",
          flexibility: "fixed",
          kind: "strategy_plan",
          status: "pending",
          summary: "Strategi berisi 5 blok (660 menit) menunggu persetujuan.",
          undoable: false
        },
        onUndo: vi.fn(),
        onEdit: vi.fn()
      })
    );
    expect(text).toContain("Menunggu Persetujuan");
    expect(text).toContain("Strategi berisi 5 blok (660 menit) menunggu persetujuan.");
    expect(text).not.toContain("Tercatat");
    expect(text).not.toContain("Tetap");
    expect(text).not.toContain("Batalkan");
    expect(text).not.toContain("Ubah");
  });

  it("labels an applied strategy plan as Strategi rather than Tetap", () => {
    const text = collectText(
      render({
        receipt: {
          ...receipt,
          title: "Deadline tugas Grid and Co",
          flexibility: "fixed",
          kind: "strategy_plan",
          status: "applied",
          summary: "Strategi berisi 5 blok (660 menit) sudah diterapkan."
        }
      })
    );
    expect(text).toContain("Tercatat");
    expect(text).toContain("Strategi");
    expect(text).not.toContain("Tetap");
  });
});
