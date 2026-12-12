"use client";

import { useRef, useState } from "react";
import { TopNav } from "@/components/TopNav";
import { useAuth } from "@/components/AuthProvider";
import { api } from "@essentials/api-client";
import { errorMessage } from "@/lib/errors";
import { useResource } from "@/hooks/useResource";

const MAX_UPLOAD = 100 * 1024 * 1024;

interface StoredFile {
  name: string;
  displayName: string;
  size: number;
  uploadedAt: string;
  /** Path on the API origin, e.g. /api/files/1730000000000-abcdef12-rider.pdf */
  url: string;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatWhen(iso: string) {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "—" : at.toLocaleString();
}

/** Admin file shelf: upload a file, copy its link, delete it. */
export default function Files() {
  const { me } = useAuth();
  const isAdmin = me?.user.role === "admin";
  const files = useResource<StoredFile[]>(isAdmin ? "/files" : null);
  const [uploading, setUploading] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const linkFor = (file: StoredFile) => new URL(file.url, window.location.origin).toString();

  const upload = async (list: FileList | File[]) => {
    setError(null);
    setNotice(null);
    for (const file of Array.from(list)) {
      if (file.size > MAX_UPLOAD) {
        setError(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB — the limit is 100 MB.`);
        continue;
      }
      setUploading((prev) => [...prev, file.name]);
      try {
        const saved = await api.upload<StoredFile>("/files", file);
        files.setData((prev) => [saved, ...(prev ?? [])]);
      } catch (err) {
        setError(errorMessage(err) ?? `Could not upload "${file.name}".`);
      } finally {
        setUploading((prev) => prev.filter((name) => name !== file.name));
      }
    }
    if (input.current) input.current.value = "";
  };

  const copy = async (file: StoredFile) => {
    try {
      await navigator.clipboard.writeText(linkFor(file));
      setCopied(file.name);
      window.setTimeout(() => setCopied((current) => (current === file.name ? null : current)), 2_000);
    } catch {
      setError("Could not copy the link — select it from the download button instead.");
    }
  };

  const remove = async (file: StoredFile) => {
    setError(null);
    setNotice(null);
    try {
      await api.del(`/files/${encodeURIComponent(file.name)}`);
      files.setData((prev) => (prev ?? []).filter((row) => row.name !== file.name));
      setNotice(`Deleted "${file.displayName}".`);
    } catch (err) {
      setError(errorMessage(err) ?? `Could not delete "${file.displayName}".`);
    }
  };

  if (me && !isAdmin) {
    return (
      <>
        <TopNav />
        <main className="max-w-4xl mx-auto px-6 py-10">
          <p className="text-muted text-sm">Only admins can upload files.</p>
        </main>
      </>
    );
  }

  const rows = files.data ?? [];

  return (
    <>
      <TopNav />
      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        <div>
          <h1 className="text-2xl font-black tracking-wide">FILES</h1>
          <p className="text-muted text-sm mt-1">
            Upload a file to the server and copy its link. Links open for signed-in staff only, and
            everything here downloads as an attachment, up to 100 MB each.
          </p>
        </div>

        {error && <p className="text-alert text-sm">{error}</p>}
        {files.error && <p className="text-alert text-sm">{files.error}</p>}
        {notice && <p className="text-neon text-sm">{notice}</p>}

        <section
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            if (event.dataTransfer.files.length) void upload(event.dataTransfer.files);
          }}
          className={`border-2 border-dashed rounded-xl px-6 py-10 text-center transition ${
            dragging ? "border-neon bg-neon/5" : "border-line bg-surface"
          }`}
        >
          <input
            ref={input}
            type="file"
            multiple
            className="sr-only"
            id="file-upload"
            onChange={(event) => {
              if (event.target.files?.length) void upload(event.target.files);
            }}
          />
          <p className="text-sm text-muted">Drag files here, or</p>
          <label
            htmlFor="file-upload"
            className="mt-3 inline-block cursor-pointer bg-neon text-bg font-black rounded-lg px-6 py-2 tracking-widest text-sm"
          >
            CHOOSE FILES
          </label>
          {uploading.length > 0 && (
            <p className="text-neon text-xs mt-4">
              Uploading {uploading.join(", ")}…
            </p>
          )}
        </section>

        <section className="border border-line bg-surface rounded-xl">
          <div className="flex items-baseline justify-between px-4 py-3 border-b border-line">
            <h2 className="font-bold text-neon uppercase text-sm tracking-wider">On the server</h2>
            <span className="text-[10px] uppercase tracking-widest text-muted">
              {rows.length} file{rows.length === 1 ? "" : "s"}
            </span>
          </div>
          {files.loading ? (
            <p className="px-4 py-6 text-muted text-sm">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="px-4 py-6 text-muted text-sm">Nothing uploaded yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((file) => (
                <li key={file.name} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm" title={file.displayName}>{file.displayName}</p>
                    <p className="text-[10px] uppercase tracking-widest text-muted">
                      {formatSize(file.size)} · {formatWhen(file.uploadedAt)}
                    </p>
                  </div>
                  <button
                    onClick={() => void copy(file)}
                    title={linkFor(file)}
                    className="border border-line rounded-lg px-3 py-1.5 text-[10px] font-black tracking-widest text-muted hover:border-neon hover:text-neon"
                  >
                    {copied === file.name ? "COPIED" : "COPY LINK"}
                  </button>
                  <a
                    href={file.url}
                    download
                    className="border border-line rounded-lg px-3 py-1.5 text-[10px] font-black tracking-widest text-muted hover:border-neon hover:text-neon"
                  >
                    DOWNLOAD
                  </a>
                  <button
                    onClick={() => void remove(file)}
                    className="text-alert font-bold px-1"
                    title={`Delete ${file.displayName}`}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
