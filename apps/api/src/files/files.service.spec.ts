import { ConfigService } from "@nestjs/config";
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { FilesService, MAX_FILE_BYTES } from "./files.service";

function upload(name: string, size = 7, type = "application/pdf"): Express.Multer.File {
  return {
    originalname: name,
    mimetype: type,
    size,
    buffer: Buffer.alloc(size, 1),
  } as Express.Multer.File;
}

describe("FilesService", () => {
  let dir: string;
  let service: FilesService;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "essentials-files-"));
    service = new FilesService(
      { get: (key: string) => (key === "FILES_DIR" ? dir : undefined) } as unknown as ConfigService,
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("stores an upload under a generated name that keeps the original for display", () => {
    const saved = service.save(upload("Sponsor Deck Q4.pdf"));

    expect(saved.name).toMatch(/^\d{13}-[0-9a-f]{8}-sponsor-deck-q4\.pdf$/);
    expect(saved.displayName).toBe("sponsor-deck-q4.pdf");
    expect(saved.size).toBe(7);
    expect(saved.url).toBe(`/api/files/${saved.name}`);
    expect(readdirSync(dir)).toEqual([saved.name]);
  });

  it("lists what it stored, newest first, and ignores other files", () => {
    const older = service.save(upload("a.txt"));
    const newer = service.save(upload("b.txt"));
    // Both saves can land in the same millisecond; pin the order the list must show.
    const past = new Date(Date.now() - 60_000);
    utimesSync(join(dir, older.name), past, past);
    writeFileSync(join(dir, "notes-from-ops.txt"), "not ours");

    expect(service.list().map((file) => file.name)).toEqual([newer.name, older.name]);
  });

  it("lists nothing when the directory does not exist yet", () => {
    rmSync(dir, { recursive: true, force: true });
    expect(service.list()).toEqual([]);
  });

  it("refuses active content, which a browser could run from this origin", () => {
    expect(() => service.save(upload("phish.html"))).toThrow(BadRequestException);
    expect(() => service.save(upload("icon.svg"))).toThrow(BadRequestException);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("refuses files over the limit", () => {
    expect(() => service.save(upload("huge.zip", MAX_FILE_BYTES + 1))).toThrow(BadRequestException);
  });

  it("refuses an empty upload", () => {
    expect(() => service.save(undefined)).toThrow(BadRequestException);
  });

  it("resolves a stored file for download", () => {
    const saved = service.save(upload("rider.pdf"));

    expect(service.resolve(saved.name)).toMatchObject({ file: { name: saved.name } });
  });

  it("rejects names it did not write, including traversal", () => {
    for (const name of ["../package.json", "manual.txt", "", "1730000000000-abcdef12/x"]) {
      expect(() => service.resolve(name)).toThrow(NotFoundException);
    }
  });

  it("deletes a file and 404s the second time", () => {
    const saved = service.save(upload("old.txt"));

    expect(service.remove(saved.name)).toEqual({ ok: true });
    expect(readdirSync(dir)).toEqual([]);
    expect(() => service.remove(saved.name)).toThrow(NotFoundException);
  });
});
