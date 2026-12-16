import { describe, expect, it } from "vitest";
import { nextPath, withNext } from "./nextPath";

describe("nextPath", () => {
  it("returns the page an invite link named", () => {
    expect(nextPath("?next=%2Finvite%2Fabc")).toBe("/invite/abc");
  });

  it("returns null when the link named nothing", () => {
    expect(nextPath("")).toBeNull();
    expect(nextPath("?other=1")).toBeNull();
  });

  it("refuses another host, which would make the form an open redirect", () => {
    expect(nextPath("?next=%2F%2Fevil.example%2Flogin")).toBeNull();
    expect(nextPath("?next=https%3A%2F%2Fevil.example")).toBeNull();
  });

  it("refuses the sign-in page itself, so sign-in cannot loop", () => {
    expect(nextPath("?next=%2Flogin")).toBeNull();
    expect(nextPath("?next=%2Flogin%3Fnext%3D%2Finvite%2Fabc")).toBeNull();
  });

  it("refuses a sign-in step as the destination", () => {
    expect(nextPath("?next=%2Fauth%2Fmfa")).toBeNull();
    expect(nextPath("?next=%2Fauth%2Fpassword")).toBeNull();
  });
});

describe("withNext", () => {
  it("carries the return path to a step that has no query yet", () => {
    expect(withNext("/auth/mfa", "?next=%2Finvite%2Fabc")).toBe("/auth/mfa?next=%2Finvite%2Fabc");
  });

  it("keeps the step's own query parameters", () => {
    expect(withNext("/auth/password?recovery=1", "?next=%2Finvite%2Fabc")).toBe(
      "/auth/password?recovery=1&next=%2Finvite%2Fabc",
    );
  });

  it("leaves the step bare when there is no safe return path", () => {
    expect(withNext("/auth/mfa", "")).toBe("/auth/mfa");
    expect(withNext("/auth/mfa", "?next=https%3A%2F%2Fevil.example")).toBe("/auth/mfa");
  });
});
