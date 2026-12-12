import { describe, expect, it, vi } from "vitest";
import type { CaptureController } from "../src/hooks/useCaptureController";

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      return [
        typeof initial === "function" ? (initial as () => T)() : initial,
        vi.fn()
      ] as const;
    }
  };
});

import { TodayScreen } from "../src/screens/TodayScreen";

function captureController(): CaptureController {
  return {
    text: "",
    setText: vi.fn(),
    submitting: false,
    activity: null,
    error: null,
    clearError: vi.fn(),
    clarification: null,
    answers: {},
    setAnswer: vi.fn(),
    agentCapture: null,
    setAgentAnswer: vi.fn(),
    submitAgentAnswers: vi.fn().mockResolvedValue(undefined),
    confirmAgentCapture: vi.fn().mockResolvedValue(undefined),
    outOfScope: null,
    clearOutOfScope: vi.fn(),
    submitCapture: vi.fn().mockResolvedValue(undefined),
    reset: vi.fn()
  };
}

function findElementWithClick(
  node: unknown,
  label: string
): { props: { onClick?: () => unknown } } | null {
  if (!node || typeof node !== "object") return null;
  const element = node as {
    type?: unknown;
    props?: { children?: unknown; onClick?: () => unknown };
  };
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findElementWithClick(child, label);
      if (found) return found;
    }
  } else if (children) {
    const found = findElementWithClick(children, label);
    if (found) return found;
  }
  const text =
    typeof element.props?.children === "string" ? element.props.children : "";
  if (
    (element.type === "button" || typeof element.type === "function") &&
    element.props?.onClick &&
    text.includes(label)
  ) {
    return element as { props: { onClick?: () => unknown } };
  }
  return null;
}

describe("TodayScreen commitments", () => {
  it("routes the Tambah Komitmen action to the calendar commitment manager", () => {
    const onNavigate = vi.fn();
    const tree = TodayScreen({
      today: null,
      loading: false,
      error: null,
      tasks: [],
      onRetry: vi.fn(),
      onNavigate,
      onQuickCreateActivity: vi.fn(),
      captureController: captureController(),
      onOpenPlanPreview: vi.fn()
    });

    const addCommitment = findElementWithClick(tree, "Tambah Komitmen");
    expect(addCommitment).not.toBeNull();
    addCommitment!.props.onClick!();

    expect(onNavigate).toHaveBeenCalledWith("calendar");
  });
});
