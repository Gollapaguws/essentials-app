import { Injectable, OnModuleDestroy, Logger } from "@nestjs/common";
import { spawn, type ChildProcess } from "child_process";
import { mkdirSync, statSync } from "fs";
import { SimulcastService } from "./simulcast.service";

// RTSP is served by a dedicated MediaMTX server (ffmpeg 6.1 on Ubuntu cannot
// bind its own RTSP muxer). ffmpeg pushes as a client; MediaMTX serves it
// on 0.0.0.0:8554 to any number of viewers.
const RTSP_HOST = "sonus.essentialsedm.com:8554";
const RTSP_PATH = "essentials";
// Publisher credentials (env; used by the ingest ffmpeg push)
const RTSP_PUSH = `rtsp://publish:${process.env.RTSP_PUBLISH_PASS ?? ""}@127.0.0.1:8554/${RTSP_PATH}`;
const HLS_DIR = process.env.HLS_DIR ?? "/var/www/essentialsedm/hls";
const HLS_PLAYLIST = `${HLS_DIR}/stream.m3u8`;

export interface LiveBroadcaster {
  /** The booking whose window this broadcast runs inside; null for studio/admin. */
  bookingId: string | null;
  stageName: string;
  title: string | null;
}

/**
 * Live media engine.
 * - INGEST (screen → RTSP): the site streams raw H.264 (annexb) + AAC (ADTS)
 *   frames over a WebSocket; ffmpeg muxes them straight into a live RTSP output.
 * - SOURCE (restreaming): any RTSP/HTTP/HLS input URL is transcoded to a
 *   low-latency HLS playlist that the front page plays (hls.js).
 */
@Injectable()
export class LiveService implements OnModuleDestroy {
  private readonly logger = new Logger(LiveService.name);
  private readonly simulcast: SimulcastService;
  private ingestProc: ChildProcess | null = null;
  private ingestDead = false;
  private sourceProc: ChildProcess | null = null;
  private sourceUrl: string | null = null;
  private broadcaster: LiveBroadcaster | null = null;
  private readonly simulcastTimer: NodeJS.Timeout;
  /** Listeners told when the ingest engine dies on its own (not on stop). */
  private readonly ingestDownHandlers = new Set<(reason: string) => void>();

  constructor(simulcast: SimulcastService) {
    this.simulcast = simulcast;
    // Studio encoders (Meld/OBS) publish straight to MediaMTX, so the API is
    // never told when that broadcast starts or ends. Reconcile on a timer so
    // simulcast targets follow any live feed, not just a browser GO LIVE.
    this.simulcastTimer = setInterval(() => { void this.reconcileSimulcast(); }, 5000);
    this.simulcastTimer.unref?.();
  }

  /** Start the ingest ffmpeg (idempotent). Called on WS connect.
   * Single input: a live WebM (VP8/VP9+Opus) container streamed continuously
   * from the browser over the WebSocket — one pipe, no probe race. */
  startIngest(): boolean {
    if (this.ingestProc && !this.ingestProc.killed) return false;
    this.ingestDead = false;
    const proc = spawn(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error",
        // The browser's live WebM has unreliable per-frame timestamps, which
        // made ffmpeg invent a ~1000 fps stream that pegged the CPU and stalled
        // HLS playback. Stamp frames from the wall clock instead.
        "-fflags", "+discardcorrupt",
        "-use_wallclock_as_timestamps", "1",
        "-i", "pipe:0",
        // 360p @ 25 fps: the feed still stuttered at 480p on weak phones, so
        // trade detail for smooth, cheap playback.
        "-vf", "scale=w='min(640,iw)':h='min(360,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency",
        // Lock output to a sane 30 fps CFR so timestamps stay monotonic.
        "-r", "25", "-vsync", "cfr",
        // A keyframe every 2s lines up HLS segments and lets a player recover fast.
        // 1s keyframes: MediaMTX cuts HLS segments on keyframes, so this yields
        // 1s segments and a much finer-grained live window for the player.
        "-pix_fmt", "yuv420p", "-g", "25", "-b:v", "600k", "-maxrate", "750k", "-bufsize", "1200k",
        "-c:a", "aac", "-ar", "44100", "-ac", "2", "-b:a", "96k",
        "-muxdelay", "0",
        "-f", "rtsp", "-rtsp_transport", "tcp",
        RTSP_PUSH,
      ],
      { stdio: ["pipe", "ignore", "pipe"] },
    );
    proc.stdin?.on("error", (e: NodeJS.ErrnoException) => {
      // ffmpeg exiting mid-cast must never crash the API process
      if (e.code !== "EPIPE" && e.code !== "ERR_STREAM_DESTROYED") {
        this.logger.warn(`ingest stdin: ${e.code}`);
      }
    });
    let errTail = "";
    proc.stderr?.on("data", (d) => { errTail = (errTail + d.toString()).slice(-300); });
    proc.on("error", (e) => {
      this.ingestDead = true;
      this.logger.error(`ingest ffmpeg: ${e.message}`);
      if (this.ingestProc === proc) this.emitIngestDown(`Broadcast engine failed: ${e.message}`);
    });
    proc.on("exit", (code) => {
      this.ingestDead = true;
      // Only the process that is still current may clear the on-air identity:
      // a superseded ffmpeg must not wipe the broadcaster of a newer session.
      if (this.ingestProc === proc) {
        this.ingestProc = null;
        this.broadcaster = null;
        // Stopping on purpose clears ingestProc first, so reaching here means
        // the encoder died mid-broadcast: the browser must be told to reconnect
        // instead of pushing frames into a pipe nobody reads.
        this.emitIngestDown(`Broadcast engine stopped (${code})`);
      }
      this.logger.log(`ingest ffmpeg exited: ${code}${errTail ? " — " + errTail : ""}`);
    });
    this.ingestProc = proc;
    this.logger.log("ingest ffmpeg started → " + RTSP_PUSH);
    void this.reconcileSimulcast();
    return true;
  }

  /**
   * Whether a studio encoder (Meld/OBS) is publishing into MediaMTX right now.
   *
   * Two signals are combined because either one alone has a failure mode:
   * - the playlist file's mtime says nothing when MediaMTX runs somewhere the
   *   API cannot stat (a container), and
   * - the HTTP playlist is what the player actually sees, so a closed
   *   (#EXT-X-ENDLIST) or missing one means the feed is already over.
   * `studioSeenAt` holds the state for a few seconds so a reconnect, which
   * briefly removes the playlist, does not flap the public player and the
   * simulcast pushes off and on.
   */
  private studioSeenAt = 0;
  private studioCheckedAt = 0;
  private studioProbe: Promise<void> | null = null;

  private studioLive(): boolean {
    void this.refreshStudio();
    return this.studioSeenAt > 0 && Date.now() - this.studioSeenAt < 15_000;
  }

  /** Refresh the studio signal at most once every 3s, never concurrently. */
  private refreshStudio(): Promise<void> {
    if (this.studioProbe) return this.studioProbe;
    if (Date.now() - this.studioCheckedAt < 3_000) return Promise.resolve();
    this.studioCheckedAt = Date.now();
    this.studioProbe = this.checkStudio().finally(() => { this.studioProbe = null; });
    return this.studioProbe;
  }

  private async checkStudio(): Promise<void> {
    // The HTTP playlist is authoritative because it is what viewers play: it
    // reports #EXT-X-ENDLIST the moment the encoder stops, while the file on
    // disk still has a fresh mtime. The local file is only the fallback when
    // the request itself could not be made.
    const online = await this.playlistOnline();
    const live = online === null ? this.playlistFresh() : online;
    if (live) this.studioSeenAt = Date.now();
  }

  /** MediaMTX's on-disk playlist is the cheapest signal when it is visible. */
  private playlistFresh(): boolean {
    try {
      const m = statSync(`${HLS_DIR}/live.m3u8`);
      return Date.now() - m.mtimeMs < 30_000;
    } catch {
      return false;
    }
  }

  /**
   * Ask for the same playlist the player requests. An encoder that just
   * reconnected leaves the old playlist in place with #EXT-X-ENDLIST until the
   * next segment lands; treating that as live kept the player pointed at a
   * finished VOD and showed no error.
   */
  private async playlistOnline(): Promise<boolean | null> {
    const site = (process.env.SITE_URL ?? "https://sonus.essentialsedm.com").replace(/\/$/, "");
    try {
      const res = await fetch(`${site}/hls/live.m3u8`, {
        signal: AbortSignal.timeout(2_500),
        headers: { "Cache-Control": "no-cache" },
      });
      // The site answered, so its verdict is final: a 404 is no studio feed.
      if (!res.ok) return false;
      const body = await res.text();
      return body.includes("#EXTM3U") && !body.includes("#EXT-X-ENDLIST");
    } catch {
      // Could not ask (DNS, timeout, API started before nginx): fall back to
      // the local file rather than declaring the encoder offline.
      return null;
    }
  }

  /**
   * RTSP URLs for the feed currently on air, best first; empty when nothing is
   * live. A browser GO LIVE publishes to `/essentials`; a studio encoder
   * publishes to its own key, which MediaMTX may expose under an app name.
   */
  simulcastSources(): string[] {
    if (this.ingestProc && !this.ingestProc.killed) {
      return [`rtsp://127.0.0.1:8554/${RTSP_PATH}`];
    }
    if (!this.studioLive()) return [];
    // Meld may carry a leading slash or an app prefix in the key field, and
    // MediaMTX exposes either form; normalise and probe both.
    const key = (process.env.MELD_STREAM_KEY ?? "").trim().replace(/^\/+/, "");
    if (!key) return [];
    return [`rtsp://127.0.0.1:8554/app/${key}`, `rtsp://127.0.0.1:8554/${key}`];
  }

  /** Start or stop simulcast pushes to match whatever feed is live. */
  private async reconcileSimulcast() {
    const candidates = this.simulcastSources();
    if (!candidates.length) {
      this.simulcast?.stopAll();
      return;
    }
    try {
      const started = await this.simulcast?.startAll(candidates);
      if (started) this.logger.log(`simulcast: ${started} platform(s) started`);
    } catch (e) {
      this.logger.warn(`simulcast: ${(e as Error).message}`);
    }
  }

  /** Append raw bytes of the incoming WebM stream. */
  writeIngest(chunk: Buffer) {
    const proc = this.ingestProc;
    if (!proc || proc.killed || this.ingestDead || !proc.stdin) return;
    proc.stdin.write(chunk, (e) => {
      const code = (e as NodeJS.ErrnoException | undefined)?.code;
      if (e && code !== "EPIPE" && code !== "ERR_STREAM_DESTROYED") {
        this.logger.warn(`ingest write: ${code}`);
      }
    });
  }

  stopIngest() {
    this.broadcaster = null;
    if (this.ingestProc && !this.ingestProc.killed) {
      try { this.ingestProc.stdin?.end(); } catch {}
      this.ingestProc.kill("SIGTERM");
      this.ingestProc = null;
      this.simulcast?.stopAll();
      this.logger.log("ingest ffmpeg stopped");
    }
  }

  /**
   * Subscribe to unexpected ingest exits. Returns an unsubscribe function.
   * The gateway uses this to close the broadcaster's socket with a reason, so
   * the browser stops recording instead of staying stuck on a dead feed.
   */
  onIngestDown(handler: (reason: string) => void): () => void {
    this.ingestDownHandlers.add(handler);
    return () => { this.ingestDownHandlers.delete(handler); };
  }

  private emitIngestDown(reason: string) {
    for (const handler of this.ingestDownHandlers) {
      try { handler(reason); } catch { /* a subscriber must not break the engine */ }
    }
  }

  /** Name the artist on air; the gateway sets this only after ingest starts. */
  setBroadcaster(broadcaster: LiveBroadcaster | null) {
    this.broadcaster = broadcaster;
  }

  currentBroadcaster(): LiveBroadcaster | null {
    return this.broadcaster;
  }

  /** Start restreaming a source URL → HLS. "testsrc" generates a test pattern. */
  startSource(url: string): { ok: true } {
    this.stopSource();
    // -reconnect* only applies to network inputs (http/hls), not lavfi or local files
    const network = /^https?:|^rtsp/.test(url);
    const reconnect = network
      ? ["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "2"]
      : [];
    const input =
      url === "testsrc"
        ? ["-f", "lavfi", "-i", "testsrc=duration=0:size=1280x720:rate=30", "-f", "lavfi", "-i", "sine=frequency=440:duration=0"]
        : url.startsWith("rtsp")
          ? ["-rtsp_transport", "tcp", ...reconnect, "-i", url]
          : [...reconnect, "-i", url];

    mkdirSync(HLS_DIR, { recursive: true });
    const proc = spawn(
      "ffmpeg",
      [
        "-hide_banner", "-loglevel", "error",
        ...input,
        "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency",
        "-b:v", "2500k", "-maxrate", "3000k", "-bufsize", "5000k", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "96k", "-ar", "44100", "-ac", "2",
        "-f", "hls", "-hls_time", "2", "-hls_list_size", "3", "-hls_flags", "delete_segments",
        HLS_PLAYLIST,
      ],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    proc.on("error", (e) => this.logger.error(`source ffmpeg: ${e.message}`));
    proc.on("exit", (code) => {
      if (this.sourceProc === proc) {
        this.sourceProc = null;
        this.sourceUrl = null;
        this.logger.log(`source ffmpeg exited: ${code}`);
      }
    });
    this.sourceProc = proc;
    this.sourceUrl = url;
    this.logger.log(`source ffmpeg started: ${url} → ${HLS_PLAYLIST}`);
    return { ok: true };
  }

  stopSource(): { ok: true } {
    if (this.sourceProc && !this.sourceProc.killed) this.sourceProc.kill("SIGTERM");
    this.sourceProc = null;
    this.sourceUrl = null;
    return { ok: true };
  }

  status() {
    const live = !!(this.ingestProc && !this.ingestProc.killed);
    const studioLive = this.studioLive();
    return {
      live,
      studioLive,
      simulcast: this.simulcast?.states() ?? {},
      rtspUrl: `rtsp://${RTSP_HOST}/${RTSP_PATH}`,
      source: this.sourceUrl,
      sourceUp: !!(this.sourceProc && !this.sourceProc.killed),
      broadcaster: this.broadcaster,
      // A browser Go Live is published to MediaMTX, whose HLS is proxied at
      // /live-hls/. An admin restream still renders its own /hls/stream.m3u8.
      // MediaMTX answers the bare multivariant URL with a 302 to the same path
      // on its own port, and nginx turns that into an absolute :8443 redirect
      // with a duplicate Access-Control-Allow-Origin, which browsers reject as
      // a CORS error. Asking for the playlist with cookieCheck=1 skips the
      // redirect and keeps every request on the site origin.
      hls: live
        ? `https://sonus.essentialsedm.com/live-hls/${RTSP_PATH}/index.m3u8?cookieCheck=1`
        : studioLive
          ? "https://sonus.essentialsedm.com/hls/live.m3u8"
          : this.sourceUrl
            ? "https://sonus.essentialsedm.com/hls/stream.m3u8"
            : null,
    };
  }

  onModuleDestroy() {
    clearInterval(this.simulcastTimer);
    this.stopIngest();
    this.stopSource();
  }
}
