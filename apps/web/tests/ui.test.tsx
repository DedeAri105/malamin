import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Button } from "../src/components/ui";

describe("Button loading feedback", () => {
  it("renders a spinner, keeps the label, and exposes busy state", () => {
    const html = renderToStaticMarkup(<Button loading>Menyusun...</Button>);

    expect(html).toContain("aria-busy=\"true\"");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('disabled=""');
    expect(html).toContain("Menyusun...");

    const idle = renderToStaticMarkup(<Button>Kirim</Button>);
    expect(idle).not.toContain("aria-busy");
    expect(idle).not.toContain('disabled=""');
  });
});
