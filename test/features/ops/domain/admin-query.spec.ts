import { describe, expect, it } from "vitest";

import { adminHref, MAX_USER_SEARCH, parseAdminQuery } from "@/features/ops/domain/admin-query";

describe("parseAdminQuery", () => {
  it("reads the activity view and the Users view from the address, with safe defaults", () => {
    expect(parseAdminQuery({})).toEqual({ activity: "all", page: 1, user: "", usersPage: 1 });
    expect(parseAdminQuery({ activity: "votes", page: "3", user: "  H4kP ", usersPage: "2" })).toEqual({ activity: "votes", page: 3, user: "H4kP", usersPage: 2 });
  });
  it("falls back for anything odd: a bad filter, a page that is not a whole number or is out of range, a repeated or overlong parameter", () => {
    const query = parseAdminQuery({ activity: "nope", page: "-2", usersPage: "1.5", user: "x".repeat(200) });
    expect(query).toMatchObject({ activity: "all", page: 1, usersPage: 1 });
    expect(query.user).toHaveLength(MAX_USER_SEARCH);
    expect(parseAdminQuery({ page: "99999", usersPage: "abc" })).toMatchObject({ page: 1, usersPage: 1 });
    expect(parseAdminQuery({ user: ["first", "second"], page: ["2", "3"] })).toMatchObject({ user: "first", page: 2 });
  });
});

describe("adminHref", () => {
  const view = { activity: "rules", page: 2, user: "H4kP", usersPage: 3 } as const;
  it("keeps the other view when one changes", () => {
    expect(adminHref(view, { page: 3 })).toBe("/admin?activity=rules&page=3&user=H4kP&usersPage=3");
    expect(adminHref(view, { usersPage: 4 })).toBe("/admin?activity=rules&page=2&user=H4kP&usersPage=4");
    expect(adminHref(view, { activity: "logins", page: 1 })).toBe("/admin?activity=logins&user=H4kP&usersPage=3");
  });
  it("leaves the defaults out, and is plain /admin when nothing is set", () => {
    expect(adminHref(view, { user: "", usersPage: 1, activity: "all", page: 1 })).toBe("/admin");
  });
  it("writes a search as text, so nothing in it can add a parameter", () => {
    expect(adminHref({ ...view, user: "a&page=9" }, { page: 1, activity: "all", usersPage: 1 })).toBe("/admin?user=a%26page%3D9");
  });
});
