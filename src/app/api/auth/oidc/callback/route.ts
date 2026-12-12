import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { getOrCreateCommunity } from "@/lib/community";
import { resolveOidcSignIn } from "@/lib/sign-in/resolve";
import { handleOidcCallback, OIDC_FLOW_COOKIE } from "@/lib/oidc";
import { createSession } from "@/lib/session";
import { firstLoginDestination } from "@/lib/first-login";
import { clearLoginDestination, readLoginDestination, withNextParam } from "@/lib/login-destination";
import { resolveAppUrl } from "@/lib/app-url";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const appUrl = resolveAppUrl(request);
  const jar = await cookies();
  // The flow cookie is genuinely one-time — cleared here regardless of
  // how this request turns out, same "single-use" posture a magic-link
  // token's own consumedAt already enforces.
  const raw = jar.get(OIDC_FLOW_COOKIE)?.value;
  jar.delete(OIDC_FLOW_COOKIE);

  // The page the visitor was trying to open — stored by the login route
  // when the "Sign in with Zitadel" link carried ?next= — read without
  // consuming it so the error redirects below can put it on the retry
  // URL too. Re-validated on every read.
  const intended = await readLoginDestination();

  if (!raw) {
    return NextResponse.redirect(new URL(withNextParam("/login?error=oidc_state_missing", intended), appUrl));
  }

  let flow: { state: string; nonce: string; codeVerifier: string };
  try {
    flow = JSON.parse(raw);
  } catch {
    return NextResponse.redirect(new URL("/login?error=oidc_state_missing", appUrl));
  }

  const community = await getOrCreateCommunity();

  // openid-client derives the redirect_uri it sends to the token endpoint
  // straight from this URL's origin+path (query stripped) — it has to be
  // byte-for-byte the same redirect_uri the login route sent to the IdP.
  // request.url is the raw URL as Next.js sees it, which behind Caddy is
  // plain http on an internal port; building off appUrl (the same
  // resolveAppUrl used for that original redirect_uri) instead of
  // request.url is what keeps the two in sync.
  const currentUrl = new URL(request.nextUrl.pathname + request.nextUrl.search, appUrl);

  let result;
  try {
    result = await handleOidcCallback(community, currentUrl, {
      expectedState: flow.state,
      expectedNonce: flow.nonce,
      pkceCodeVerifier: flow.codeVerifier,
    });
  } catch (err) {
    // openid-client's own error classes (e.g. a token endpoint's error
    // response body) carry the real `error`/`error_description` as
    // plain enumerable properties that a bare `console.error(err)`
    // doesn't surface — log those explicitly so a real IdP's rejection
    // reason is visible in server logs instead of just a generic
    // "server responded with an error" stack.
    console.error(
      "[auth/oidc/callback] OIDC login failed:",
      err instanceof Error ? Object.assign({ message: err.message, cause: err.cause }, err) : err,
    );
    return NextResponse.redirect(new URL(withNextParam("/login?error=oidc_error", intended), appUrl));
  }

  // "No qualifying role → a real, visible 'not authorized for
  // Orchard' page, never a silent account creation" — see
  // docs/plans/development-plan.md's Phase 57. Checked before any
  // Member/MemberIdentity row is ever touched.
  if (!result.hasRequiredRole) {
    return NextResponse.redirect(new URL(withNextParam("/login?error=oidc_not_authorized", intended), appUrl));
  }

  // Which member is this person — or, if Orchard won't decide that by itself, nobody yet
  // (docs/plans/admission-flow.md §6a): a sign-in that matches an existing member only by address,
  // or that isn't admitted here when the community only lets admitted people in, is held for
  // an administrator rather than creating an account.
  const resolution = await resolveOidcSignIn(community, {
    sub: result.sub,
    email: result.email,
    emailVerified: result.emailVerified,
    nickname: result.nickname,
    givenName: result.givenName,
  });
  if (resolution.kind === "held") {
    return NextResponse.redirect(new URL(withNextParam("/login?error=oidc_held", intended), appUrl));
  }
  if (resolution.kind === "turned_away") {
    return NextResponse.redirect(new URL(withNextParam("/login?error=oidc_not_authorized", intended), appUrl));
  }
  const memberRow = resolution.member;
  await createSession(memberRow.id);

  // The destination wins over the walkthrough-or-/dashboard rule, so the
  // visitor lands on the page they were trying to open — a new member
  // gets the deep link, not the walkthrough.
  await clearLoginDestination();
  return NextResponse.redirect(new URL(intended ?? (await firstLoginDestination(memberRow)), appUrl));
}
