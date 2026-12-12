import {
  Injectable,
  Logger,
  OnModuleDestroy,
} from "@nestjs/common";
import { WebSocketServer, WebSocket, RawData } from "ws";
import type { IncomingMessage, Server } from "http";
import type { Request } from "express";
import type { Role } from "@prisma/client";
import { LiveService } from "./live.service";
import { LiveBookingService } from "./live-booking.service";
import { SupabaseTokenService } from "../auth/supabase-token.service";
import { AuthUserService } from "../auth/auth-user.service";
import { DashboardSessionService } from "../auth/dashboard-session.service";

/** Artists broadcast from the dashboard; admins keep the front-page screen share. */
const BROADCAST_ROLES: readonly Role[] = ["artist", "admin"];
/** How often a connected socket is pinged. */
const HEARTBEAT_MS = 30_000;
/** Close a broadcaster that has not sent media for this long. */
const STALL_MS = 20_000;

interface IngestSocket {
  /** Answered the last ping; a half-open TCP connection never does. */
  alive: boolean;
  /** Passed authorization and owns the ingest engine. */
  accepted: boolean;
  /** When the last media frame arrived. */
  lastFrame: number;
  /** Already counted in `ingestClients`. */
  counted: boolean;
  /** Close already requested; do not re-check it every heartbeat. */
  dropped: boolean;
}

/**
 * Raw-WS ingest endpoint (browser → RTSP).
 * The browser streams a live WebM container (VP8/VP9 + Opus, MediaRecorder)
 * as plain binary frames; ffmpeg re-encodes and pushes to MediaMTX.
 * DJs authenticate with the dashboard's httpOnly session cookie (sent on the
 * WS handshake); the public site still passes its Supabase token via ?token=.
 * Admins additionally need aal2, as before.
 * Only one broadcast can run at a time, so the ffmpeg input is stopped when the
 * last broadcaster disconnects.
 */
@Injectable()
export class LiveGateway implements OnModuleDestroy {
  private readonly logger = new Logger(LiveGateway.name);
  private wss: WebSocketServer | null = null;
  private ingestClients = 0;
  private readonly sockets = new Map<WebSocket, IngestSocket>();
  private heartbeat: NodeJS.Timeout | null = null;
  private unsubscribeIngestDown: (() => void) | null = null;

  constructor(
    private live: LiveService,
    private liveBookings: LiveBookingService,
    private tokens: SupabaseTokenService,
    private users: AuthUserService,
    private sessions: DashboardSessionService,
  ) {}

  /** Browser origins that may open the ingest socket. */
  private allowedOrigins(): string[] {
    const values = [
      process.env.CORS_ORIGINS,
      process.env.SITE_URL,
      process.env.APP_URL,
      "https://sonus.essentialsedm.com",
    ];
    const origins = new Set<string>();
    for (const value of values) {
      for (const part of (value ?? "").split(",")) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        try {
          origins.add(new URL(trimmed).origin);
        } catch {
          // Ignore a malformed env value; the explicit production origins above
          // still apply.
        }
      }
    }
    return [...origins];
  }

  /**
   * Cookie-authenticated WebSockets need an Origin check: browsers attach the
   * dashboard cookie to the handshake, and without this another site could try
   * to ride an open session. Native clients have no Origin and are allowed.
   */
  private assertOrigin(req: IncomingMessage): void {
    const origin = req.headers.origin;
    if (origin && !this.allowedOrigins().includes(origin)) {
      throw new Error("Origin not allowed");
    }
  }

  /** Cookie session or bearer token → a role allowed to broadcast, plus its account id. */
  private async authorize(req: IncomingMessage, token: string): Promise<{ role: Role; userId: string | null }> {
    this.assertOrigin(req);
    const session = token
      ? await this.tokens.verify(token)
      : (await this.sessions.resolve(req as unknown as Request)).session;
    const identity = await this.users.resolveUser(session.sub, session.email);
    const role = (identity?.role ?? session.role ?? null) as Role;
    if (!BROADCAST_ROLES.includes(role)) throw new Error("DJ or admin account required");
    // DJs are not MFA-enrolled; admins keep the stricter front-page rule.
    if (role === "admin" && session.aal !== "aal2") throw new Error("MFA required");
    return { role, userId: identity?.id ?? null };
  }

  private clientGone() {
    this.ingestClients = Math.max(0, this.ingestClients - 1);
    if (this.ingestClients === 0) this.live.stopIngest();
  }

  /** Close a socket with a reason, then force it shut if it does not answer. */
  private drop(ws: WebSocket, code: number, reason: string) {
    const state = this.sockets.get(ws);
    if (state) state.dropped = true;
    try { ws.close(code, reason.slice(0, 120)); } catch { /* already closing */ }
    const timer = setTimeout(() => { try { ws.terminate(); } catch { /* gone */ } }, 5_000);
    timer.unref?.();
  }

  /**
   * A browser that slept, changed networks or lost its uplink leaves a
   * half-open socket: the server keeps its ffmpeg ingest alive, the feed stays
   * "LIVE" at 0 fps, and every other broadcast is refused. Ping it and close
   * the ones that stop answering or stop sending media.
   */
  private checkSockets() {
    const now = Date.now();
    for (const [ws, state] of this.sockets) {
      if (state.dropped) continue;
      if (!state.alive) {
        this.logger.warn("ingest socket missed a heartbeat");
        this.drop(ws, 4000, "Heartbeat lost");
        continue;
      }
      if (state.accepted && now - state.lastFrame > STALL_MS) {
        this.logger.warn("ingest socket stopped sending media");
        this.drop(ws, 4008, "No media received");
        continue;
      }
      state.alive = false;
      try { ws.ping(); } catch { /* closing */ }
    }
  }

  /** Called from main.ts once the HTTP server is listening. */
  attach(server: Server) {
    this.wss = new WebSocketServer({
      server,
      path: "/live/ingest",
      // The site sends ["bearer", <jwt>] so the token stays out of the URL and
      // access logs. Dashboard browsers use the httpOnly cookie instead.
      handleProtocols: (protocols) => (protocols.has("bearer") ? "bearer" : false),
    });
    this.wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
      const protocols = String(req.headers["sec-websocket-protocol"] ?? "")
        .split(",")
        .map((part) => part.trim());
      const token = protocols[0] === "bearer" ? protocols[1] ?? "" : "";
      this.logger.log(`ingest connect: token ${token ? "present" : "absent"}, cookie ${req.headers.cookie ? "present" : "absent"}`);
      const state: IngestSocket = { alive: true, accepted: false, lastFrame: Date.now(), counted: false, dropped: false };
      this.sockets.set(ws, state);
      ws.on("pong", () => { state.alive = true; });
      ws.on("close", () => {
        const previous = this.sockets.get(ws);
        this.sockets.delete(ws);
        if (previous?.counted) this.clientGone();
      });
      // Without this, a broken frame would emit 'error' with no listener.
      ws.on("error", (e) => {
        this.logger.warn(`ingest socket: ${e.message}`);
        this.drop(ws, 1011, "Socket error");
      });
      (async () => {
        const { role, userId } = await this.authorize(req, token);
        // A DJ may only broadcast inside a booked live session.
        const active = role === "artist" && userId ? await this.liveBookings.activeForUser(userId) : null;
        if (role === "artist" && !active) {
          throw new Error("No live session is booked for right now");
        }
        // startIngest is idempotent but single-broadcast: another live DJ owns it.
        if (!this.live.startIngest()) throw new Error("A broadcast is already live");
        this.live.setBroadcaster(
          role === "admin"
            ? { bookingId: null, stageName: "SONUS", title: "Studio broadcast" }
            : { bookingId: active!.id, stageName: active!.stageName, title: active!.title },
        );
        this.ingestClients += 1;
        state.accepted = true;
        state.counted = true;
        state.lastFrame = Date.now();
        this.logger.log(`ingest accepted (${role})`);
        ws.on("message", (data: RawData) => {
          state.lastFrame = Date.now();
          const buf = Buffer.isBuffer(data)
            ? data
            : Buffer.concat(
                (data as (Buffer | ArrayBuffer)[]).map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p as ArrayBuffer))),
              );
          if (buf.length) this.live.writeIngest(buf);
        });
      })().catch((e) => {
        this.logger.warn(`ingest rejected: ${(e as Error).message}`);
        this.drop(ws, 4401, String((e as Error).message));
      });
    });
    this.wss.on("error", (e) => this.logger.error(`ws: ${e.message}`));

    // When ffmpeg dies mid-broadcast the browser keeps encoding into a pipe
    // nobody reads: viewers freeze while the DJ's page still says LIVE. Close
    // the socket with a reason so the client can reconnect from scratch.
    this.unsubscribeIngestDown = this.live.onIngestDown((reason) => {
      this.logger.warn(`ingest engine down: ${reason}`);
      for (const [ws, state] of this.sockets) if (state.accepted) this.drop(ws, 1011, reason);
    });

    this.heartbeat = setInterval(() => this.checkSockets(), HEARTBEAT_MS);
    this.heartbeat.unref?.();

    this.logger.log("live ingest WS ready at /live/ingest");
  }

  /** Keep a reference so the module graph keeps the gateway provider alive. */
  get server() {
    return this.wss;
  }

  onModuleDestroy() {
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.unsubscribeIngestDown?.();
    this.unsubscribeIngestDown = null;
    for (const ws of this.sockets.keys()) {
      try { ws.terminate(); } catch { /* gone */ }
    }
    this.sockets.clear();
    this.wss?.close();
    this.wss = null;
  }
}
