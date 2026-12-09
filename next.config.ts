import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Next 16 builds and serves with Turbopack by default, and refuses to
  // build when a `webpack` function is present with no `turbopack` key — so
  // this empty object is a decision, not a placeholder: it states that this
  // app builds on Turbopack.
  //
  // This file used to carry two webpack-only things, both gone:
  //  - a `webpack` function that externalised Node builtins for the *edge*
  //    compile of src/instrumentation.ts. `next dev` compiled that hook under
  //    the edge config regardless of whether the app had edge routes, and
  //    webpack resolved every dynamic import() at parse time, so every page
  //    500'd ("Node builtins"). Turbopack doesn't hit it: checked, `next dev`
  //    serves pages and the scheduler's jobs register.
  //  - `experimental.webpackMemoryOptimizations`, for the small-VPS build.
  //    Measured on this app, Turbopack builds in ~9s at ~1.7GB peak against
  //    ~37s at ~2.5GB for webpack with that flag, so the saving it was after
  //    comes free.
  // If webpack is ever needed again, `next build --webpack` still works, and
  // the removed workaround is in git history (4314321).
  turbopack: {},
  // The service worker (public/sw.js) must never be served from a cache: a
  // browser decides whether there is an update by re-fetching it, and a copy
  // held by the HTTP cache or a proxy would pin people to an old worker. Only
  // this file, so everything else keeps its normal caching.
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
  experimental: {
    serverActions: {
      // A Server Action rejects bodies over 1 MB by default, which would make
      // the community icon upload fail before it ever reaches validation.
      // 8 MB matches the PNG cap in src/lib/settings/community-icon.ts.
      bodySizeLimit: "8mb",
    },
  },
  // The Dockerfile's own `checks` stage already runs lint and tsc (as a fast
  // pre-check ahead of the real build, via scripts/rebuild.sh), so doing it
  // again inside `next build` is duplicated memory and time on a box already
  // tight on both. (Next no longer lints during a build at all as of 16, so
  // there is no `eslint` option to set any more.)
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default nextConfig;
