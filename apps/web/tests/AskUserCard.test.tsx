import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AskUserCardQuestion } from "../src/components/hybrid/types";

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

import { AskUserCard, type AskUserCardProps } from "../src/components/hybrid/AskUserCard";

const questions: AskUserCardQuestion[] = [
  {
    id: "q1",
    prompt: "Hari ujian?",
    options: ["Senin", "Kamis"],
    allowCustom: true
  },
  {
    id: "q2",
    prompt: "Jam mulai?",
    options: ["08.00", "13.00"],
    allowCustom: true
  }
];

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
    disabled?: boolean;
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

function collectInputsByPlaceholder(node: unknown, placeholder: string): ElementLike[] {
  const results: ElementLike[] = [];
  const visit = (current: unknown) => {
    if (!current || typeof current !== "object") return;
    if (Array.isArray(current)) {
      current.forEach(visit);
      return;
    }
    const element = current as ElementLike;
    if (element.type === "input" && element.props.placeholder === placeholder) {
      results.push(element);
    }
    visit(element.props?.children);
  };
  visit(node);
  return results;
}

function render(props: AskUserCardProps) {
  harness.index = 0;
  return AskUserCard(props);
}

describe("AskUserCard", () => {
  beforeEach(() => {
    harness.active = true;
    harness.index = 0;
    harness.states = [];
  });

  it("keeps Lanjutkan disabled until every question is answered", () => {
    const tree = render({ questions, onSubmit: vi.fn() });
    const submit = findButton(tree, "Lanjutkan");
    expect(submit).not.toBeNull();
    expect(submit!.props.disabled).toBe(true);
  });

  it("selects chips and submits the selected answers", () => {
    const onSubmit = vi.fn();
    let tree = render({ questions, onSubmit });

    findButton(tree, "Senin")!.props.onClick!();
    tree = render({ questions, onSubmit });
    findButton(tree, "13.00")!.props.onClick!();
    tree = render({ questions, onSubmit });
    const submit = findButton(tree, "Lanjutkan")!;
    expect(submit.props.disabled).toBe(false);
    submit.props.onClick!();

    expect(onSubmit).toHaveBeenCalledWith({ q1: "Senin", q2: "13.00" });
  });

  it("accepts free text and shows the answer summary after submission", () => {
    const onSubmit = vi.fn();
    let tree = render({ questions, onSubmit });

    collectInputsByPlaceholder(tree, "Atau ketik sendiri...")[0]!.props.onChange!({
      target: { value: "Rabu 10.00" }
    });
    tree = render({ questions, onSubmit });
    collectInputsByPlaceholder(tree, "Atau ketik sendiri...")[1]!.props.onChange!({
      target: { value: "Setelah kuliah" }
    });
    tree = render({ questions, onSubmit });
    findButton(tree, "Lanjutkan")!.props.onClick!();

    expect(onSubmit).toHaveBeenCalledWith({
      q1: "Rabu 10.00",
      q2: "Setelah kuliah"
    });

    tree = render({ questions, onSubmit });
    const text = collectText(tree);
    expect(text).toContain("Jawaban terkirim");
    expect(text).toContain("Rabu 10.00");
    expect(text).toContain("Setelah kuliah");
  });
});
