import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { REQUEST_PATH_HEADER } from "@/lib/login-destination";
import { currentPrefixState } from "@/lib/public-site/prefix-lookup";
import { isReservedSegment, PAGES_PREFIX, PUBLIC_PAGE_HEADER, routeForPath } from "@/lib/public-site/prefix-rules";

// Two jobs, deciding nothing about who may see what:
//
// - Hands the requested path to server components. Layouts and pages can't
//   see the request URL in Next.js 16, but an unauthenticated visitor has to
//   be sent to /login?next=<page they asked for>, so this copies path + query
//   onto a request header that `loginUrl()` reads.
// - The public site's extra pages (docs/plans/public-site-plan.md §3.2): a
//   path under the community's chosen prefix is rewritten to the one internal
//   route, /public-page/<slug>, with a header naming the slug so that route
//   knows the visit came through here; an old prefix is permanently
//   redirected to the current one. The database is asked only for a first
//   segment that isn't the app's own and could be a prefix.
export async function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  const { pathname, search } = request.nextUrl;
  headers.set(REQUEST_PATH_HEADER, `${pathname}${search}`);
  // Only this proxy says a page came through the prefix.
  headers.delete(PUBLIC_PAGE_HEADER);

  const first = pathname.split("/").filter(Boolean)[0];
  if (first && !isReservedSegment(first) && PAGES_PREFIX.test(first)) {
    let route = null;
    try {
      route = routeForPath(pathname, await currentPrefixState());
    } catch (err) {
      // The database being away mustn't take the app's own pages with it.
      console.error("[proxy] couldn't read the public site's prefix", err);
    }
    if (route?.kind === "redirect") {
      return NextResponse.redirect(new URL(`${route.to}${search}`, request.url), 308);
    }
    if (route?.kind === "page") {
      headers.set(PUBLIC_PAGE_HEADER, route.slug);
      return NextResponse.rewrite(new URL(`/public-page/${route.slug}${search}`, request.url), {
        request: { headers },
      });
    }
  }
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Pages only: skip API routes, Next internals and files with an extension.
  matcher: ["/((?!api/|_next/|.*\\..*).*)"],
};
