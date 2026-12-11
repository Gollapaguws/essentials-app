import type { Role } from "@prisma/client";
import { ROLES_KEY } from "./roles.decorator";
import { ArtistsController } from "../artists/artists.controller";
import { InvoicesController } from "../artists/invoices.controller";
import { DoorGigsController } from "../door-gigs/door-gigs.controller";
import { EventsController } from "../events/events.controller";
import { VenuesController } from "../venues/venues.controller";

jest.mock("@essentials/db", () => ({
  prisma: {},
  ArtistBookingStatus: {},
  EventStatus: {},
  // The controller validates a checklist phase against the schema's enum, which
  // it reads at class-definition time — so the mock has to carry the values.
  ChecklistPhase: {
    venue_and_tech: "venue_and_tech",
    lineup_and_ticketing: "lineup_and_ticketing",
    night_of_execution: "night_of_execution",
  },
}));

/** Roles attached to a handler by `@Auth(...)` (via `@Roles(...)`). */
function rolesOf(controller: { prototype: object }, method: string): Role[] {
  const handler = (controller.prototype as Record<string, unknown>)[method];
  return (Reflect.getMetadata(ROLES_KEY, handler as object) as Role[] | undefined) ?? [];
}

/**
 * A promoter runs the night end to end: create events, add the venues they use,
 * review the DJ roster and approve or decline every application. Pinning the
 * role metadata keeps a later `@Auth` edit from locking promoters out silently.
 */
describe("promoter access", () => {
  it.each([
    ["create an event", EventsController, "create"],
    ["edit an event", EventsController, "update"],
    ["clone, cancel, reopen or delete an event", EventsController, "listForPromoter"],
    ["check a guest in at the door", EventsController, "checkIn"],
    ["see every night's P&L", EventsController, "pnlOverview"],
    ["edit a night's ticket bands, costs and checklist", EventsController, "pnlTerms"],
    ["create a venue", VenuesController, "create"],
    ["see the venues it manages", VenuesController, "mine"],
    ["see events awaiting the venue's approval", VenuesController, "pending"],
    ["approve or reject those events", VenuesController, "decide"],
    ["edit its venues", VenuesController, "update"],
    ["view the artist roster", ArtistsController, "roster"],
    ["open a DJ's profile and booking history", ArtistsController, "detail"],
    ["read their own note on a DJ", ArtistsController, "note"],
    ["save their own note on a DJ", ArtistsController, "saveNote"],
    ["list DJ applications", ArtistsController, "applications"],
    ["confirm or decline a DJ application", ArtistsController, "decide"],
    ["see the invoices DJs and door staff send", InvoicesController, "received"],
    ["email an invoice on", InvoicesController, "email"],
    ["mark an invoice paid", InvoicesController, "markPaid"],
    ["print an invoice", InvoicesController, "print"],
    ["print the invoice statement", InvoicesController, "statementPrint"],
    ["download the invoice statement", InvoicesController, "statementCsv"],
    ["email the invoice statement", InvoicesController, "emailStatement"],
    ["email a door invoice on", DoorGigsController, "email"],
    ["mark a door invoice paid", DoorGigsController, "markPaid"],
    ["print a door invoice", DoorGigsController, "print"],
  ])("allows a promoter to %s", (_label, controller, method) => {
    expect(rolesOf(controller, method)).toContain("promoter");
  });

  it("lets an admin edit any event too", () => {
    expect(rolesOf(EventsController, "update")).toContain("admin");
  });

  it("keeps guests out of the promoter-only writes", () => {
    expect(rolesOf(VenuesController, "create")).not.toContain("guest");
    expect(rolesOf(ArtistsController, "decide")).not.toContain("guest");
    expect(rolesOf(EventsController, "checkIn")).not.toContain("guest");
  });
});
