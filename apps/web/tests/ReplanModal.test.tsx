// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReplanModal } from "../src/components/ReplanModal";

afterEach(cleanup);

function renderModal() {
  const onClose = vi.fn();
  render(
    <ReplanModal
      open
      timezone="Asia/Jakarta"
      activeRevision={null}
      expectedContextVersion={1}
      onClose={onClose}
      onDraft={vi.fn()}
    />
  );
  return onClose;
}

describe("ReplanModal dismissal", () => {
  it("closes on Escape", () => {
    const onClose = renderModal();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores other keys", () => {
    const onClose = renderModal();
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
