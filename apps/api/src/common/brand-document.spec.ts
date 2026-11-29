import { PAPER, emailDocument, invoiceDocument, bankRows } from "./brand-document";

/** WCAG relative luminance, so the paper palette is asserted, not assumed. */
function luminance(hex: string) {
  const channel = (offset: number) => {
    const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

describe("brand documents", () => {
  it("keeps every text colour on paper above AA", () => {
    expect(contrast(PAPER.ink, PAPER.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(PAPER.ink, PAPER.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(PAPER.muted, PAPER.bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(PAPER.muted, PAPER.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(PAPER.brass, PAPER.bg)).toBeGreaterThanOrEqual(4.5);
  });

  it("does not resurrect the neon-on-black notice", () => {
    const html = emailDocument({ paragraphs: ["Mailbox ready"], footer: "Service message." });
    for (const hex of ["#00b24a", "#00ff66", "#0a0a0a", "#0b0b0c", "#c99533", "#e9e2d0", "#8d8677"]) {
      expect(html.toLowerCase()).not.toContain(hex);
    }
    expect(html).toContain(PAPER.brass);
  });

  it("escapes everything a customer typed", () => {
    const html = emailDocument({
      paragraphs: ["<script>alert(1)</script>", "<b>Bold</b>"],
      footer: "<img src=x onerror=alert(1)>",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<b>Bold</b>");
    expect(html).not.toContain("<img src=x");
  });

  it("prints the invoice on paper, not on the retired neon", () => {
    const html = invoiceDocument({
      title: "INV-1",
      label: "Invoice INV-1",
      meta: ["Artist: Nightcall"],
      rows: [["Performance fee", "4,500"]],
      total: "4,500",
      bank: [["Account holder", "T. Mokoena"]],
      reference: "INV-1",
      note: "Thank you.",
    });
    for (const hex of ["#00b24a", "#00ff66", "#0a0a0a", "#0b0b0c", "#fafafa"]) {
      expect(html.toLowerCase()).not.toContain(hex);
    }
    expect(html).toContain(PAPER.brass);
    expect(html).toContain("Account holder:</strong> T. Mokoena");
    expect(html).toContain("Please quote INV-1 as the reference");
  });

  it("escapes everything on the printed invoice", () => {
    const html = invoiceDocument({
      title: "INV-2",
      label: "<script>alert(1)</script>",
      meta: ["Artist: <b>Bold</b>"],
      rows: [["<img src=x onerror=alert(1)>", "<script>"]],
      total: "0",
      note: "<script>",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toContain("<img src=x");
  });

  it("prints only the bank fields that are filled in", () => {
    const rows = bankRows({
      bankAccountHolder: "T. Mokoena",
      bankName: " ",
      bankAccountNumber: "1234567890",
      bankBranchCode: null,
      bankAccountType: "Cheque",
    });
    expect(rows).toEqual([
      ["Account holder", "T. Mokoena"],
      ["Account number", "1234567890"],
      ["Account type", "Cheque"],
    ]);
  });

  it("declares light so a dark-mode client cannot invert the paper", () => {
    const html = emailDocument({ paragraphs: ["Hello"], footer: "Service message." });
    expect(html).toContain('name="color-scheme" content="light"');
    expect(html).toContain(PAPER.bg);
    expect(html).toContain("Hello");
  });
});
