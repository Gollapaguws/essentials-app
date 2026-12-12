import { API_BASE } from "@/lib/apiBase";
const API = API_BASE;
const WS_BASE = (window.location.origin ?? "https://sonus.essentialsedm.com").replace(/^http/, "ws");

const token = () => localStorage.getItem("essentials_token") ?? "";

export async function viewerUrl() {
  const res = await fetch(`${API}/live/viewer-url`, { headers: { Authorization: `Bearer ${token()}` } });
  if (!res.ok) throw new Error("viewer-url");
  const d = await res.json();
  return d.url;
}

export async function liveStatus() {
  const res = await fetch(`${API}/live/status`);
  if (!res.ok) throw new Error("status");
  return res.json();
}

/** Public schedule: who is on air, who is next, and the upcoming DJ windows. */
export async function liveSchedule() {
  const res = await fetch(`${API}/live/schedule`);
  if (!res.ok) throw new Error("schedule");
  return res.json();
}

export async function setLiveSource(url) {
  const res = await fetch(`${API}/live/source`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token()}` },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) throw new Error((await res.json()).message ?? "source");
  return res.json();
}

export async function stopLiveSource() {
  const res = await fetch(`${API}/live/source`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token()}` },
  });
  if (!res.ok) throw new Error("stop");
  return res.json();
}

function pickMimeType() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9",
    "video/webm",
  ];
  for (const c of candidates) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(c)) return c;
  }
  return "";
}

/** Server close codes in the 44xx range are refusals, not network drops. */
const isRefusal = (code) => code >= 4400 && code < 4500;

function closeReason(event) {
  if (event?.reason) return event.reason;
  if (event?.code === 1006) return "The connection to the streaming server was lost";
  if (event?.code === 4401 || event?.code === 4403) return "Not authorized — admin login required";
  return "The stream connection closed";
}

/**
 * Screen+mic → live RTSP.
 * getDisplayMedia → MediaRecorder (WebM container) → WebSocket → ffmpeg → MediaMTX → RTSP.
 * Works in Chrome/Edge.
 *
 * A dropped socket does not end the broadcast: the same tracks are re-wrapped in
 * a fresh MediaRecorder (a WebM stream can only be probed once) and reconnected
 * with exponential backoff. `onState` reports connecting/live/reconnecting/ended
 * so the page never claims to be broadcasting while it is not.
 */
export async function startScreenIngest({ onState } = {}) {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error("Screen capture is not supported in this browser (use Chrome or Edge)");
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    // 720p keeps the server's single transcoder within budget.
    video: { width: { max: 1280 }, height: { max: 720 }, frameRate: { ideal: 30, max: 30 } },
    audio: { echoCancellation: true, noiseSuppression: true },
  });
  if (!stream.getVideoTracks().length) {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error("No video track — share a screen or window, not just a tab");
  }

  // Send the JWT as a WebSocket subprotocol, not a query parameter: URLs are
  // written to nginx access logs and browser history, tokens should not be.
  const bearer = token();
  const url = `${WS_BASE}/live/ingest`;
  /** Past this many queued bytes the uplink is stalled; drop chunks instead. */
  const MAX_BUFFERED = 2_000_000;
  const MAX_RETRIES = 6;

  let stopped = false;
  let socket = null;
  let rec = null;
  let retries = 0;
  let retryTimer = null;

  const report = (state, detail) => { try { onState?.(state, detail); } catch { /* page is gone */ } };

  const stopRecorder = () => {
    try { if (rec && rec.state !== "inactive") rec.stop(); } catch { /* already stopped */ }
    rec = null;
  };

  const stopTracks = () => {
    for (const track of stream.getTracks()) { try { track.stop(); } catch { /* ended */ } }
  };

  const finish = (message) => {
    if (stopped) return;
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    stopRecorder();
    try { socket?.close(); } catch { /* gone */ }
    socket = null;
    stopTracks();
    report("ended", message);
  };

  const connect = () => new Promise((resolve, reject) => {
    const ws = bearer ? new WebSocket(url, ["bearer", bearer]) : new WebSocket(url);
    socket = ws;
    let opened = false;
    const timer = setTimeout(() => {
      if (opened) return;
      try { ws.close(); } catch { /* gone */ }
      const err = new Error("The streaming server did not answer");
      err.retry = true;
      reject(err);
    }, 15_000);

    ws.onopen = () => { opened = true; clearTimeout(timer); resolve(ws); };
    ws.onerror = () => {
      if (opened) return;
      clearTimeout(timer);
      const err = new Error("Could not reach the streaming server");
      err.retry = true;
      reject(err);
    };
    ws.onclose = (event) => {
      clearTimeout(timer);
      if (socket === ws) socket = null;
      if (!opened) {
        // The caller decides whether to retry; refusals are final.
        const err = new Error(closeReason(event));
        err.retry = !isRefusal(event.code);
        reject(err);
        return;
      }
      stopRecorder();
      if (isRefusal(event.code)) { finish(closeReason(event)); return; }
      scheduleRetry(closeReason(event));
    };
  });

  const scheduleRetry = (message) => {
    if (stopped || retryTimer) return;
    if (retries >= MAX_RETRIES) {
      finish(`${message}. Check your connection, then press GO LIVE again.`);
      return;
    }
    retries += 1;
    const delay = Math.min(1000 * 2 ** (retries - 1), 15_000);
    report("reconnecting", `${message}. Retrying in ${Math.round(delay / 1000)}s…`);
    retryTimer = setTimeout(() => { retryTimer = null; if (!stopped) start(); }, delay);
  };

  const start = () => {
    if (stopped) return;
    report(retries ? "reconnecting" : "connecting");
    connect()
      .then((ws) => {
        if (stopped || ws !== socket) { try { ws.close(); } catch { /* gone */ } return; }
        const recorder = new MediaRecorder(stream, {
          mimeType: pickMimeType(),
          videoBitsPerSecond: 800_000,
          audioBitsPerSecond: 96_000,
        });
        recorder.ondataavailable = (e) => {
          if (!e.data?.size || ws.readyState !== 1) return;
          // A stalled uplink must not queue minutes of video in memory; the
          // next chunk carries a fresh keyframe, so dropping is safe.
          if (ws.bufferedAmount > MAX_BUFFERED) return;
          try { ws.send(e.data); } catch { /* closed between checks */ }
        };
        recorder.onstop = () => { if (rec === recorder) rec = null; };
        recorder.start(500); // flush every 500ms
        rec = recorder;
        retries = 0;
        report("live");
      })
      .catch((err) => {
        if (stopped) return;
        if (!err.retry) { finish(err.message); return; }
        scheduleRetry(err.message);
      });
  };

  start();

  // auto-stop when the user clicks "stop sharing"
  stream.getVideoTracks()[0].addEventListener("ended", () => finish(null));

  return { stop: () => finish(null) };
}
