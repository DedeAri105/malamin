import { describe, expect, it } from "vitest";
import { friendlyErrorMessage } from "../src/utils/errors";

describe("friendlyErrorMessage", () => {
  it("keeps actionable server copy", () => {
    expect(friendlyErrorMessage("NOT_FOUND", "Area tidak ditemukan.")).toBe("Area tidak ditemukan.");
  });

  it("removes raw error-code prefixes", () => {
    expect(friendlyErrorMessage("INVALID_TIME_WINDOW", "INVALID_TIME_WINDOW: Jam harus dipilih."))
      .toBe("Jam harus dipilih.");
  });

  it("replaces raw codes and technical runtime messages", () => {
    expect(friendlyErrorMessage("STORAGE_FAILURE", "STORAGE_FAILURE"))
      .toBe("Data belum bisa disimpan. Periksa ruang penyimpanan lalu coba lagi.");
    expect(friendlyErrorMessage("INTERNAL_ERROR", "SQLITE_BUSY: database is locked"))
      .toBe("MalamIn belum bisa memproses permintaan ini. Coba lagi atau muat ulang halaman.");
  });
});
