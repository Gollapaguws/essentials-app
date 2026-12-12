import { BadRequestException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { Request, Response } from "express";
import { SKIP_PASSWORD_RESET_KEY } from "../common/skip-password-reset.decorator";
import { SessionController } from "./session.controller";
import type { DashboardSessionService } from "./dashboard-session.service";
import type { AgentIdentityService } from "./agent-identity.service";
import type { AgentContextService } from "./agent-context.service";

/** The controller only uses `get("origin")` for the recovery redirect; the guard puts the actor on `user`. */
const req = (origin?: string, user?: unknown) =>
  ({
    get: (header: string) => (header === "origin" ? origin : undefined),
    protocol: "http",
    user,
  }) as unknown as Request;

const res = {} as Response;

function build() {
  const sessions = {
    startRecovery: jest.fn().mockResolvedValue(undefined),
    devices: jest.fn().mockResolvedValue([]),
    revokeDevice: jest.fn().mockResolvedValue(undefined),
    adopt: jest.fn().mockResolvedValue(undefined),
    factors: jest.fn().mockResolvedValue({ totp: [] }),
    resolve: jest.fn().mockResolvedValue({ row: { userId: "user-1" }, session: {} }),
  };
  const agent = {
    configured: true,
    sign: jest.fn((userId: string) => ({ userID: userId, userHash: "signed-hash" })),
  };
  const context = {
    role: "promoter",
    summary: "Promoter.",
    facts: { upcoming_events: 1 },
    states: { must_reset_password: "no", has_artist_profile: "not_applicable", mfa_enrolled: "no" },
  };
  const agentContext = { for: jest.fn().mockResolvedValue(context) };
  return {
    controller: new SessionController(
      sessions as unknown as DashboardSessionService,
      agent as unknown as AgentIdentityService,
      agentContext as unknown as AgentContextService,
    ),
    sessions,
    agent,
    agentContext,
    context,
  };
}

const dto = { email: "dj@example.test", path: "/dashboard/auth/callback?type=recovery" };

const saved = { CORS_ORIGINS: process.env.CORS_ORIGINS, SITE_URL: process.env.SITE_URL };

beforeEach(() => {
  process.env.CORS_ORIGINS = "http://72.62.211.31:4200";
  process.env.SITE_URL = "https://essentialsedm.com";
});

afterAll(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("SessionController site handoff", () => {
  it("adopts the token pair the site already holds", async () => {
    const { controller, sessions } = build();

    await expect(
      controller.adopt({ accessToken: "at-site", refreshToken: "rt-site" }, res),
    ).resolves.toEqual({ ok: true });
    expect(sessions.adopt).toHaveBeenCalledWith("at-site", "rt-site", res);
  });

  it("adopts an access token with no refresh token", async () => {
    const { controller, sessions } = build();

    await controller.adopt({ accessToken: "at-site" }, res);

    expect(sessions.adopt).toHaveBeenCalledWith("at-site", null, res);
  });
});

describe("SessionController agent identity", () => {
  it("signs the caller's own id and adds their live context", async () => {
    const { controller, agent, agentContext, context } = build();

    await expect(controller.agentIdentity(req())).resolves.toEqual({
      userID: "user-1",
      userHash: "signed-hash",
      context,
    });
    expect(agent.sign).toHaveBeenCalledWith("user-1");
    expect(agentContext.for).toHaveBeenCalledWith("user-1", { mfaEnrolled: false, orgId: null });
  });

  it("scopes the context to the workspace the request is acting in", async () => {
    const { controller, agentContext } = build();

    await controller.agentIdentity(req(undefined, { sub: "user-1", orgId: "org-1" }));

    expect(agentContext.for).toHaveBeenCalledWith("user-1", {
      mfaEnrolled: false,
      orgId: "org-1",
    });
  });

  it("reports an enrolled authenticator so the agent stops telling them to add one", async () => {
    const { controller, sessions, agentContext } = build();
    sessions.factors.mockResolvedValue({
      totp: [{ id: "f1", name: null, status: "unverified" }, { id: "f2", name: null, status: "verified" }],
    });

    await controller.agentIdentity(req());

    expect(agentContext.for).toHaveBeenCalledWith("user-1", { mfaEnrolled: true, orgId: null });
  });

  it("still identifies the user when the identity provider cannot list factors", async () => {
    const { controller, sessions, agentContext } = build();
    sessions.factors.mockRejectedValue(new Error("gotrue down"));

    await expect(controller.agentIdentity(req())).resolves.toMatchObject({ userID: "user-1" });
    expect(agentContext.for).toHaveBeenCalledWith("user-1", {
      mfaEnrolled: undefined,
      orgId: null,
    });
  });

  it("refuses when no agent secret is configured", async () => {
    const { controller, agent } = build();
    agent.configured = false;

    await expect(controller.agentIdentity(req())).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(agent.sign).not.toHaveBeenCalled();
  });
});

describe("SessionController devices", () => {
  const id = "a".repeat(64);

  it("returns the account's sessions under one key", async () => {
    const { controller, sessions } = build();
    sessions.devices.mockResolvedValueOnce([{ id, current: true, aal: "aal2" }]);

    await expect(controller.devices(req())).resolves.toEqual({
      sessions: [{ id, current: true, aal: "aal2" }],
    });
    expect(sessions.devices).toHaveBeenCalledWith(expect.anything());
  });

  it("hands a revoke to the service with the caller's response", async () => {
    const { controller, sessions } = build();

    await controller.revoke(id, req(), res);

    expect(sessions.revokeDevice).toHaveBeenCalledWith(expect.anything(), res, id);
  });

  it("refuses an id that cannot name a session row", async () => {
    const { controller, sessions } = build();

    await expect(controller.revoke("not-a-hash", req(), res)).rejects.toBeInstanceOf(NotFoundException);
    expect(sessions.revokeDevice).not.toHaveBeenCalled();
  });
});

describe("SessionController recovery links", () => {
  it("sends the mail back to the dashboard, which is same-origin and not in CORS_ORIGINS", async () => {
    const { controller, sessions } = build();

    await controller.recover(dto, req("https://essentialsedm.com"), res);

    expect(sessions.startRecovery).toHaveBeenCalledWith(
      "dj@example.test",
      "https://essentialsedm.com/dashboard/auth/callback?type=recovery",
      res,
    );
  });

  it("also trusts an origin from the CORS allowlist", async () => {
    const { controller, sessions } = build();

    await controller.recover(dto, req("http://72.62.211.31:4200"), res);

    expect(sessions.startRecovery).toHaveBeenCalledWith(
      "dj@example.test",
      "http://72.62.211.31:4200/dashboard/auth/callback?type=recovery",
      res,
    );
  });

  it("refuses to aim the link at someone else's host", async () => {
    const { controller, sessions } = build();

    await expect(controller.recover(dto, req("https://evil.example"), res)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(sessions.startRecovery).not.toHaveBeenCalled();
  });

  it("falls back to a known host when no Origin is sent", async () => {
    const { controller, sessions } = build();

    await controller.recover(dto, req(), res);

    expect(sessions.startRecovery.mock.calls[0][1]).toBe(
      "http://72.62.211.31:4200/dashboard/auth/callback?type=recovery",
    );
  });
});

describe("SessionController two-step bootstrap", () => {
  // A forced password change can only run on an aal2 session once a factor
  // exists, so the MFA routes must stay reachable while the gate is pending —
  // otherwise the reset screen can never be satisfied.
  it.each([
    "factors",
    "enroll",
    "challenge",
    "verify",
    "recoveryStatus",
    "generateRecovery",
    "consumeRecovery",
  ])("leaves %s reachable before the first-login password is chosen", (method) => {
    const handler = (SessionController.prototype as unknown as Record<string, object>)[method];

    expect(Reflect.getMetadata(SKIP_PASSWORD_RESET_KEY, handler)).toBe(true);
  });
});
