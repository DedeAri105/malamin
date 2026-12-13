import type * as React from "react";

/**
 * Minimal hook runtime for calling React components as plain functions when the
 * test environment has no DOM. Hooks are addressed by call order within one
 * render, exactly like React itself; tests should drive components through their
 * props and returned elements instead of seeding individual slots.
 */
export interface HookHarness {
  active: boolean;
  hookIndex: number;
  states: unknown[];
  refs: Array<{ current: unknown }>;
  memos: Array<{ deps: readonly unknown[] | undefined; value: unknown }>;
  callbacks: Array<{ deps: readonly unknown[] | undefined; value: unknown }>;
  effects: Array<{ deps: readonly unknown[] | undefined; cleanup: (() => void) | undefined }>;
  pendingEffects: Array<() => void>;
  updates: number;
}

export function createHookHarness(): HookHarness {
  return {
    active: false,
    hookIndex: 0,
    states: [],
    refs: [],
    memos: [],
    callbacks: [],
    effects: [],
    pendingEffects: [],
    updates: 0
  };
}

export function resetHookHarness(harness: HookHarness): void {
  withBrowserShim(() => {
    for (const effect of harness.effects) effect?.cleanup?.();
  });
  harness.active = false;
  harness.hookIndex = 0;
  harness.states = [];
  harness.refs = [];
  harness.memos = [];
  harness.callbacks = [];
  harness.effects = [];
  harness.pendingEffects = [];
  harness.updates = 0;
}

function depsEqual(previous: readonly unknown[] | undefined, next: readonly unknown[] | undefined): boolean {
  if (!previous || !next) return previous === next;
  return (
    previous.length === next.length &&
    previous.every((dependency, index) => Object.is(dependency, next[index]))
  );
}

function withBrowserShim<T>(run: () => T): T {
  const globalWithBrowser = globalThis as { window?: unknown; document?: unknown };
  const hadWindow = "window" in globalWithBrowser;
  const hadDocument = "document" in globalWithBrowser;
  if (!hadWindow) {
    globalWithBrowser.window = {
      setInterval: () => 0,
      clearInterval: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    };
  }
  if (!hadDocument) globalWithBrowser.document = { activeElement: null };
  try {
    return run();
  } finally {
    if (!hadWindow) delete globalWithBrowser.window;
    if (!hadDocument) delete globalWithBrowser.document;
  }
}

/**
 * Renders one pass of a component with the harness active, then runs the effects
 * scheduled during that pass. State written by an effect is visible on the next
 * call, mirroring React's render/effect cycle.
 */
export function renderWithHooks<T>(harness: HookHarness, render: () => T): T {
  harness.active = true;
  harness.hookIndex = 0;
  harness.pendingEffects = [];
  let result: T;
  try {
    result = render();
  } finally {
    harness.active = false;
  }

  const pending = harness.pendingEffects;
  harness.pendingEffects = [];
  if (pending.length > 0) {
    withBrowserShim(() => {
      for (const effect of pending) effect();
    });
  }
  return result;
}

/** Flushes microtasks so async effects can settle before the next render. */
export async function settleEffects(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

/**
 * Renders repeatedly, flushing effects and microtasks, until a pass produces no
 * state updates. Use for components that load data in an effect.
 */
export async function renderSettled<T>(
  harness: HookHarness,
  render: () => T,
  passes = 8
): Promise<T> {
  let result = renderWithHooks(harness, render);
  for (let pass = 0; pass < passes; pass += 1) {
    const before = harness.updates;
    await settleEffects();
    result = renderWithHooks(harness, render);
    if (harness.updates === before) break;
  }
  return result;
}

export function createReactHookMock(
  actual: typeof React,
  harness: HookHarness
): Partial<typeof React> {
  return {
    useState: ((initial?: unknown) => {
      if (!harness.active) return actual.useState(initial);
      const index = harness.hookIndex++;
      if (!(index in harness.states)) {
        harness.states[index] =
          typeof initial === "function" ? (initial as () => unknown)() : initial;
      }
      const setState = (next: unknown) => {
        harness.updates += 1;
        const previous = harness.states[index];
        harness.states[index] =
          typeof next === "function" ? (next as (value: unknown) => unknown)(previous) : next;
      };
      return [harness.states[index], setState] as const;
    }) as typeof React.useState,
    useRef<T>(initial: T) {
      if (!harness.active) return actual.useRef(initial);
      const index = harness.hookIndex++;
      if (!(index in harness.refs)) harness.refs[index] = { current: initial };
      return harness.refs[index] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: React.DependencyList) {
      if (!harness.active) return actual.useMemo(factory, deps as React.DependencyList);
      const index = harness.hookIndex++;
      const previous = harness.memos[index];
      if (!previous || !depsEqual(previous.deps, deps)) {
        harness.memos[index] = { deps, value: factory() };
      }
      return harness.memos[index]!.value as T;
    },
    useCallback<T extends Function>(callback: T, deps?: React.DependencyList) {
      if (!harness.active) return actual.useCallback(callback, deps as React.DependencyList);
      const index = harness.hookIndex++;
      const previous = harness.callbacks[index];
      if (!previous || !depsEqual(previous.deps, deps)) {
        harness.callbacks[index] = { deps, value: callback };
      }
      return harness.callbacks[index]!.value as T;
    },
    useEffect(effect: React.EffectCallback, deps?: React.DependencyList) {
      if (!harness.active) return actual.useEffect(effect, deps);
      const index = harness.hookIndex++;
      const previous = harness.effects[index];
      if (previous && depsEqual(previous.deps, deps)) return;
      harness.pendingEffects.push(() => {
        previous?.cleanup?.();
        const cleanup = effect();
        harness.effects[index] = {
          deps,
          cleanup: typeof cleanup === "function" ? cleanup : undefined
        };
      });
    }
  };
}

const defaultHarness = createHookHarness();

/** Shared per-file harness used by `installReactHookMock`. */
export const hookHarness = defaultHarness;

/** Returns the `react` module overrides for the shared harness. */
export function installReactHookMock(actual: typeof React): Partial<typeof React> {
  return createReactHookMock(actual, defaultHarness);
}
