import { ORGANISATION_ROUTE, type OrganisationKind } from '@/lib/organisationKind';

/**
 * What the signed-in person is shown, in two levels:
 *   1. The key of the login option that was pressed (`OAN IAM Service` id) picks the view.
 *   2. Permissions (`"<DocType>:<right>"`, `/auth/me`'s `data.permissions`) refine screens,
 *      the sidebar and buttons.
 *
 * The list also carries `capability:<app>.<name>`: facts the backend derives from its own records,
 * checked like any other permission.
 *
 * Display only: the backend checks the user's permissions on every call, whatever view is shown.
 */
export type UserType = 'submitter' | 'staff';

export interface Viewer {
  userType?: UserType | undefined;
  permissions?: readonly string[] | undefined;
}

export interface Access {
  /** Only this view has it; absent means both. */
  userType?: UserType;
  /** Held when the user has at least one of these. */
  anyOf: readonly string[];
}

export const ACCESS = {
  submitGrievance: { userType: 'submitter', anyOf: ['Grievance:create'] },
  manageCase: { userType: 'staff', anyOf: ['Grievance:write'] },
  exportCase: { anyOf: ['Grievance:export'] },
  manageNotifications: { userType: 'staff', anyOf: ['Notification:write'] },
  allDepartments: { anyOf: ['Grievance:view_all_departments'] },
} as const satisfies Record<string, Access>;

/** What a view needs before anything in it is shown: the staff view is for those on an officer desk. */
const VIEW_ACCESS: Partial<Record<UserType, readonly string[]>> = {
  staff: ['capability:grievance.officer_desk'],
};

const organisationScreen: Access = { userType: 'submitter', anyOf: ['Grievance Organization:create'] };

/** A dashboard route absent from here and from `UNRESTRICTED_ROUTES` is denied. */
const ROUTE_ACCESS: Record<string, Access> = {
  '/dashboard': { userType: 'staff', anyOf: ['Grievance:report'] },
  '/submit-grievance': ACCESS.submitGrievance,
  '/all-grievances': { anyOf: ['Grievance:read'] },
  '/grievances': { anyOf: ['Grievance:read'] },
  '/analytics-reporting': { userType: 'staff', anyOf: ['Grievance:report'] },
  '/user-management': { userType: 'staff', anyOf: ['Grievance RBAC Assignment:report'] },
  '/administration': { userType: 'staff', anyOf: ['Grievance SLA Rule:report'] },
  [ORGANISATION_ROUTE.ngo]: organisationScreen,
  [ORGANISATION_ROUTE.fpo]: organisationScreen,
};

/** Open to every signed-in user. `/no-access` must stay: it is where a user with no home lands. */
const UNRESTRICTED_ROUTES = ['/no-access', '/profile'];

/** `Grievance RBAC Assignment:read` is held by staff and not by submitters. */
const STAFF_PERMISSION = 'Grievance RBAC Assignment:read';

/**
 * Where each view lands: the first entry whose permission is held. A view with no match is the
 * wrong sign-in card for this account.
 */
const HOME_ROUTES: Record<UserType, readonly { route: string; permission: string }[]> = {
  submitter: [
    { route: '/submit-grievance', permission: 'Grievance:create' },
    { route: '/all-grievances', permission: 'Grievance:create' },
  ],
  staff: [
    // Only who may set the SLA rules starts on the dashboard; other staff start on their cases.
    { route: '/dashboard', permission: 'Grievance SLA Rule:write' },
    { route: '/all-grievances', permission: STAFF_PERMISSION },
  ],
};

const NO_HOME_ROUTE = '/no-access';

/** The view of each login option key. `bene` is the farmer card's key when no option is listed for it. */
const LOGIN_VIEWS: ReadonlyMap<unknown, UserType> = new Map<unknown, UserType>([
  ['agent', 'submitter'],
  ['beneficiary', 'submitter'],
  ['bene', 'submitter'],
  ['staff', 'staff'],
]);

/** The view of `loginKey`; with no or an unknown key (`local`), the view follows the permissions. */
export function resolveUserType(loginKey: unknown, permissions: readonly string[]): UserType {
  const view = LOGIN_VIEWS.get(loginKey);
  if (view) return view;
  return permissions.includes(STAFF_PERMISSION) ? 'staff' : 'submitter';
}

export function allows(viewer: Viewer | null | undefined, access: Access): boolean {
  if (!viewer) return false;
  if (access.userType && access.userType !== viewer.userType) return false;
  const viewNeeds = viewer.userType ? (VIEW_ACCESS[viewer.userType] ?? []) : [];
  if (!viewNeeds.every((permission) => viewer.permissions?.includes(permission))) return false;
  return access.anyOf.some((permission) => viewer.permissions?.includes(permission));
}

// Exact-or-segment match: `/login` matches `/login/x`, never `/login-history`.
function matchesRoute(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

/** The route keys `viewer` may open. */
export function allowedRoutes(viewer: Viewer | null | undefined): string[] {
  return Object.entries(ROUTE_ACCESS)
    .filter(([, access]) => allows(viewer, access))
    .map(([route]) => route);
}

export function canOpenRoute(pathname: string, routes: readonly string[]): boolean {
  return [...UNRESTRICTED_ROUTES, ...routes].some((route) => matchesRoute(pathname, route));
}

export function canAccessRoute(pathname: string, viewer: Viewer | null | undefined): boolean {
  return canOpenRoute(pathname, allowedRoutes(viewer));
}

export function homeRoute(viewer: Viewer): string {
  const home = viewer.userType
    ? HOME_ROUTES[viewer.userType].find(
        ({ route, permission }) => viewer.permissions?.includes(permission) && canAccessRoute(route, viewer)
      )
    : undefined;
  return home?.route ?? NO_HOME_ROUTE;
}

/**
 * Where a user lands after signing in: `homeRoute`, except that an NGO or FPO representative in
 * the submitter view goes to their organisation's screen until the organisation is registered.
 * `/` while `/auth/me` has not answered: `proxy.ts` sends it on.
 */
export function homeRouteForUser(
  viewer: Viewer,
  organisationKind: OrganisationKind | null,
  organisationRegistered = false
): string {
  if (!viewer.permissions) return '/';
  if (organisationKind && !organisationRegistered) {
    const route = ORGANISATION_ROUTE[organisationKind];
    if (canAccessRoute(route, viewer)) return route;
  }
  return homeRoute(viewer);
}
