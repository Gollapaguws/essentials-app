import { ForbiddenException } from "@nestjs/common";
import type { JwtUser } from "./roles.guard";
import {
  canManageEvent,
  canManageSocialPost,
  canManageVenue,
  doorEventScope,
  eventScope,
  requireWorkspace,
  socialPostScope,
  venueScope,
} from "./org-scope";

const user = (over: Partial<JwtUser> = {}): JwtUser =>
  ({ sub: "user-a", email: "a@example.com", role: "promoter", orgId: "org-a", ...over }) as JwtUser;

describe("eventScope", () => {
  it("confines a member to the active workspace, plus their own legacy rows", () => {
    expect(eventScope(user())).toEqual({
      OR: [{ orgId: "org-a" }, { orgId: null, promoterId: "user-a" }],
    });
  });

  it("does not include any other workspace, even where the person is also a member", () => {
    const filter = eventScope(user({ orgId: "org-b" }));
    expect(JSON.stringify(filter)).not.toContain("org-a");
    expect(filter).toEqual({ OR: [{ orgId: "org-b" }, { orgId: null, promoterId: "user-a" }] });
  });

  it("gives a person with no workspace only their own unassigned rows", () => {
    expect(eventScope(user({ orgId: null, role: "guest" }))).toEqual({
      orgId: null,
      promoterId: "user-a",
    });
  });

  it("gives an admin the global filter", () => {
    expect(eventScope(user({ role: "admin" }))).toEqual({});
  });
});

describe("venueScope and socialPostScope", () => {
  it("uses the matching legacy owner column", () => {
    expect(venueScope(user())).toEqual({
      OR: [{ orgId: "org-a" }, { orgId: null, managerId: "user-a" }],
    });
    expect(socialPostScope(user())).toEqual({
      OR: [{ orgId: "org-a" }, { orgId: null, createdBy: "user-a" }],
    });
  });
});

describe("doorEventScope", () => {
  it("only matches nights the host is booked on", () => {
    expect(doorEventScope(user({ role: "door" }))).toEqual({
      doorBookings: {
        some: { status: { not: "cancelled" }, profile: { userId: "user-a" } },
      },
    });
  });
});

describe("canManageEvent", () => {
  const liveNight = { promoterId: "user-b", orgId: "org-b", venue: { managerId: "manager-b" } };

  it("refuses a row from another workspace even when this person created it", () => {
    // The dual-member leak: user-a owns this night personally, but it belongs to
    // org-b and the request is acting in org-a.
    expect(canManageEvent(user(), liveNight)).toBe(false);
    expect(canManageEvent(user({ orgId: "org-b" }), liveNight)).toBe(true);
  });

  it("allows the workspace's promoter and its venue manager", () => {
    expect(canManageEvent(user({ role: "promoter" }), { ...liveNight, orgId: "org-a" })).toBe(true);
    expect(
      canManageEvent(user({ role: "venue_manager", orgId: "sonus" }), {
        promoterId: "user-b",
        orgId: "org-b",
        venue: { managerId: "user-a" },
      }),
    ).toBe(true);
  });

  it("keeps legacy unassigned rows editable by their creator only", () => {
    const legacy = { promoterId: "user-a", orgId: null, venue: { managerId: null } };
    expect(canManageEvent(user(), legacy)).toBe(true);
    expect(canManageEvent(user({ sub: "someone-else" }), legacy)).toBe(false);
  });

  it("never grants a door login management rights through the role alone", () => {
    expect(canManageEvent(user({ role: "door", orgId: "sonus" }), liveNight)).toBe(false);
  });

  it("lets an admin manage anything", () => {
    expect(canManageEvent(user({ role: "admin" }), liveNight)).toBe(true);
  });
});

describe("canManageVenue", () => {
  it("scopes a workspace-owned room to that workspace", () => {
    expect(canManageVenue(user(), { managerId: "user-a", orgId: "org-b" })).toBe(false);
    expect(canManageVenue(user(), { managerId: "someone", orgId: "org-a" })).toBe(true);
  });

  it("keeps a venue manager's own room reachable across workspaces", () => {
    expect(
      canManageVenue(user({ role: "venue_manager", orgId: "sonus" }), {
        managerId: "user-a",
        orgId: "org-b",
      }),
    ).toBe(true);
  });
});

describe("canManageSocialPost", () => {
  it("does not let personal authorship override the workspace", () => {
    expect(
      canManageSocialPost(user(), { createdBy: "user-a", orgId: "org-b" }),
    ).toBe(false);
    expect(canManageSocialPost(user(), { createdBy: "user-a", orgId: null })).toBe(true);
  });
});

describe("requireWorkspace", () => {
  it("refuses a request that needs a workspace and has none", () => {
    expect(() => requireWorkspace(user({ orgId: null }))).toThrow(ForbiddenException);
    expect(requireWorkspace(user())).toBe("org-a");
  });
});
