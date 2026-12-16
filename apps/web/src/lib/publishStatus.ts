/**
 * What an event status means to the person reading it, and who acts next.
 *
 * `pending_venue_approval` is the dead end this exists for: the promoter cannot
 * publish the night and the venue manager does not see it on their events list,
 * so both screens show the same sentence about who waits and who approves.
 */
export interface PublishStatus {
  /** Short words for the status cell, in place of the raw database value. */
  label: string;
  /** The next action, or undefined when the status speaks for itself. */
  next?: string;
}

const COPY: Record<string, PublishStatus> = {
  draft: {
    label: "draft",
    next: "Not on the public site. Save it again to send it to the venue for approval.",
  },
  pending_venue_approval: {
    label: "waiting for venue approval",
    next: "The venue manager approves this night in the Venue Portal. Nobody can publish it before that.",
  },
  approved: {
    label: "on the public site",
    next: "Every DJ has the call. Record ticket sales on P&L so the night shows revenue.",
  },
  live: {
    label: "live",
    next: "The site lists it now and the front page links to it. Record ticket sales on P&L.",
  },
  completed: {
    label: "completed",
    next: "Pay the DJ fees on Settlements.",
  },
  cancelled: {
    label: "cancelled",
    next: "Not on the public site. Reopen it, or clone it to run the night again.",
  },
};

export function publishStatus(status: string): PublishStatus {
  return COPY[status] ?? { label: status.replaceAll("_", " ") };
}
