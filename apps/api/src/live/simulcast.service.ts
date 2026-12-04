import { Injectable, Logger, OnModuleDestroy } from "@nestjs/common";
import { spawn, type ChildProcess } from "child_process";
import { prisma } from "@essentials/db";

interface Push { proc: ChildProcess; targetId: string }

/**
 * Simulcast: pushes the live RTSP output to every enabled platform target
 * (YouTube, TikTok, Mixcloud, Facebook Live, Instagram via custom RTMP, custom).
 * Starts automatically when a broadcast starts, stops when it ends.
 *
 * The feed is not always on one path: a browser GO LIVE publishes to
 * `/essentials`, while a studio encoder (Meld/OBS) publishes to its own key,
 * sometimes under an RTMP app name (`/app/<key>`). The caller passes candidate
 * RTSP URLs and the service pushes whichever one is actually publishing.
 */
@Injectable()
export class SimulcastService implements OnModuleDestroy {
  private readonly logger = new Logger(SimulcastService.name);
  private pushes = new Map<string, Push>();
  /** Last non-zero exit per target, for the admin screen. */
  private failures = new Map<string, string>();
  private source: string | null = null;
  private candidatesKey = "";
  /** Bumped on stop so a pending retry cannot resurrect a stopped push. */
  private generation = 0;
  /** Targets turned off mid-broadcast; their retries must not respawn them. */
  private suppressed = new Set<string>();

  /**
   * Stream copy, not a re-encode. The host has 2 vCPUs and the live path already
   * runs a MediaMTX HLS transcode; one x264 encode per platform on top of that
   * starved the RTSP readers, so MediaMTX dropped them ("write tcp … i/o
   * timeout") and every push ended about a minute in, mid-broadcast. MediaMTX
   * serves H.264/AAC and every RTMP ingest here accepts that in FLV, so
   * passthrough keeps the pushes up for the whole broadcast at almost no CPU.
   */
  private ffmpegArgs(sourceUrl: string, targetUrl: string) {
    return [
      "-hide_banner", "-loglevel", "error",
      // RTSP has no -reconnect option in ffmpeg (that is http-only), so a
      // dropped session ends the push and the retry loop below restarts it.
      "-rtsp_transport", "tcp",
      "-i", sourceUrl,
      "-c", "copy",
      "-f", "flv", targetUrl,
    ];
  }

  /** Does this RTSP path currently have a publisher we can read? */
  private readable(url: string): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { probe.kill("SIGKILL"); } catch {}
        resolve(ok);
      };
      const probe = spawn(
        "ffprobe",
        ["-v", "error", "-rtsp_transport", "tcp", "-select_streams", "v:0",
          "-show_entries", "stream=codec_type", "-of", "csv=p=0", url],
        { stdio: ["ignore", "ignore", "ignore"] },
      );
      const timer = setTimeout(() => done(false), 3000);
      probe.on("error", () => done(false));
      probe.on("close", (code) => done(code === 0));
    });
  }

  private async resolveSource(candidates: string[]): Promise<string | null> {
    for (const url of candidates) {
      if (await this.readable(url)) return url;
    }
    return null;
  }

  /**
   * Make sure pushes read from one of `candidates`. Re-resolves only when the
   * candidate set changes or every push has died, so a steady broadcast does
   * not probe on every reconcile tick.
   */
  private async useSource(candidates: string[]): Promise<boolean> {
    const key = candidates.join(",");
    if (this.source && this.pushes.size > 0 && key === this.candidatesKey) return true;
    const source = await this.resolveSource(candidates);
    if (!source) return false;
    if (source !== this.source) {
      this.stopAll();
      this.source = source;
    }
    this.candidatesKey = key;
    return true;
  }

  private spawnPush(targetId: string, url: string, attempt = 0) {
    const source = this.source;
    if (!source) return;
    const generation = this.generation;
    const proc = spawn("ffmpeg", this.ffmpegArgs(source, url), { stdio: ["ignore", "ignore", "pipe"] });
    let errTail = "";
    proc.stderr?.on("data", (d) => { errTail = (errTail + d.toString()).slice(-300); }); // drain
    this.failures.delete(targetId);
    proc.on("error", (e) => {
      this.failures.set(targetId, this.redact(e.message));
      this.logger.error(`push ${targetId}: ${e.message}`);
    });
    proc.on("exit", (code) => {
      if (this.pushes.get(targetId)?.proc !== proc) return; // replaced/stopped
      this.pushes.delete(targetId);
      const stillOurs = this.generation === generation && this.source === source && !this.suppressed.has(targetId);
      // Retry whenever a push ends while the broadcast is still live — including
      // code 0, which is how ffmpeg reports the RTSP reader being dropped.
      if (attempt < 5 && stillOurs) {
        setTimeout(() => {
          if (this.generation === generation && this.source === source &&
              !this.suppressed.has(targetId) && !this.pushes.has(targetId)) {
            this.spawnPush(targetId, url, attempt + 1);
          }
        }, 3000);
        return;
      }
      if (code !== 0) this.failures.set(targetId, this.redact(errTail) || `ffmpeg exited (${code})`);
      this.logger.log(`push ${targetId} exited: ${code}${errTail ? " — " + errTail : ""}`);
    });
    this.pushes.set(targetId, { proc, targetId });
    this.logger.log(`simulcast push started → ${targetId} (attempt ${attempt + 1})`);
  }

  /**
   * Start pushes for every enabled target. `candidates` are the RTSP URLs of
   * the currently live feed, best first. Called when a broadcast begins and on
   * a reconcile tick, so it is idempotent.
   */
  async startAll(candidates: string[] | string): Promise<number> {
    const list = typeof candidates === "string" ? [candidates] : candidates;
    if (!list.length) return 0;
    if (!(await this.useSource(list))) return 0;
    const targets = await prisma.streamTarget.findMany({ where: { enabled: true } });
    let started = 0;
    for (const t of targets) {
      if (this.pushes.has(t.id)) continue;
      this.suppressed.delete(t.id);
      this.spawnPush(t.id, t.url);
      started++;
    }
    return started;
  }

  stopAll() {
    this.generation++;
    this.source = null;
    this.candidatesKey = "";
    this.suppressed.clear();
    const had = this.pushes.size > 0;
    for (const [, p] of this.pushes) {
      try { p.proc.kill("SIGTERM"); } catch {}
    }
    this.pushes.clear();
    this.failures.clear();
    if (had) this.logger.log("simulcast pushes stopped");
  }

  stopOne(targetId: string) {
    const p = this.pushes.get(targetId);
    if (p) {
      try { p.proc.kill("SIGTERM"); } catch {}
      this.pushes.delete(targetId);
    }
    this.failures.delete(targetId);
    this.suppressed.add(targetId);
  }

  async startOne(targetId: string, url: string, candidates: string[] | string) {
    const list = typeof candidates === "string" ? [candidates] : candidates;
    if (!list.length || !(await this.useSource(list))) throw new Error("No broadcast is live");
    if (this.pushes.has(targetId)) return;
    this.suppressed.delete(targetId);
    this.spawnPush(targetId, url);
  }

  /** Strip target URLs (and their stream keys) out of ffmpeg output. */
  private redact(text: string): string {
    return text.replace(/rtmps?:\/\/[^\s,]+/gi, "rtmp://…").trim();
  }

  /** Per-target live state for the UI. */
  states(): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const [id, p] of this.pushes) out[id] = !p.proc.killed;
    return out;
  }

  /** Last push failure per target (admin only; URLs are redacted). */
  errors(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, message] of this.failures) if (!this.pushes.has(id)) out[id] = message;
    return out;
  }

  onModuleDestroy() {
    this.stopAll();
  }
}
