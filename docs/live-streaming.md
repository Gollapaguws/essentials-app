# Live streaming

The live module accepts two kinds of ingest at the same time and restreams
whichever one is publishing to the enabled simulcast targets.

## Ingest paths

| Source | Publishes to | RTSP path on MediaMTX |
| --- | --- | --- |
| Browser **GO LIVE** (`/go-live`) | WebRTC through the API | `/essentials` |
| Studio encoder (Meld, OBS, any RTMP app) | `rtmp://sonus.essentialsedm.com:443/<stream key>` | `/app/<stream key>` (the RTMP app name may also be part of the key, so `/<stream key>` is accepted) |

The studio stream key comes from `MELD_STREAM_KEY`; `GET /live/encoder-settings`
returns the server, key and viewer URLs for the admin screen. One broadcast runs
at a time — the API refuses a second browser GO LIVE while either ingest is
publishing.

## Coexisting routing

MediaMTX publishes the encoder to its own path, not to `/essentials`, so nothing
should assume a single hard-coded RTSP URL. On every broadcast start, and every
5 seconds while one is running, the API:

1. Builds the candidate RTSP URLs: the browser path (`/essentials`) and the
   studio key with and without the `app/` prefix.
2. Probes each candidate with `ffprobe` and picks the first one that is
   readable.
3. Starts (or leaves running) one push per enabled simulcast target from that
   source.

Switching source URLs stops the old pushes and starts fresh ones from the new
path. Disabling a target mid-broadcast stops it and suppresses it, so a pending
retry cannot turn it back on; re-enabling it starts it immediately when a feed is
available, otherwise the next reconcile tick does.

The public `/live/status` response reports both `live` (browser) and
`studioLive` (encoder) plus per-target simulcast state. Per-target ffmpeg
failures are exposed on the admin-only `/live/targets` response (URLs redacted)
and shown in the last-error column of the Streaming screen.

## MediaMTX expectations

- RTSP on `:8554` and RTMP on `:1935`.
- The browser path and the studio path both publish to the same HLS output used
  by the public player.
- The studio path is what `hls/live.m3u8` is generated from; a recent mtime means
  the encoder is live.
