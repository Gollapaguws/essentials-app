import { readFileSync } from "fs";

/**
 * How a live broadcast is encoded, and how far the player is allowed to fall
 * behind before it catches up.
 *
 * These numbers are defined once, here, and are used both to build the ffmpeg
 * arguments and to answer `/live/status` → `settings`. The admin Streaming page
 * renders that payload, so it can never advertise a bitrate the encoder is not
 * actually using.
 */

export interface VideoProfile {
  /** Target bitrate in kbps. */
  bitrateKbps: number;
  /** Peak bitrate in kbps. */
  maxKbps: number;
  /** VBV buffer in kbps. */
  bufferKbps: number;
  /** Seconds between forced keyframes (= HLS segment length). */
  keyframeSeconds: number;
}

export interface AudioProfile {
  bitrateKbps: number;
  sampleRateHz: number;
  channels: number;
}

export interface LiveProfile {
  /** What this profile is used for, shown in the admin panel. */
  label: string;
  video: VideoProfile;
  audio: AudioProfile;
}

/** Browser GO LIVE: screen capture transcoded to 360p, audio kept transparent. */
export const INGEST_PROFILE: LiveProfile = {
  label: "Browser GO LIVE",
  video: { bitrateKbps: 600, maxKbps: 750, bufferKbps: 1200, keyframeSeconds: 1 },
  audio: { bitrateKbps: 192, sampleRateHz: 48000, channels: 2 },
};

/** Admin restream of an external source into the site's own HLS playlist. */
export const RESTREAM_PROFILE: LiveProfile = {
  label: "Admin restream",
  video: { bitrateKbps: 1200, maxKbps: 1500, bufferKbps: 2500, keyframeSeconds: 1 },
  audio: { bitrateKbps: 192, sampleRateHz: 48000, channels: 2 },
};

/** HLS packaging of the restream (segment length and playlist depth). */
export const RESTREAM_HLS = { segmentSeconds: 1, playlistSegments: 6 } as const;

/**
 * Player buffering, in whole 1s segments. Served to the site so the player and
 * the admin panel share one definition.
 */
export const PLAYER_SETTINGS = {
  /** Segments kept behind live before playback starts (≈ N seconds of delay). */
  liveSyncDurationCount: 2,
  /** Beyond this many segments behind live, hls.js jumps forward. */
  liveMaxLatencyDurationCount: 4,
  /** Forward buffer ceiling in seconds. */
  maxBufferLength: 10,
  maxMaxBufferLength: 20,
  backBufferLength: 10,
  startFragPrefetch: true,
  /** 1 = never speed playback up to chase the live edge (it detunes music). */
  maxLiveSyncPlaybackRate: 1,
} as const;

/** Transcode run by MediaMTX for a studio (Meld/OBS) broadcast. */
export interface StudioProfile {
  videoKbps: number | null;
  maxVideoKbps: number | null;
  audioKbps: number | null;
  audioHz: number | null;
  audioChannels: number | null;
  keyframeSeconds: number | null;
  segmentSeconds: number | null;
  playlistSegments: number | null;
}

/**
 * MediaMTX starts the studio transcode from the `runOnAvailable` line in its
 * config, so that line — not a copy in this repo's code — is the truth. Parse
 * it back so the admin panel reports what the running server will do.
 * Returns null when the config is missing or has no transcode line.
 */
export function parseStudioProfile(config: string): StudioProfile | null {
  const line = config
    .split(/\r?\n/)
    .find((l) => l.includes("runOnAvailable") && l.includes("-b:v"));
  if (!line) return null;
  const num = (pattern: RegExp) => {
    const m = line.match(pattern);
    return m ? Number(m[1]) : null;
  };
  return {
    videoKbps: num(/-b:v\s+(\d+)k/),
    maxVideoKbps: num(/-maxrate\s+(\d+)k/),
    audioKbps: num(/-b:a\s+(\d+)k/),
    audioHz: num(/-ar\s+(\d+)/),
    audioChannels: num(/-ac\s+(\d+)/),
    keyframeSeconds: num(/-force_key_frames\s+'expr:gte\(t,n_forced\*(\d+)\)'/),
    segmentSeconds: num(/-hls_time\s+(\d+)/),
    playlistSegments: num(/-hls_list_size\s+(\d+)/),
  };
}

/**
 * Read the installed MediaMTX config and report its studio transcode settings.
 * Cached briefly: `/live/status` is polled by every viewer, but the file only
 * changes when an admin edits it (and the deploy restarts MediaMTX).
 */
export class StudioProfileReader {
  private cache: { at: number; value: StudioProfile | null } | null = null;

  constructor(private readonly path = process.env.MEDIAMTX_CONFIG ?? "/opt/mediamtx/mediamtx.yml") {}

  read(ttlMs = 10_000): StudioProfile | null {
    if (this.cache && Date.now() - this.cache.at < ttlMs) return this.cache.value;
    let value: StudioProfile | null = null;
    try {
      value = parseStudioProfile(readFileSync(this.path, "utf8"));
    } catch {
      // Not installed on this host (e.g. a dev laptop): the panel shows "—".
      value = null;
    }
    this.cache = { at: Date.now(), value };
    return value;
  }
}
