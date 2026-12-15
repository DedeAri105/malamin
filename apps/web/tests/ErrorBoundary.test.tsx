// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundary } from "../src/components/ErrorBoundary";

function Bomb(): never {
  throw new Error("boom saat render");
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ErrorBoundary", () => {
  it("renders children normally when nothing throws", () => {
    render(
      <ErrorBoundary>
        <p>Konten normal</p>
      </ErrorBoundary>
    );

    expect(screen.getByText("Konten normal")).toBeTruthy();
    expect(screen.queryByText("Terjadi kesalahan saat memuat tampilan")).toBeNull();
  });

  it("shows the fallback with title, message, and reload button when a child throws", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    const { container } = render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );

    expect(screen.getByText("Terjadi kesalahan saat memuat tampilan")).toBeTruthy();
    expect(screen.getByText("boom saat render")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Muat Ulang Halaman" })).toBeTruthy();
    expect(container.textContent).not.toContain("at Bomb");
    expect(consoleError).toHaveBeenCalled();
  });

  it("reloads the page when the reload button is clicked", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.spyOn(window.location, "reload").mockImplementation(() => {});

    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );

    fireEvent.click(screen.getByRole("button", { name: "Muat Ulang Halaman" }));

    expect(reload).toHaveBeenCalledTimes(1);
  });
});
