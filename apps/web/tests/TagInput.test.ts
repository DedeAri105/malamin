import { describe, expect, it } from "vitest";
import { resolveTagCommit } from "../src/components/TagInput";

describe("resolveTagCommit", () => {
  it("keeps valid tokens when one sibling token is invalid", () => {
    const result = resolveTagCommit(["kuliah"], "penting, @rusak, rapat tim", 8);

    expect(result.tags).toEqual(["kuliah", "penting", "rapat tim"]);
    expect(result.rejected).toEqual(["@rusak"]);
    expect(result.error).toContain("Tag harus diawali huruf/angka");
  });

  it("commits as many tokens as fit and rejects the overflow", () => {
    const result = resolveTagCommit(["a", "b"], "c, d", 3);

    expect(result.tags).toEqual(["a", "b", "c"]);
    expect(result.rejected).toEqual(["d"]);
    expect(result.error).toBe("Maksimal 3 tag per kegiatan.");
  });

  it("normalizes case and skips duplicates without reporting an error", () => {
    const result = resolveTagCommit(["kuliah"], " Kuliah , Presentasi ", 8);

    expect(result.tags).toEqual(["kuliah", "presentasi"]);
    expect(result.rejected).toEqual([]);
    expect(result.error).toBeNull();
  });
});
