import { csvCell } from "./csv";

describe("csvCell", () => {
  it("quotes plain text and doubles embedded quotes", () => {
    expect(csvCell('Night "A"')).toBe('"Night ""A"""');
  });

  it("renders null and undefined as an empty quoted cell", () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });

  it.each(["=1+1", "+1", "-1", "@SUM(A1)", "\tcmd"])(
    "defuses the spreadsheet formula %j",
    (value) => {
      expect(csvCell(value)).toBe(`"'${value}"`);
    },
  );

  it("keeps embedded newlines from breaking the row", () => {
    expect(csvCell("a\nb")).toBe('"a b"');
    expect(csvCell("a\r\nb")).toBe('"a b"');
  });

  it("turns a leading carriage return into harmless text", () => {
    expect(csvCell("\rcmd")).toBe('" cmd"');
  });
});
