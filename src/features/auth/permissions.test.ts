import { ORGANISATION_KINDS } from "@/lib/organisationKind";
import { describe, expect, it } from "vitest";
import {
  ACCESS,
  allows,
  canAccessRoute,
  homeRoute,
  homeRouteForUser,
  resolveUserType,
  type Viewer,
} from "./permissions";

const submitter: Viewer = {
  userType: "submitter",
  permissions: [
    "Grievance:read",
    "Grievance:write",
    "Grievance:create",
    "Grievance:export",
    "Grievance Organization:create",
  ],
};
const officer: Viewer = {
  userType: "staff",
  permissions: [
    "Grievance:read",
    "Grievance:write",
    "Grievance:report",
    "Grievance RBAC Assignment:read",
    "capability:grievance.officer_desk",
  ],
};
const admin: Viewer = {
  userType: "staff",
  permissions: [
    ...officer.permissions!,
    "Grievance:create",
    "Grievance:view_all_departments",
    "Grievance RBAC Assignment:report",
    "Grievance SLA Rule:report",
    "Grievance SLA Rule:write",
    "Notification:write",
  ],
};

describe("resolveUserType", () => {
  it("takes the view of the login card", () => {
    expect(resolveUserType("agent", admin.permissions!)).toBe("submitter");
    expect(resolveUserType("staff", submitter.permissions!)).toBe("staff");
  });

  it("follows the staff permission when no card was recorded", () => {
    expect(resolveUserType(null, officer.permissions!)).toBe("staff");
    expect(resolveUserType(null, submitter.permissions!)).toBe("submitter");
  });
});

describe("canAccessRoute", () => {
  it("denies an unknown route and always allows the unrestricted ones", () => {
    expect(canAccessRoute("/some-future-page", admin)).toBe(false);
    expect(canAccessRoute("/no-access", { permissions: [] })).toBe(true);
    expect(canAccessRoute("/profile", null)).toBe(true);
  });

  it("keeps staff screens out of the submitter view, whatever the permissions", () => {
    const both: Viewer = { ...admin, userType: "submitter" };
    for (const path of [
      "/dashboard",
      "/analytics-reporting",
      "/user-management",
      "/administration",
    ]) {
      expect(canAccessRoute(path, admin)).toBe(true);
      expect(canAccessRoute(path, both)).toBe(false);
    }
  });

  it("keeps submitter screens out of the staff view", () => {
    expect(canAccessRoute("/submit-grievance", submitter)).toBe(true);
    expect(canAccessRoute("/submit-grievance", admin)).toBe(false);
    for (const kind of ORGANISATION_KINDS)
      expect(canAccessRoute(`/${kind}`, admin)).toBe(false);
  });

  it("refines the staff view by permission", () => {
    expect(canAccessRoute("/dashboard/data", officer)).toBe(true);
    expect(canAccessRoute("/administration", officer)).toBe(false);
  });
});

describe("allows", () => {
  it("gates buttons by view and permission", () => {
    expect(allows(officer, ACCESS.manageCase)).toBe(true);
    expect(allows(submitter, ACCESS.manageCase)).toBe(false);
    expect(allows(submitter, ACCESS.exportCase)).toBe(true);
    expect(allows(officer, ACCESS.manageNotifications)).toBe(false);
    expect(allows(admin, ACCESS.allDepartments)).toBe(true);
  });
});

describe("homeRoute", () => {
  it("lands each view on its own home", () => {
    expect(homeRoute(submitter)).toBe("/submit-grievance");
    expect(homeRoute(officer)).toBe("/all-grievances");
    expect(homeRoute(admin)).toBe("/dashboard");
  });

  it("has no home through the wrong sign-in card", () => {
    expect(homeRoute({ ...submitter, userType: "staff" })).toBe("/no-access");
    expect(homeRoute({ ...officer, userType: "submitter" })).toBe("/no-access");
  });

  it("takes an unregistered organisation to its own screen, in the submitter view only", () => {
    expect(homeRouteForUser(submitter, "ngo")).toBe("/ngo");
    expect(homeRouteForUser(submitter, "ngo", true)).toBe("/submit-grievance");
    expect(homeRouteForUser(admin, "fpo")).toBe("/dashboard");
  });

  it("leaves the choice to the route guard while /auth/me has not answered", () => {
    expect(homeRouteForUser({}, null)).toBe("/");
  });
});
