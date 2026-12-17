import { NextRequest, NextResponse } from "next/server";
import { TENANT_CONFIGS } from "@/tenants";
import { resolveProxyAuth } from "@/lib/supabase/proxy";
import type { StudioRole } from "@/lib/auth/types";
import { resolveTenantByHost, resolveTenantRedirectByHost } from "@/lib/tenant/routing";

const STATIC_FILE_EXTENSIONS = [
  ".css",
  ".js",
  ".mjs",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".svg",
  ".gif",
  ".ico",
  ".txt",
  ".xml",
  ".map",
  ".json",
  ".woff",
  ".woff2",
];

const GLOBAL_PATH_PREFIXES = ["/admin"] as const;

const TENANT_IDS = new Set(TENANT_CONFIGS.map((tenant) => tenant.id));

const PROTECTED_ROUTE_RULES: Record<string, StudioRole[]> = {
  dashboard: ["company", "professional", "individual", "superadmin"],
  "manage-users": ["company", "professional", "superadmin"],
  "manage-cohorts": ["company", "professional", "superadmin"],
  "assigned-activities": ["company", "professional", "superadmin"],
  "manage-programs": ["company", "professional", "superadmin"],
  "manage-events": ["company", "professional", "superadmin"],
  "manage-assessments": ["company", "professional", "superadmin"],
  "manage-wallet": ["company", "professional", "individual", "superadmin"],
  "request-coins": ["professional", "superadmin"],
  "buy-coins": ["company", "professional", "individual", "superadmin"],
  "my-activities": ["company", "professional", "individual", "superadmin"],
  "manage-referrals": ["company", "professional", "individual", "superadmin"],
};

function shouldBypass(pathname: string): boolean {
  if (pathname.startsWith("/api") || pathname.startsWith("/_next")) {
    return true;
  }

  return STATIC_FILE_EXTENSIONS.some((extension) => pathname.endsWith(extension));
}

function isGlobalPath(pathname: string): boolean {
  return GLOBAL_PATH_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function getEffectivePath(pathname: string, tenantId: string | null): string {
  if (!tenantId) return pathname;
  // Already tenant-prefixed (direct path access e.g. /coaching-studio/dashboard)
  if (pathname.startsWith(`/${tenantId}/`) || pathname === `/${tenantId}`) return pathname;
  // Domain-resolved tenant: prefix all paths
  return `/${tenantId}${pathname}`;
}

function resolveProtectedRoute(pathname: string): { tenantId: string; routeKey: string } | null {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length < 2) return null;

  const [tenantId, routeKey] = segments;
  if (!TENANT_IDS.has(tenantId)) return null;
  if (!(routeKey in PROTECTED_ROUTE_RULES)) return null;

  return { tenantId, routeKey };
}

function redirectTo(request: NextRequest, pathname: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  return NextResponse.redirect(url);
}

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  if (shouldBypass(pathname) || isGlobalPath(pathname)) {
    return NextResponse.next();
  }

  const host = request.headers.get("host") ?? "";
  const redirectTenant = resolveTenantRedirectByHost(host);
  if (redirectTenant) {
    const url = new URL("https://www.thestudioverse.in");
    url.pathname = pathname === "/" ? `/${redirectTenant.id}` : getEffectivePath(pathname, redirectTenant.id);
    url.search = request.nextUrl.search;
    return NextResponse.redirect(url);
  }

  const tenant = resolveTenantByHost(host);
  const tenantId = tenant?.id ?? null;
  const effectivePath = getEffectivePath(pathname, tenantId);
  const protectedRoute = resolveProtectedRoute(effectivePath);
  let finalize: <T extends NextResponse>(response: T) => T = (response) => response;

  if (protectedRoute) {
    const { role, applyCookies } = await resolveProxyAuth(request, protectedRoute.tenantId);

    if (!role) {
      return applyCookies(redirectTo(request, `/${protectedRoute.tenantId}/auth`));
    }

    const allowedRoles = PROTECTED_ROUTE_RULES[protectedRoute.routeKey];
    if (!allowedRoles.includes(role)) {
      return applyCookies(redirectTo(request, `/${protectedRoute.tenantId}/dashboard`));
    }

    finalize = applyCookies;
  }

  if (!tenant) {
    return finalize(NextResponse.next());
  }

  if (pathname === "/") {
    const url = request.nextUrl.clone();
    url.pathname = `/${tenant.id}`;
    return finalize(NextResponse.rewrite(url));
  }

  // Domain-resolved tenant: rewrite ALL paths that are not already tenant-prefixed
  if (!pathname.startsWith(`/${tenant.id}/`) && pathname !== `/${tenant.id}`) {
    const url = request.nextUrl.clone();
    url.pathname = `/${tenant.id}${pathname}`;
    return finalize(NextResponse.rewrite(url));
  }

  return finalize(NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
