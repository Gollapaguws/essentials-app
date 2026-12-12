import { useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { fetchMe } from "@/lib/auth";
import { liveStatus, liveSchedule, setLiveSource, stopLiveSource, startScreenIngest, viewerUrl } from "@/live/live";
import { SITE_URL } from "@/lib/apiBase";

/**
 * LIVE section on the front page:
 * - restream: any RTSP/HTTP/HLS source set by an admin is played here (hls.js)
 * - GO LIVE: admin captures screen+audio → server FFmpeg → rtsp://sonus.essentialsedm.com:8554/essentials
 */
const scheduleWhen = (iso) => {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
};

export default function LivePanel({ idleLoop = "" }) {
  const [status, setStatus] = useState({ live: false, sourceUp: false, studioLive: false, hls: null, rtspUrl: "" });
  const [schedule, setSchedule] = useState(null);
  const [me, setMe] = useState(null);
  const [casting, setCasting] = useState(false);
  const [unmuted, setUnmuted] = useState(false);
  const [error, setError] = useState(null);
  const [srcUrl, setSrcUrl] = useState("");
  const [idleMissing, setIdleMissing] = useState(false);
  const [shared, setShared] = useState(false);
  const [castState, setCastState] = useState("idle");
  const [reconnecting, setReconnecting] = useState(false);
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const ingestRef = useRef(null);

  useEffect(() => {
    fetchMe().then(setMe);
    const tick = () => {
      liveStatus().then(setStatus).catch(() => {});
      liveSchedule().then(setSchedule).catch(() => {});
    };
    tick();
    const id = setInterval(tick, 5000);
    return () => clearInterval(id);
  }, []);

  const studioLive = !!status.studioLive;
  // The API now reports the studio playlist too. The literal is kept as a
  // fallback for a cached status payload from before that change.
  const hlsUrl = status.hls ?? (studioLive ? "/hls/live.m3u8" : null);
  const showIdleLoop = !!idleLoop && !idleMissing;

  // A newly uploaded reel must get a fresh chance to load.
  useEffect(() => setIdleMissing(false), [idleLoop]);

  // player: attach hls.js when a feed is active
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !hlsUrl) { setReconnecting(false); return; }
    let disposed = false;
    let retries = 0;
    let retryTimer = null;
    let hls = null;

    const attach = () => {
      if (disposed) return;
      if (hls) { try { hls.destroy(); } catch { /* already torn down */ } hls = null; hlsRef.current = null; }
      // Prefer hls.js wherever MSE exists. Some Chromium builds answer "maybe"
      // to canPlayType() but their native demuxer cannot parse MediaMTX's fMP4
      // playlist (it 404s on the EXT-X-GAP filler), which left a black screen.
      if (Hls.isSupported()) {
        hls = new Hls({
          // Normal mode buffers whole segments instead of chasing 200ms parts:
          // a few seconds behind live, but a short encoder or network hiccup is
          // absorbed by the buffer instead of freezing the feed.
          lowLatencyMode: false,
          liveDurationInfinity: true,
          // MediaMTX keeps a ~7 segment window, so staying 3 segments behind
          // leaves headroom on both sides instead of hugging the evicted edge.
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 6,
          maxBufferLength: 40,
          backBufferLength: 30,
          // 1x: never chase the live edge by speeding playback up, which is what
          // makes the picture visibly stutter and jump.
          maxLiveSyncPlaybackRate: 1,
        });
        hls.on(Hls.Events.MANIFEST_PARSED, () => { retries = 0; setReconnecting(false); });
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          // Recover one media error in place (a decoder hiccup). Anything else —
          // including a playlist that briefly 404s while the encoder restarts —
          // gets a rebuilt loader after a backoff, instead of the old
          // startLoad() call spinning in a tight loop against a dead playlist.
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR && retries < 2) {
            retries += 1;
            hls.recoverMediaError();
            return;
          }
          scheduleReload();
        });
        hls.loadSource(hlsUrl);
        hls.attachMedia(video);
        hlsRef.current = hls;
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        video.src = hlsUrl;
      }
      video.play().catch(() => {});
    };

    const scheduleReload = () => {
      if (disposed || retryTimer) return;
      // Give up quietly after a few tries; the status poll detaches the player
      // when the feed really is over, and reattaches when it returns.
      if (retries >= 6) return;
      retries += 1;
      setReconnecting(true);
      const delay = Math.min(1000 * 2 ** (retries - 1), 8000);
      retryTimer = setTimeout(() => { retryTimer = null; attach(); }, delay);
    };

    attach();
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (hls) { try { hls.destroy(); } catch { /* already torn down */ } }
      if (hlsRef.current === hls) hlsRef.current = null;
    };
  }, [hlsUrl]);

  const goLive = async () => {
    setError(null);
    try {
      const handle = await startScreenIngest({
        onState: (state, detail) => {
          setCastState(state);
          if (state === "ended") {
            ingestRef.current = null;
            setCasting(false);
            if (detail) setError(detail);
          }
        },
      });
      ingestRef.current = handle;
      setCasting(true);
      setTimeout(() => liveStatus().then(setStatus).catch(() => {}), 3000);
    } catch (e) {
      setCastState("idle");
      setError(e.message ?? "Capture failed (use Chrome/Edge on desktop)");
    }
  };

  const stopCasting = () => {
    ingestRef.current?.stop();
    ingestRef.current = null;
    setCastState("idle");
    setCasting(false);
    setTimeout(() => liveStatus().then(setStatus).catch(() => {}), 1000);
  };

  const castingLabel =
    castState === "reconnecting" ? "RECONNECTING" : castState === "connecting" ? "CONNECTING" : "BROADCASTING";

  const sourceSet = async (e) => {
    e.preventDefault();
    setError(null);
    try { await setLiveSource(srcUrl.trim()); liveStatus().then(setStatus).catch(() => {}); }
    catch (err) { setError(err.message ?? "Failed to start source"); }
  };

  const isAdmin = me?.role === "admin";
  const showPlayer = !!hlsUrl;
  const liveUrl = `${SITE_URL}/#live`;
  const onAir = !!(status.live || status.studioLive);
  const shareCaption = onAir
    ? `LIVE NOW — ${schedule?.now?.stageName ?? "SONUS"} in THE ROOM on SONUS. ${liveUrl}`
    : `THE ROOM on SONUS — ${liveUrl}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(liveUrl);
      setShared(true);
      window.setTimeout(() => setShared(false), 2000);
    } catch {
      setError("Could not copy the link — copy it from the address bar.");
    }
  };

  const share = async () => {
    if (!navigator.share) {
      await copyLink();
      return;
    }
    try {
      await navigator.share({ title: "SONUS — THE ROOM", text: shareCaption, url: liveUrl });
    } catch {
      // The share sheet was dismissed; nothing to report.
    }
  };

  return (
    <section id="live" className="noir-sec" style={{ borderTop: "1px solid rgba(255,255,255,.08)" }}>
      <div className="noir-sec-head">
        <span className="noir-micro">{casting ? castingLabel : "LIVE ROOM"}</span>
        <h2 className="noir-h2">THE ROOM</h2>
      </div>

      <figure className="noir-stream">
        <div className="noir-stream-slate">
          <span className="noir-micro">ROLL 07</span>
          <span className="noir-micro">
            {casting ? castingLabel : showPlayer ? "SIGNAL LIVE" : "STANDBY"}
          </span>
          <span className="noir-micro">24 FPS</span>
        </div>

        <div className="noir-stream-screen">
          {showPlayer ? (
            <video ref={videoRef} muted playsInline />
          ) : showIdleLoop ? (
            <video
              src={idleLoop}
              autoPlay
              loop
              muted
              playsInline
              onError={() => setIdleMissing(true)}
            />
          ) : (
            <div className="noir-stream-empty">
              <span className="noir-micro">{casting ? "LINKING" : "STANDING BY"}</span>
              <span className="noir-frame-title">
                {casting ? "CONNECTING TO THE ROOM…" : "NO STREAM IN THE ROOM YET"}
              </span>
              <span className="noir-micro">THE FEED APPEARS HERE WHEN THE ROOM OPENS</span>
            </div>
          )}

          <span className="noir-scan" aria-hidden="true" />

          {(casting || showPlayer) && (
            <span className="noir-stream-live">{castingLabel === "RECONNECTING" ? "RETRYING" : "LIVE"}</span>
          )}

          {showPlayer && reconnecting && (
            <span className="noir-micro" style={{ position: "absolute", right: 12, top: 40, color: "#ff5b7f" }}>
              RECONNECTING…
            </span>
          )}

          {showPlayer && (
            <button
              className="noir-stream-btn"
              onClick={() => { const v = videoRef.current; if (v) { v.muted = !v.muted; setUnmuted(!v.muted); } }}
            >
              {unmuted ? "Sound off" : "Sound on"}
            </button>
          )}
        </div>

        <figcaption className="noir-stream-foot">
          <span className="noir-micro">SONUS — ROOM FEED</span>
          <span className="noir-micro">{showPlayer ? "MUTED BY DEFAULT" : showIdleLoop ? "REEL" : "NO SIGNAL"}</span>
        </figcaption>
      </figure>

      <div className="noir-schedule" aria-live="polite">
        <div className="noir-schedule-cell">
          <span className="noir-micro">LIVE NOW</span>
          <p className="noir-schedule-name">
            {schedule?.now?.stageName ?? (status.live || status.studioLive ? "ON AIR" : "NOBODY ON AIR")}
          </p>
          <p className="noir-schedule-meta">
            {schedule?.now?.title ?? (status.live || status.studioLive ? "Broadcasting now" : "The room is standing by")}
          </p>
        </div>
        <div className="noir-schedule-cell">
          <span className="noir-micro">NEXT UP</span>
          <p className="noir-schedule-name">
            {schedule?.next?.stageName ?? "NO SESSION BOOKED"}
          </p>
          <p className="noir-schedule-meta">
            {schedule?.next
              ? [scheduleWhen(schedule.next.startsAt), schedule.next.title].filter(Boolean).join(" · ")
              : "Check back for the next live window"}
          </p>
        </div>
      </div>

      <div className="noir-share" aria-label="Share the live room">
        <span className="noir-micro">SHARE THE ROOM</span>
        <div className="noir-share-links">
          <button type="button" onClick={() => void copyLink()}>
            {shared ? "COPIED" : "COPY LINK"}
          </button>
          <button type="button" onClick={() => void share()}>
            SHARE
          </button>
          <a
            href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(shareCaption)}`}
            target="_blank"
            rel="noreferrer"
          >
            X
          </a>
          <a href={`https://wa.me/?text=${encodeURIComponent(shareCaption)}`} target="_blank" rel="noreferrer">
            WHATSAPP
          </a>
          <a
            href={`https://t.me/share/url?url=${encodeURIComponent(liveUrl)}&text=${encodeURIComponent(
              shareCaption,
            )}`}
            target="_blank"
            rel="noreferrer"
          >
            TELEGRAM
          </a>
          <a
            href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(liveUrl)}`}
            target="_blank"
            rel="noreferrer"
          >
            FACEBOOK
          </a>
        </div>
      </div>

      {isAdmin && (
        <div style={{ maxWidth: 960, margin: "14px auto 0", display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          {!casting ? (
            <button onClick={goLive} className="noir-btn">GO LIVE (SCREEN + AUDIO)</button>
          ) : (
            <button onClick={stopCasting} className="noir-btn" style={{ background: "#e11d48", color: "#fff" }}>STOP BROADCAST</button>
          )}
          {casting && castState === "reconnecting" && (
            <span className="noir-micro" style={{ alignSelf: "center" }}>
              SIGNAL LOST — RETRYING
            </span>
          )}
          {casting && (
            <button
              onClick={async () => { try { await navigator.clipboard?.writeText(await viewerUrl()); } catch {} }}
              style={{ background: "none", border: "1px solid rgba(255,255,255,.3)", color: "#fff", padding: "10px 16px", cursor: "pointer" }}
            >
              COPY RTSP LINK (with key)
            </button>
          )}
          <form onSubmit={sourceSet} style={{ display: "flex", gap: 8, flex: "1 1 320px", minWidth: 280 }}>
            <input
              value={srcUrl}
              onChange={(e) => setSrcUrl(e.target.value)}
              placeholder="Restream source: rtsp://…  https://…  m3u8  (testsrc)"
              style={{ flex: 1, background: "transparent", border: "1px solid rgba(255,255,255,.25)", color: "#fff", padding: "10px 12px" }}
            />
            <button type="submit" className="noir-btn">SET SOURCE</button>
            {status.sourceUp && <button type="button" className="noir-btn" onClick={() => stopLiveSource().then(() => liveStatus().then(setStatus).catch(() => {}))}>STOP</button>}
          </form>
        </div>
      )}

      {error && <p style={{ color: "#ff5b7f", textAlign: "center", marginTop: 10 }}>{error}</p>}
    </section>
  );
}
