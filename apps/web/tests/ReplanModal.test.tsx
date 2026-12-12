import { beforeEach, describe, expect, it, vi } from "vitest";

const { harness } = vi.hoisted(() => ({
  harness: {
    active: false,
    hookIndex: 0,
    states: [] as unknown[],
    refs: [] as Array<{ current: unknown }>
  }
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      if (!harness.active) return actual.useState(initial);
      const index = harness.hookIndex++;
      if (!(index in harness.states)) {
        harness.states[index] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (_next: T | ((previous: T) => T)) => undefined;
      return [harness.states[index] as T, setState] as const;
    },
    useRef<T>(initial: T) {
      if (!harness.active) return actual.useRef(initial);
      const index = harness.hookIndex++;
      if (!(index in harness.refs)) harness.refs[index] = { current: initial };
      return harness.refs[index] as { current: T };
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      if (!harness.active) return actual.useEffect(effect, deps);
      harness.hookIndex++;
    }
  };
});

import { ReplanModal } from "../src/components/ReplanModal";

interface EscapeEvent {
  key: string;
  preventDefault: () => void;
  stopPropagation: () => void;
}

function findKeyDownHandler(node: unknown): ((event: EscapeEvent) => void) | null {
  if (!node || typeof node !== "object") return null;
  const element = node as {
    props?: {
      children?: unknown;
      onKeyDown?: (event: EscapeEvent) => void;
    };
  };
  if (element.props?.onKeyDown) return element.props.onKeyDown;
  const children = element.props?.children;
  if (Array.isArray(children)) {
    for (const child of children) {
      const found = findKeyDownHandler(child);
      if (found) return found;
    }
    return null;
  }
  return findKeyDownHandler(children);
}

describe("ReplanModal dismissal", () => {
  beforeEach(() => {
    harness.active = false;
    harness.hookIndex = 0;
    harness.states = [];
    harness.refs = [];
  });

  it("closes on Escape", () => {
    harness.active = true;
    const onClose = vi.fn();
    const tree = ReplanModal({
      open: true,
      timezone: "Asia/Jakarta",
      activeRevision: null,
      expectedContextVersion: 1,
      onClose,
      onDraft: vi.fn()
    });
    harness.active = false;

    const handler = findKeyDownHandler(tree);
    expect(handler).not.toBeNull();
    const event: EscapeEvent = {
      key: "Escape",
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    };
    handler!(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    harness.active = true;
    const onClose = vi.fn();
    const tree = ReplanModal({
      open: true,
      timezone: "Asia/Jakarta",
      activeRevision: null,
      expectedContextVersion: 1,
      onClose,
      onDraft: vi.fn()
    });
    harness.active = false;

    const handler = findKeyDownHandler(tree);
    handler!({ key: "Enter", preventDefault: vi.fn(), stopPropagation: vi.fn() });

    expect(onClose).not.toHaveBeenCalled();
  });
});
