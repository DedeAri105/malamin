import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const harness = vi.hoisted(() => ({
  states: [] as unknown[],
  stateIndex: 0,
  effects: [] as Array<{
    deps: unknown[] | undefined;
    cleanup: void | (() => void);
    runs: number;
  }>,
  effectIndex: 0
}));

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useState<T>(initial: T | (() => T)) {
      const idx = harness.stateIndex++;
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
    },
    useEffect(effect: () => void | (() => void), deps?: unknown[]) {
      const idx = harness.effectIndex++;
      const prev = harness.effects[idx];
      const unchanged =
        prev &&
        deps &&
        prev.deps &&
        deps.length === prev.deps.length &&
        deps.every((dep, i) => Object.is(dep, prev.deps![i]));
      if (unchanged) return;
      if (typeof prev?.cleanup === "function") prev.cleanup();
      harness.effects[idx] = { deps, cleanup: effect(), runs: (prev?.runs ?? 0) + 1 };
    }
  };
});

import { ConfirmDialog } from "../src/components/ui";
import { DraftComposerModal } from "../src/components/DraftComposerModal";

const focusSpy = vi.fn();

beforeEach(() => {
  harness.states = [];
  harness.stateIndex = 0;
  harness.effects = [];
  harness.effectIndex = 0;
  focusSpy.mockClear();
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  });
  vi.stubGlobal("document", { activeElement: { focus: focusSpy } });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderConfirm(options: { onCancel?: () => void; loading?: boolean } = {}) {
  harness.stateIndex = 0;
  harness.effectIndex = 0;
  return renderToStaticMarkup(
    <ConfirmDialog
      open
      title="Hapus kegiatan"
      description="Tindakan ini tidak bisa dibatalkan."
      confirmLabel="Hapus"
      onConfirm={() => undefined}
      onCancel={options.onCancel ?? (() => undefined)}
      loading={options.loading ?? false}
    />
  );
}

function renderComposer(onClose: () => void) {
  harness.stateIndex = 0;
  harness.effectIndex = 0;
  return renderToStaticMarkup(
    <DraftComposerModal
      open
      timezone="Asia/Jakarta"
      onClose={onClose}
      onDraftCreated={() => undefined}
      onTaskStaged={() => undefined}
    />
  );
}

describe("dialog focus effects", () => {
  it("ConfirmDialog does not steal focus when an inline callback or loading flag changes", () => {
    renderConfirm();
    expect(harness.effects[0]?.runs).toBe(1);

    renderConfirm();
    renderConfirm({ loading: true });

    expect(harness.effects[0]?.runs).toBe(1);
    expect(focusSpy).not.toHaveBeenCalled();
  });

  it("DraftComposerModal does not steal focus when an inline onClose changes", () => {
    renderComposer(() => undefined);
    expect(harness.effects[1]?.runs).toBe(1);

    renderComposer(() => undefined);

    expect(harness.effects[1]?.runs).toBe(1);
    expect(focusSpy).not.toHaveBeenCalled();
  });
});
