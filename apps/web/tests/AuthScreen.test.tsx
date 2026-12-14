// @vitest-environment happy-dom
import type * as ClientModule from "../src/api/client";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "@testing-library/react";

const { getAuthStatusMock, loginMock, registerMock } = vi.hoisted(() => ({
  getAuthStatusMock: vi.fn(),
  loginMock: vi.fn(),
  registerMock: vi.fn()
}));

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getAuthStatus: getAuthStatusMock,
      login: loginMock,
      register: registerMock
    }
  };
});

import { AuthScreen } from "../src/screens/AuthScreen";

afterEach(cleanup);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("AuthScreen (login only)", () => {
  it("existing account: shows the login form without any register fields and logs in", async () => {
    getAuthStatusMock.mockResolvedValue({ account_exists: true });
    const session = { token: "tok", account: { id: "usr_1" } };
    loginMock.mockResolvedValue(session);
    const onAuthenticated = vi.fn();

    render(<AuthScreen sessionExpiredNotice={null} onAuthenticated={onAuthenticated} />);

    expect(await screen.findByLabelText("Nama tampilan")).toBeTruthy();
    expect(screen.queryByLabelText("Konfirmasi PIN lokal")).toBeNull();
    expect(screen.queryByLabelText(/Zona Waktu/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Buat Akun/ })).toBeNull();

    fireEvent.change(screen.getByLabelText("Nama tampilan"), {
      target: { value: "Nadia" }
    });
    fireEvent.change(screen.getByLabelText("PIN lokal (6–12 digit)"), {
      target: { value: "123456" }
    });
    fireEvent.click(screen.getByRole("button", { name: "Masuk" }));
    await act(async () => {});

    expect(loginMock).toHaveBeenCalledWith({ display_name: "Nadia", pin: "123456" });
    expect(registerMock).not.toHaveBeenCalled();
    expect(onAuthenticated).toHaveBeenCalledWith(session);
  });

  it("no account yet: shows the first-run message and the wizard entry point instead of a register form", async () => {
    getAuthStatusMock.mockResolvedValue({ account_exists: false });
    const onFirstRun = vi.fn();

    render(
      <AuthScreen
        sessionExpiredNotice={null}
        onAuthenticated={vi.fn()}
        onFirstRun={onFirstRun}
      />
    );

    expect(await screen.findByText("Belum Ada Akun Lokal")).toBeTruthy();
    expect(screen.queryByLabelText("PIN lokal (6–12 digit)")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mulai Pengaturan Awal" }));
    expect(onFirstRun).toHaveBeenCalledTimes(1);
    expect(registerMock).not.toHaveBeenCalled();
  });
});
