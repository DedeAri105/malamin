import { afterEach } from "vitest";
import { createTestApp, type TestApp } from "../support";

type TestAppOptions = NonNullable<Parameters<typeof createTestApp>[0]>;

/**
 * Opens a disposable test app and registers its teardown for the current spec.
 *
 * Call once at module scope, then `await open()` (optionally with app options)
 * inside each test. The most recently opened app is closed automatically after
 * the test, including when the test fails.
 */
export function useTestApp(): (options?: TestAppOptions) => Promise<TestApp> {
  let context: TestApp | null = null;

  afterEach(async () => {
    if (context) await context.close();
    context = null;
  });

  return async (options) => {
    context = await createTestApp(options);
    return context;
  };
}
