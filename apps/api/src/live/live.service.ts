import { Injectable, OnModuleDestroy, Logger } from "@nestjs/common";
import { spawn, type ChildProcess } from "child_process";
import { mkdirSync, statSync } from "fs";
import { SimulcastService } from "./simulcast.service";
import {
  INGEST_PROFILE,
  PLAYER_SETTINGS,
  RESTREAM_HLS,
  RESTREAM_PROFILE,
  StudioProfileReader,
} from "./live-profile";

// RTSP is served by a dedicated MediaMTX server (ffmpeg 6.1 on Ubuntu cannot
// bind its own RTSP muxer). ffmpeg pushes as a client; MediaMTX serves it
// on 0.0.0.0:8554 to any number of viewers.
const RTSP_HOST = "sonus.essentialsedm.com:8554";
const RTSP_PATH = "essentials";
// Publisher credentials (env; used by the ingest ffmpeg push)
const RTSP_PUSH = `rtsp://publish:${process.env.RTSP_PUBLISH_PASS ?? ""}@127.0.0.1:8554/${RTSP_PATH}`;
const HLS_DIR = process.env.HLS_DIR ?? "/var/www/essentialsedm/hls";
const HLS_PLAYLIST = `${HLS_DIR}/stream.m3u8`;
const INGEST_FPS = 25;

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
  private readonly studioSettings = new StudioProfileReader();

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
        "-r", String(INGEST_FPS), "-vsync", "cfr",
        // A keyframe every 2s lines up HLS segments and lets a player recover fast.
        // 1s keyframes: MediaMTX cuts HLS segments on keyframes, so this yields
        // 1s segments and a much finer-grained live window for the player.
        "-pix_fmt", "yuv420p",
        "-g", String(INGEST_FPS * INGEST_PROFILE.video.keyframeSeconds),
        "-b:v", `${INGEST_PROFILE.video.bitrateKbps}k`,
        "-maxrate", `${INGEST_PROFILE.video.maxKbps}k`,
        "-bufsize", `${INGEST_PROFILE.video.bufferKbps}k`,
        // The picture is already deliberately small; the audio is what people
        // listen to, so it stays 48 kHz stereo AAC at 192k (transparent for
        // music) instead of 96k, which audibly dulled the top end.
        "-c:a", "aac", "-profile:a", "aac_low",
        "-ar", String(INGEST_PROFILE.audio.sampleRateHz),
        "-ac", String(INGEST_PROFILE.audio.channels),
        "-b:a", `${INGEST_PROFILE.audio.bitrateKbps}k`,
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
    });
    proc.on("exit", (code) => {
      this.ingestDead = true;
      // Only the process that is still current may clear the on-air identity:
      // a superseded ffmpeg must not wipe the broadcaster of a newer session.
      if (this.ingestProc === proc) {
        this.ingestProc = null;
        this.broadcaster = null;
      }
      this.logger.log(`ingest ffmpeg exited: ${code}${errTail ? " — " + errTail : ""}`);
    });
    this.ingestProc = proc;
    this.logger.log("ingest ffmpeg started → " + RTSP_PUSH);
    void this.reconcileSimulcast();
    return true;
  }

  /** Whether a studio encoder is publishing into MediaMTX right now. */
  private studioLive(): boolean {
    // studio (Meld/OBS) broadcast = live.m3u8 freshly written by mediamtx runOnReady
    try {
      const m = statSync(`${HLS_DIR}/live.m3u8`);
      return Date.now() - m.mtimeMs < 30_000;
    } catch {
      return false;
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
    const key = process.env.MELD_STREAM_KEY;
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
        // Low/medium picture, best audio: 48 kHz stereo AAC at 192k is
        // transparent for music, and matches the usual 48 kHz source so the
        // audio is not resampled on the way to the player.
        "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency",
        "-b:v", `${RESTREAM_PROFILE.video.bitrateKbps}k`,
        "-maxrate", `${RESTREAM_PROFILE.video.maxKbps}k`,
        "-bufsize", `${RESTREAM_PROFILE.video.bufferKbps}k`, "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-profile:a", "aac_low",
        "-b:a", `${RESTREAM_PROFILE.audio.bitrateKbps}k`,
        "-ar", String(RESTREAM_PROFILE.audio.sampleRateHz),
        "-ac", String(RESTREAM_PROFILE.audio.channels),
        // HLS can only cut on a keyframe. Forcing one per second keeps the
        // segments 1s long instead of the encoder default (~4s), so the player
        // starts sooner and stays closer to live with the same buffer.
        "-force_key_frames", `expr:gte(t,n_forced*${RESTREAM_PROFILE.video.keyframeSeconds})`,
        "-sc_threshold", "0",
        "-f", "hls",
        "-hls_time", String(RESTREAM_HLS.segmentSeconds),
        "-hls_list_size", String(RESTREAM_HLS.playlistSegments),
        "-hls_flags", "delete_segments",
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
      // The tuning behind every path, so the admin Streaming page can show it
      // instead of describing it in prose that drifts from the encoders.
      settings: {
        ingest: INGEST_PROFILE,
        restream: RESTREAM_PROFILE,
        restreamHls: RESTREAM_HLS,
        // Read from the installed MediaMTX config: that line drives the studio
        // transcode, so it is the only truthful source for those numbers.
        studio: this.studioSettings.read(),
        player: PLAYER_SETTINGS,
      },
      // A browser Go Live is published to MediaMTX, whose HLS is proxied at
      // /live-hls/. An admin restream still renders its own /hls/stream.m3u8.
      // MediaMTX answers the bare multivariant URL with a 302 to the same path
      // on its own port, and nginx turns that into an absolute :8443 redirect
      // with a duplicate Access-Control-Allow-Origin, which browsers reject as
      // a CORS error. Asking for the playlist with cookieCheck=1 skips the
      // redirect and keeps every request on the site origin.
      hls: live
        ? `https://sonus.essentialsedm.com/live-hls/${RTSP_PATH}/index.m3u8?cookieCheck=1`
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
