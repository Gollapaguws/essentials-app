import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { randomBytes } from "crypto";
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from "fs";
import { extname, join, basename } from "path";

/** One uploaded file, as the dashboard lists it. */
export interface StoredFile {
  /** Server-side name, also the download path segment. */
  name: string;
  /** The name the admin uploaded, kept for display. */
  displayName: string;
  size: number;
  uploadedAt: string;
  /** Path on this origin, ready to be made absolute by the client. */
  url: string;
}

/** nginx refuses bodies over 128 MB, so stay under it for a clean error instead of a 413. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;

/**
 * Extensions a browser could open as active content on this origin. Everything is
 * served as an attachment, but refusing them outright removes the whole class.
 */
const BLOCKED_EXTENSIONS = [".html", ".htm", ".xhtml", ".svg", ".js", ".mjs", ".cjs", ".php"];

/** `save()` owns this shape, so anything else in the directory is not ours. */
const STORED_NAME = /^\d{13}-[0-9a-f]{8}-[a-z0-9][a-z0-9._-]*$/;

@Injectable()
export class FilesService {
  constructor(private config: ConfigService) {}

  /**
   * Uploads live beside the media directory but not inside it: the media cleanup
   * job deletes unreferenced files there, and these are never referenced.
   */
  private dir(): string {
    return this.config.get<string>("FILES_DIR") ?? "/var/www/essentialsedm/files";
  }

  private toStored(name: string): StoredFile {
    const path = join(this.dir(), name);
    const info = statSync(path);
    return {
      name,
      displayName: name.replace(/^\d{13}-[0-9a-f]{8}-/, ""),
      size: info.size,
      uploadedAt: info.mtime.toISOString(),
      url: `/api/files/${encodeURIComponent(name)}`,
    };
  }

  save(file?: Express.Multer.File): StoredFile {
    if (!file) throw new BadRequestException("No file");
    if (file.size > MAX_FILE_BYTES) {
      throw new BadRequestException("Files must be 100 MB or smaller");
    }

    const ext = extname(file.originalname).toLowerCase();
    if (BLOCKED_EXTENSIONS.includes(ext)) {
      throw new BadRequestException(`${ext} files are not allowed — archive or convert it first`);
    }

    // Keep the upload's name readable, but only with characters safe in a URL and a path.
    const base = basename(file.originalname, extname(file.originalname))
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[-.]+|[-.]+$/g, "")
      .slice(0, 80) || "file";

    const dir = this.dir();
    mkdirSync(dir, { recursive: true });
    const name = `${Date.now()}-${randomBytes(4).toString("hex")}-${base}${ext}`;
    writeFileSync(join(dir, name), file.buffer);
    return this.toStored(name);
  }

  /** Newest first. A missing directory is an empty list, not an error. */
  list(): StoredFile[] {
    const dir = this.dir();
    if (!existsSync(dir)) return [];
    return readdirSync(dir)
      .filter((name) => STORED_NAME.test(name))
      .map((name) => this.toStored(name))
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }

  /** Resolve a request's name to a path on disk, refusing anything `save()` did not write. */
  resolve(name: string): { path: string; file: StoredFile } {
    if (!STORED_NAME.test(name)) throw new NotFoundException("File not found");
    const path = join(this.dir(), name);
    if (!existsSync(path)) throw new NotFoundException("File not found");
    return { path, file: this.toStored(name) };
  }

  remove(name: string): { ok: true } {
    unlinkSync(this.resolve(name).path);
    return { ok: true };
  }
}
