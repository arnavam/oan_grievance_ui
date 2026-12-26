import { allowedRoutes, homeRoute, resolveUserType } from '@/features/auth/permissions';
import { logger } from '@/lib/logger';
import { requestBackendAuth } from '@/lib/oanAuthBackend';
import { z } from 'zod';

// The routes the signed-in user may open, kept in an httpOnly cookie so `proxy.ts` does not ask
// the backend on every navigation. A login, a token refresh and an IAM landing all clear it
// (`session.ts`), so the next page load reads `/auth/me` again. Like a decoded access token it
// is read for routing only: the backend checks every API call itself.

const routeAccessSchema = z.object({
  sub: z.string(),
  portal: z.string(),
  home: z.string(),
  routes: z.array(z.string()),
});

export type RouteAccess = z.infer<typeof routeAccessSchema>;

export function encodeRouteAccess(access: RouteAccess): string {
  return Buffer.from(JSON.stringify(access)).toString('base64url');
}

/** The cookie's content, or null when it was written for another user or login card. */
export function decodeRouteAccess(value: string | undefined, sub: string, portal: string): RouteAccess | null {
  if (!value) return null;
  try {
    const parsed = routeAccessSchema.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
    return parsed.success && parsed.data.sub === sub && parsed.data.portal === portal ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Null when the backend cannot say: the caller then lets the page load and the API decide. */
export async function fetchRouteAccess(
  token: string,
  sub: string,
  portal: string,
  clientIp: string
): Promise<RouteAccess | null> {
  try {
    const { data } = await requestBackendAuth<{ permissions?: unknown }>(
      '/api/v1/auth/me',
      { method: 'GET', headers: { Authorization: `Bearer ${token}` } },
      clientIp
    );
    const permissions = z.array(z.string()).safeParse(data?.permissions);
    if (!permissions.success) return null;
    const viewer = { permissions: permissions.data, userType: resolveUserType(portal, permissions.data) };
    return { sub, portal, home: homeRoute(viewer), routes: allowedRoutes(viewer) };
  } catch (error) {
    logger.warn('Route access lookup failed:', error);
    return null;
  }
}
