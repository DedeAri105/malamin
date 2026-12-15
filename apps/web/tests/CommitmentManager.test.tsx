// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Commitment } from "@malamin/core";
import { CommitmentManager } from "../src/components/CommitmentManager";

afterEach(() => {
  cleanup();
});

const activeCommitment: Commitment = {
  id: "cmt_1",
  account_id: "usr_1",
  title: "Rapat Tim Lab",
  start_at: "2026-11-27T01:00:00Z",
  end_at: "2026-11-27T02:30:00Z",
  source: "manual",
  status: "active",
  version: 1,
  created_at: "2026-11-26T00:00:00Z",
  updated_at: "2026-11-26T00:00:00Z"
};

describe("CommitmentManager hideCreateForm", () => {
  it("hides the create form but keeps filters and edit actions when hideCreateForm is true", () => {
    const { container } = render(
      <CommitmentManager
        timezone="Asia/Jakarta"
        commitments={[activeCommitment]}
        loading={false}
        onCommitmentsChanged={async () => undefined}
        hideCreateForm
      />
    );

    expect(container.textContent).not.toContain("Tambah Jadwal Tetap");
    expect(container.textContent).not.toContain("Simpan Jadwal Tetap");
    expect(screen.getByRole("button", { name: "Aktif" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Dibatalkan" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Semua" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Ubah/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Batalkan/ })).toBeTruthy();
  });

  it("shows agent-first empty state when there are no commitments at all and the form is hidden", () => {
    render(
      <CommitmentManager
        timezone="Asia/Jakarta"
        commitments={[]}
        loading={false}
        onCommitmentsChanged={async () => undefined}
        hideCreateForm
      />
    );

    expect(
      screen.getByText(
        "Belum ada jadwal tetap. Cukup ceritakan jadwal rapat, ujian, atau janji ke Asisten agar dikunci otomatis."
      )
    ).toBeTruthy();
  });

  it("shows the create form by default when hideCreateForm is omitted", () => {
    render(
      <CommitmentManager
        timezone="Asia/Jakarta"
        commitments={[]}
        loading={false}
        onCommitmentsChanged={vi.fn(async () => undefined)}
      />
    );

    expect(screen.getByText("Tambah Jadwal Tetap")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Simpan Jadwal Tetap/ })).toBeTruthy();
  });
});
