# Public site: the community presents itself, members keep it

**Status:** planned 2026-12-12. **Slice A (local file storage) built 2026-12-12** on `feat/public-site-storage` and merged
into main 2026-12-19, as migration `0151` (it was `0132` until it was rebased onto main after the voice plan's F1 and
F2); see "Slice A as built" at the end. **Slice B (content and editor) built 2026-12-19** on `feat/public-site-b`,
migration `0152`; see "Slice B as built". The voice plan's F3 followed (the theme, contact address and sender the site
wears). **Slice C (public rendering) built 2026-12-19** on main, migration `0154`; see "Slice C as built". **Slice D (extra pages and their prefix) built 2026-12-20** on main, migration `0156`; see "Slice D as built". Only E's unscheduled follow-ups remain. Restores Module 1 of the original platform spec
([`archive/peach-please-platform-spec_v0.5.md`](archive/peach-please-platform-spec_v0.5.md) §Modules, "Public site:
who we are, contact, 'get involved' → application"). It was lost when the spec became generic, and nothing has replaced
it. Supersedes nothing in the current spec. Moving Peach Please to its new domain is not part of this plan: see
[`peachplease-domain-move-checklist.md`](peachplease-domain-move-checklist.md).

**Not numbered phases.** Each slice in §10 is a standalone feature.

**Aligned with [`community-voice-plan.md`](community-voice-plan.md) on 2026-12-19.** That plan covers everything the
community writes (its emails, members' messages, and this site), and the product owner asked for one authoring
interface across them rather than two. What changes here, each marked *(aligned)* where it appears; the body below is
otherwise left as written:

- **S7, the text format**, is the voice plan's §3.1 module, built before slice B (its step F1). The site's fields use
  its `site_section` and `site_page` profiles, which are this plan's §4.3 subset plus buttons in the editors' own text (decided 2026-12-19).
- **The editor** in every text field is the voice plan's §3.9 component (cheat-sheet, problems, live preview). The
  section forms, their order and hiding stay as §4.1 and §9 say.
- **Draft, publish, versions** (§4.4, §6) are the voice plan's content documents (§3.10): the site is the document
  `site`, and the community's emails use the same mechanism. `public_site` keeps only what isn't content.
- **The look** comes from the voice plan's theme fields (§3.4), and the logo moves into the file store in the voice
  plan's F3, before slice C, not in slice E.
- **The contact email** in §4.1 item 6 is the voice plan's public contact address (§3.6), set once for the site and
  the emails.
- **The editor's home** is a section of Settings → Voice (voice §3.11, decided 2026-12-19), not a tab of its own.
- **Order:** A (built), then voice F1 and F2, then B, voice F3, C, D. The combined sequence is the voice plan's §7.

**What the product owner asked for (2026-12-12), in their words where it matters:**

> "The idea is that the community can present itself a bit before inviting people to apply."

> "The base page is the public facing site and there's a login button to get to Orchard … managing the public-facing
> site can happen within Orchard with permissions based on tasks."

On storage:

> "I think having a local storage is better for this. There will probably be some other features that want some small
> local storage as well but Nextcloud will be better for task-related things and collaborative stuff."

## Decisions

All agreed with the product owner on 2026-12-12, across two rounds.

- **S1: one domain, served by paths.** The public site is at `/`, and the app keeps its existing paths (`/login`,
  `/dashboard`, `/apply`, …). There is no `app.` subdomain. §3.
- **S2: anyone drafts, the task holder publishes.** Any member may edit the draft. Publishing, unpublishing and
  restoring an earlier version need the `public_site` permission, which a task carries, as other permissions do. §6.
- **S3: a fixed template, not a page builder.** Editors fill in sections in a set order and can hide them. They cannot
  add or rearrange arbitrary blocks. §4.
- **S4: files live in Orchard's own storage, not in Nextcloud.** A small, general file store on the existing `uploads`
  volume, built so that other features can use it later. Nextcloud stays the home for task material
  ([`nextcloud-task-uploads-plan.md`](nextcloud-task-uploads-plan.md)). §5.
- **S5: extra pages live under a prefix the community sets, `info` by default.** The first discussion had extra pages
  at top-level slugs. That cannot be built: `src/app/(app)/[cycleScope]/` is already a dynamic segment at the top
  level, and Next does not allow a second one there. The product owner asked for the prefix to be a setting, checked
  against what the app already uses. §3.2.
- **S6: once the site is live, nobody is redirected away from `/`.** A signed-in member sees the home page like anyone
  else, with a **Dashboard** button top-right where a visitor sees **Log in**. Members get to the app through that
  button or by going to `/dashboard` directly. The header placement is open to a better idea during design. §3.1.
- **S7: a small markup subset with an in-house renderer.** §4.3. *(aligned: the voice plan's §3.1 module)*
- **S8: images only, at first.** §5.2.
- **S9: a consent checkbox on upload.** The uploader confirms that anyone recognisable in the photo is fine with it
  being public. Tagging members in a photo so they can consent themselves is a possible later feature (§10, slice E),
  not part of this plan. §5.2.

Out of scope, by decision:

- **Translation.** The site is in one language. Not planned.
- **The domain move**, including the mail sender address. It has its own checklist and does not depend on this plan.

The remaining details are marked **(proposed)** where they appear.

---

## 1. What exists today

- `/` ([`src/app/page.tsx`](../../src/app/page.tsx)) shows the community's name and logo, the fixed tagline
  "Task-based, distributed-effort coordination.", a Log in button and a collapsed database health check. A signed-in
  member is redirected to `/dashboard`.
- The web app manifest ([`src/app/manifest.ts`](../../src/app/manifest.ts)) has `start_url: "/"`, so an installed
  app opens on that page and is redirected.
- `/apply` and `/apply/<slug>` serve the public admission lanes (`admission_lane` with `kind = public`, opened per
  event through `cycle_admission_lane`). `/inquiry` is a public "Get in touch" form.
- `(app)/[cycleScope]` takes `active` or a cycle's UUID as its first segment (`src/lib/cycles/view-scope.ts`).
- Permissions are rows keyed by `PERMISSION_MODULE_KEYS` in [`src/lib/permissions.ts`](../../src/lib/permissions.ts).
  A task can carry a permission, and any permission except the Backstop can be opened to everyone.
- Modules are a flat on/off list (`MODULE_DEFINITIONS` in [`src/lib/modules.ts`](../../src/lib/modules.ts)). The
  spec's off/testing/on `ModuleState` was never built, so a "testing means members-only preview" design is not
  available. This plan gives the site its own live/not-live switch instead (§6).
- [`src/proxy.ts`](../../src/proxy.ts) runs on every page request (not `/api/`, `/_next/` or files with an extension).
  It only copies the request path onto a header today.
- `docker-compose.yml` mounts an `uploads` volume at `/app/uploads` that nothing uses yet.
- There is no backup script. The spec's "Backups: full state" section already says that native file storage must be
  included in a backup once it exists. §5.6.

## 2. Shape in one paragraph

A community that turns on the **Public site** module gets an editor under Settings. Any member can fill in a fixed
set of sections (introduction, about, photos, FAQ, get involved, contact) and a few extra pages, upload images, and
preview the result. A member holding the `public_site` permission publishes the draft. Each publish is stored as a
version that can be restored. Once the site is live, `/` shows the published version to everyone, with **Log in** or
**Dashboard** top-right. With the module off, or nothing live yet, `/` behaves exactly as it does today.

## 3. Routing

### 3.1 Routes (S6)

| Path | Module off, or not live | Live |
|---|---|---|
| `/` | Today's landing. A signed-in member is redirected to `/dashboard` | The published home page for everyone. **Log in** or **Dashboard** top-right |
| `/<prefix>/<slug>` | 404 | A published extra page (§3.2) |
| `/apply`, `/inquiry`, `/login`, `/dashboard`, … | unchanged | unchanged, and linked from the site |
| Settings → Public site | the module toggle only | the editor (§9) |
| `/public-site/preview` | members only, rendering the draft | the same |

- The header button is the only route from the site into the app. It reads **Log in** (to `/login`) for a visitor
  and **Dashboard** (to `/dashboard`) for a signed-in member, so it never asks a member to sign in again.
- **Signing in lands on the dashboard**, as it does today. A member who signs in from the site's button doesn't land
  back on the website.
- **The installed app opens on the dashboard.** The manifest's `start_url` changes from `/` to `/dashboard`
  (**proposed**: always, not only when the site is live, since an installed app is only ever used by members). A
  member who installed the app never sees the website when opening it.
- The public pages use their own small layout (header with logo and the button, footer). They never use `AppShell`.

### 3.2 The extra-pages prefix (S5)

The community sets the prefix under Settings → Public site. Next routes are fixed at build time, so a prefix can't be
a folder name. Instead:

- **One internal route.** The page lives at `src/app/public-page/[slug]/page.tsx`. Nobody links to that address.
- **The proxy rewrites.** `src/proxy.ts` reads the first segment of the path. If it equals the community's prefix, it
  rewrites `/<prefix>/<slug>` to `/public-page/<slug>`. The visitor's address bar keeps the community's prefix. A
  direct request to `/public-page/...` that didn't come through the rewrite gets a 404, so each page has one address.
- **The database is only read when it has to be.** The proxy first checks the first segment against the list of
  segments the app itself uses (below). A segment in that list is the app's, so no lookup is needed, which covers
  nearly all traffic. Only an unknown first segment makes the proxy look up the prefix. It caches the answer in memory
  for 30 seconds **(proposed)**, so a changed prefix takes up to half a minute to apply. The editor says so. The
  implementer confirms in `node_modules/next/dist/docs/` that `proxy.ts` runs on the Node runtime in Next 16 and can
  reach the database. If it can't, the fallback is a fixed `/info` prefix, and this decision comes back to the product
  owner.
- **Changing the prefix keeps old links working.** The previous prefixes are stored, and the proxy permanently
  redirects `/<old prefix>/<slug>` to `/<new prefix>/<slug>`. Holders can clear the list.

**What counts as a conflict.** A prefix is accepted only if all of these hold:

- 2 to 24 characters, lowercase letters, digits and hyphens, starting with a letter. That length already rules out a
  cycle UUID, and the character rule rules out anything with a dot (`robots.txt`, `sw.js`, `manifest.webmanifest`).
- Not one of the app's own top-level segments. That list (`RESERVED_TOP_LEVEL_SEGMENTS`, in code) holds every
  top-level folder under `src/app/` and `src/app/(app)/`, plus `api`, `public-page`, `active` (the cycle scope's
  keyword), and `_next`.
- Not one of the community's previous prefixes that is still redirecting, unless the holder is switching back to it,
  in which case it leaves the redirect list.

**Keeping the reserved list honest.** A unit test reads the folders under `src/app/` and `src/app/(app)/` and fails
if any of them is missing from `RESERVED_TOP_LEVEL_SEGMENTS`. A route added later can't be forgotten.

**A new app route that matches a prefix already in use.** That test can't see the database. If a later release adds
a top-level route equal to a community's saved prefix, the proxy treats the segment as the app's (the reserved check
comes first), so the app route works and the extra pages stop resolving. Settings → Public site then shows the prefix
as conflicting, and holders get a needs-action item asking them to choose another one. Old links to those pages break
until they do. This is rare enough that a warning is the right answer.

## 4. Content: the fixed template (S3)

### 4.1 Home page sections, in this order

Each section can be hidden. A hidden section keeps its content.

1. **Introduction (hero).** Title (defaults to the community name), a one-line tagline, an optional cover image.
2. **About.** Text and an optional image.
3. **Photos.** Up to 12 images, each with alt text (required) and an optional caption.
4. **FAQ.** Question-and-answer pairs, in the editors' order.
5. **Get involved.** The editors' text, plus a part the system fills in (§7.1): the open public lanes with links to
   apply, or "Applications are closed" with a link to `/inquiry`.
6. **Contact.** Text, a link to `/inquiry`, an optional public email address *(aligned: the voice plan's public contact address)*, and up to six links to other sites
   (label and URL).
7. **Footer.** Fixed: community name and the extra pages. No editable content.

### 4.2 Extra pages

- At most 10 per community **(proposed)**. Each has a title, a slug (lowercase letters, digits and hyphens), text, and
  optional images. They are listed in the footer, and editors may also link to them from the home page text.
- Renaming a page's slug breaks old links to that page. The editor says so. No per-page redirect history is kept
  **(proposed)**. The prefix redirect in §3.2 is a separate mechanism.

### 4.3 Text format (S7)

*(aligned: parsed and rendered by the voice plan's §3.1 module, `site_section` and `site_page` profiles.)*

- Paragraphs, bold, italic, links, bulleted and numbered lists, and second-level headings in extra pages only. No raw
  HTML, no inline images (images come from the image fields), no tables. Links may only be `https:`, `http:`,
  `mailto:` or a path on the site. This follows the existing `src/lib/docs/types.ts` choice of typed content over a
  markdown dependency, and it keeps an XSS surface out of a page that anyone on the internet can load.
- The editor shows a short cheat-sheet next to every text field, and the preview renders through the same component
  as the live site.

### 4.4 Storage shape

*(aligned: the draft, its revision and the versions become the voice plan's `content_document` `site` and its
`content_version` rows, §3.10 there. `public_site` keeps `community_id`, `is_live`, `pages_prefix`,
`previous_pages_prefixes` and `updated_at`. The field-level merge below is the shared mechanism's.)*

The content is one document per community, validated on every save:

- `public_site` — one row per community: `community_id` (primary key), `draft` (jsonb), `draft_revision` (integer,
  incremented on every save), `draft_updated_by`, `draft_updated_at`, `live_version_id` (nullable, references
  `public_site_version`), `is_live` (boolean), `pages_prefix` (text, default `info`), `previous_pages_prefixes` (text
  array), `updated_at`.
- `public_site_version` — immutable snapshots: `id`, `community_id`, `content` (jsonb), `published_by`,
  `published_at`, `note` (optional, "what changed").
- **Concurrent edits.** A save sends the `draft_revision` it started from and the section it changed. The server
  merges that section into the current draft, and refuses only if that same section changed in the meantime ("Someone
  else changed About while you were editing — here's their version"). Two people editing different sections do not
  clash.
- Restoring an old version copies its content into the draft. The restorer then publishes it like any other draft, so
  every live state is a version with a publisher's name on it.
- The prefix is a setting, not content: it is not versioned, and only holders change it.

## 5. Local file storage (S4)

A general service that the public site is the first user of. It is deliberately small: images and small documents a
community owns, not a file manager.

### 5.1 Model

`stored_file`: `id` (uuid), `community_id`, `purpose` (enum, starting with `public_site`; later uses add values),
`visibility` (`public` or `members`), `content_type`, `byte_size`, `sha256`, `width` and `height` (images),
`original_name` (display only), `consent_confirmed_by` and `consent_confirmed_at` (nullable; set for `public_site`
uploads, §5.2), `created_by`, `created_at`.

- Files are written to `/app/uploads/<community_id>/<file id>`, never under a name a user chose.
- A file is never changed in place. Replacing an image uploads a new file.

### 5.2 Upload

- `POST /api/files` (under `/api/` because of the proxy body limit noted in the Nextcloud plan, §1). Requires
  `requireWriteMember()`, so View-as cannot upload. The caller states the purpose, and the purpose's own rule decides
  who may upload (for `public_site`: any member while the module is on).
- Streamed to a temp file, never buffered whole in memory (the app runs with a 384 MB heap).
- **Images only (S8):** JPEG, PNG, WebP and AVIF, at most 15 MB **(proposed)**, checked by content and not just by
  extension. No SVG, because it can carry scripts.
- **Every image is re-encoded.** That strips metadata, including GPS location, which phone photos carry. It also
  bounds the size: the longest side is at most 2400 px, plus 480, 960 and 1600 px variants for responsive `srcset`.
  `sharp` already ships with Next's standalone output. Only one re-encode runs at a time, to stay inside the
  container's memory.
- **Consent (S9).** Uploading to the public site shows a required checkbox: "Everyone recognisable in this photo is
  OK with it being on our public website." The upload is refused without it, and who confirmed it and when are stored
  on the file. A member can ask for a photo to be taken down, and a holder can remove it from the draft and every
  version in one step (§5.4, §6).

### 5.3 Serving

- `GET /api/files/<id>/<variant>`. A `public` file referenced by the live version is served to anyone with
  `Cache-Control: public, max-age=31536000, immutable` (files never change, so this is safe). A `members` file
  requires a session.
- A `public_site` file that is in the draft but not yet published is served only to members. Unpublished photos are
  not reachable by guessing an id.

### 5.4 Clean-up

A daily scheduler job deletes `public_site` files that no draft and no version has referenced for 30 days. Files in
old versions are kept, so restoring a version always works. Removing a photo for consent reasons is the exception: a
holder can purge it at once, from every version, and the restore of a version that used it shows a gap there.

### 5.5 What this is not

- Not a home for task attachments. Those go to Nextcloud.
- Not a replacement for `community.logoUrl` yet. Moving the logo into storage is a follow-up (§10, slice E).
  *(aligned: moved to the voice plan's F3, before slice C, because an email needs the logo at a permanent public
  address too.)*

### 5.6 Backups

There is no backup script today. Once Orchard stores files, a backup that only dumps Postgres is incomplete, which is
exactly what the spec's "Backups: full state" section warns about. This plan does not build the backup. It adds a line
to `docs/roadmap.md` saying that a backup must include the `uploads` volume, and the deployment notes in `README.md`
say the same.

## 6. Editing, publishing and permissions (S2)

*(aligned: the rules below are unchanged; the draft, publish, restore, history and "changes waiting" item are
provided by the voice plan's content documents, §3.10, which the community's emails use too.)*

- **New module:** `public_site` in `MODULE_DEFINITIONS`, labelled "Public site". Off by default.
- **New permission:** `public_site`, labelled "Public site" with the hint "Publishes the public website, takes it
  offline, restores earlier versions, and sets the address of its extra pages." It can be carried by a task and opened
  to everyone, like the others.
- **Anyone (any member, while the module is on):** edit the draft, upload images, open the preview.
- **Holders of `public_site`:** publish the draft (with an optional note), switch the site live or offline, restore a
  version into the draft, purge a file, set the extra-pages prefix and clear old prefixes.
- **Nobody holds it and it isn't open:** the editor still works, and says plainly that nobody can publish, naming the
  task that carries the permission if there is one.
- **The settings history** records every publish, live/offline switch, restore, purge and prefix change.
- **The first publish does not switch the site live.** Going live is its own confirmed step ("This page will be
  visible to anyone on the internet"). After that, each publish updates the live site directly.
- **Unpublished changes.** When the draft differs from the live version, holders see a needs-action item ("The public
  site has changes waiting to be published"), so a member's edit does not sit unnoticed.

## 7. What the public site reads from the rest of Orchard

### 7.1 Get involved

- It lists every `public` admission lane that is open for a current event (`cycle_admission_lane`), with the lane's
  name and a link to `/apply/<slug>`, or `/apply` for the first public lane, as today.
- With no open lane: "Applications are closed right now", followed by a link to `/inquiry`. The editors may add their
  own closed-season text **(proposed)**.
- With the Recruitment module off: no lane list, just the editors' text and the inquiry link.

### 7.2 Nothing about members

The public site shows no member names, photos, counts or activity that the editors did not type in themselves.
Nothing is pulled from profiles, tasks, the board or the dashboard.

### 7.3 Later, not now

Listing public events from the Programme module, and the v0.5 idea of outside people proposing events through a
public link, are possible future sections. They are left out until someone asks.

## 8. Rendering, caching and search engines

- The public pages read only `public_site.live_version_id` → `public_site_version.content` plus the open lanes, and
  are cached per community. Publishing, going live or offline, and opening or closing a lane invalidate that cache.
  The implementer reads Next 16's own caching docs in `node_modules/next/dist/docs/` first (see `AGENTS.md`): the
  caching APIs have changed, and this plan does not name one.
- `generateMetadata` sets the title, description (the tagline) and an Open Graph image (the cover image) when there
  is one.
- `robots.txt` allows `/` and `/<prefix>/` when live, and disallows everything else. `sitemap.xml` lists `/`, the
  extra pages and the open `/apply` links. Both say "disallow all" when the site isn't live.
- The database health check stays on the old landing only. It does not belong on a public page.

## 9. Editor screens

*(aligned: under Settings → Voice; every text field uses the voice plan's editor, §3.9, and the preview its
preview component, §3.7.)*

- **Settings → Public site** (any member while the module is on): one form per section with Save, the extra pages
  list, a "Preview" link, and for holders, Publish, Go live / Take offline, Versions, and the extra-pages prefix with
  its live conflict check.
- **Versions:** date, publisher and note for each, with "Restore into draft".
- **Preview** (`/public-site/preview`): the draft, rendered through the live components, with a banner saying it is
  a preview and who changed it last.
- Visual design follows the design system the app already uses. The public pages get the same tokens with more room:
  this is the one place in Orchard that is read as a website rather than used as a tool.

## 10. Slices

- **A. Local file storage.** `stored_file`, upload and serving routes, re-encoding, the consent fields, the clean-up
  job, tests against real Postgres and a temp directory. Usable by nothing yet except tests.
- **B. Content and editor.** *(aligned: after the voice plan's F1 and F2, which bring the format, the editor,
  the preview and the draft-and-publish mechanism; B is then the site's own use of them.)* Module and permission keys, `public_site` and `public_site_version`, the content
  validator, the markup renderer, the editor, preview, versions, settings history and the needs-action item. Nothing
  becomes public in this slice.
- **C. Public rendering.** `/` when live, the header button, `start_url` → `/dashboard`, the get-involved lane list,
  caching and invalidation, metadata, robots and sitemap.
- **D. Extra pages and their prefix.** The internal route, the proxy rewrite and old-prefix redirects,
  `RESERVED_TOP_LEVEL_SEGMENTS` and its test, the prefix setting with its conflict check, and the needs-action item for
  a prefix that became reserved.
- **E. Follow-ups, not scheduled.** Tagging members in a photo so they consent themselves. The community logo moved
  into storage. Public events. A backup script that includes `uploads`.

A, B, C and D each land as their own commit and merge. B depends on A for images, C depends on B, and D depends on C.

## 11. Open questions

None at the moment. Items marked **(proposed)** are details the implementer may settle, and should raise with the
product owner only if one turns out to matter.

## Slice A as built

Built as §5 describes, with these differences and details:

- **The upload body is the raw file, not a form.** `POST /api/files?purpose=public_site&consent=yes&name=<name>`. A
  multipart form has to be parsed whole, so the metadata a form would carry is in the query string.
- **`visibility` is a column, and every file starts as `members`.** §5.3's "public if the live version references it"
  becomes: slice C sets the published files to `public` with `setStoredFileVisibility`. Taking the site offline
  doesn't need to flip them back, since a public URL has already been cached for a year.
- **Output formats:** JPEG (quality 82, mozjpeg) for opaque images, WebP (quality 85) for images with transparency.
  Inputs up to 50 megapixels. AVIF is accepted only as AV1 HEIF; an iPhone's HEVC HEIC is refused, because the bundled
  decoder doesn't read it.
- **The clean-up clock** is a column, `unreferenced_since`, set at upload. The daily job clears it for files a purpose
  reports in use and starts it for files that fell out of use. Slice B replaces the public site's
  `referencedFileIds` (an empty set for now) with the ids its drafts and versions name.
- **The purge for consent (§5.4) isn't built.** `deleteStoredFile` exists, and slice B adds the holder-only action that
  also strips the file from drafts and versions.
- **Upload is refused everywhere until slice B,** because the rule checks the `public_site` module and that key isn't
  in `MODULE_DEFINITIONS` yet.
- **Existing deployments:** a volume created before this image is root-owned. The entrypoint prints the fix
  (`docker compose run --rm --user root --entrypoint chown app -R 1001:1001 /app/uploads`), and checking it on a real
  Docker build showed it works.

## Slice B as built

Built as §4, §6 and §9 describe, on the voice plan's content documents, with these differences and details:

- **No `public_site_version` table.** The site is the content document `site`, so its versions are F2's
  `content_version` rows and its draft is `content_document.draft`. The `public_site` settings row (live switch,
  extra-pages prefix) waits for slices C and D, which first need it.
- **The editor's home is Settings → Voice,** not a "Public site" tab. Each section and page is its own screen
  (`/public-site/sections/<key>`, `/public-site/pages/<id>`), because a form with a preview gets its own route
  (`docs/ui-guidelines.md`). Publish and Versions are screens too. The Voice tab is the one settings tab outside the
  admins-only fieldset.
- **The permission's hint names only what exists:** publishing, restoring and removing a photo for consent. Going live
  and the prefix join it in C and D.
- **Concurrency:** sections merge field by field through F2's `fieldRevisions`. Extra pages, which share one field,
  are checked page by page against the page as it was opened.
- **The purge for consent** is `purgeSiteImage`, built on a general `redactDocument` that rewrites the draft and every
  version in one transaction and records `redacted` in the settings history. Restoring a version can't bring a
  removed photo back.
- **Preview** is at `/public-site/preview` (and `/public-site/preview/<slug>`), outside the app's own layout, drawn
  by `src/components/public-site/SiteView.tsx`, the components slice C serves at `/`. `?version=<id>` previews a
  published version. The Get involved lane list and the header's Log in button are stand-ins until C.
- **Images:** the renderer builds `srcset` from each file's real variants (`siteImageSources`), since a small upload
  has no 1600 px copy. Files stay `members` until slice C makes the published ones public.

## Slice C as built

Built as §3.1, §7 and §8 describe, with these details:

- **The `public_site` row** holds only `is_live` and who last switched it and when; slice D adds the prefix columns
  it needs. No row means not live. Switching is `setSiteLive` (`src/lib/public-site/live.ts`), recorded in the
  settings history as the new `public_site` entity.
- **What `/` reads** is `getLiveSite`: null unless the module is on, the site is live and a version is published; then
  the published content, the published look and voice (F3), the image sources and the open ways to apply. With null,
  `/` is the old front door, health check included.
- **The theme** comes from the voice: `SiteFrame` sets `--site-*` and the app's accent tokens, and the font. The
  header shows the logo, the footer the voice's public contact address. The preview wears it too.
- **Get involved** uses `listWaysToApply`: the public lanes `/apply` would take now (`listPublicLanes` with no event,
  then `entryRefusal`), the first at `/apply` and the others at `/apply/<slug>`. The editors' `closedText` shows when
  none is open. "Get in touch" always links to `/inquiry`.
- **Caching (§8):** none in front of the pages. They are rendered per request because the header button depends on
  the visitor, and lanes open and close from many places that would all have to invalidate a cache. Revisit if a busy
  site needs it. Images already carry a year-long immutable cache.
- **Photos** become public when a version naming them is published, and on going live for older versions.
- **Metadata** uses a new `bare` option on `renderContentText`: words only, for titles and descriptions.
- **Extra pages** are not linked from the live site until slice D gives them their prefix and route.

## Slice D as built (2026-12-20)

As §3.2 describes, with migration `0156`:

- **The prefix** is two columns on `public_site`: `pages_prefix` (default `info`, so pages have an address before
  anyone chooses one) and `previous_prefixes`, newest first, at most ten. `src/lib/public-site/prefix-rules.ts` holds
  the rules with no database (the pattern, `RESERVED_TOP_LEVEL_SEGMENTS`, `routeForPath`); `prefix.ts` reads and
  changes it (`setSitePrefix`, `clearOldPrefixes`, for whoever may publish the site, recorded in the settings history
  as `prefix_changed` and `old_prefixes_cleared`); `prefix-lookup.ts` is the proxy's cached read.
- **The proxy** (`src/proxy.ts`, which runs on Node in Next 16 and so reads the database) asks only for a first
  segment that is not the app's and matches the pattern, so a cycle UUID never costs a lookup. `/<prefix>/<slug>`
  (one well-formed slug, nothing deeper) is rewritten to `/public-page/<slug>` with an `x-orchard-public-page` header
  naming the slug; the proxy removes that header from every incoming request, and the page 404s without it, so
  `/public-page/...` has no address of its own. An old prefix is redirected with a 308. A database error is logged
  and the request passes through to the app.
- **The 30-second cache** is per bundle: the proxy is built apart from the server actions, so a change made in
  Settings reaches it when its copy expires, not at once. The notice after a change says to allow half a minute.
- **The page** (`src/app/public-page/[slug]/page.tsx`) draws `LiveSitePage`: the live site's header, the page and the
  footer, with the page's title and the community's name in the tab, and a canonical address. The live site links the
  pages in its footer (`livePageHref`), and `robots.txt` and `sitemap.xml` include them.
- **The reserved list's test** reads the folders under `src/app` and `src/app/(app)`, leaving out groups, dynamic
  segments and names with a dot (`favicon.ico`, which a prefix can't be), and fails both on a folder missing from the
  list and on a list entry that is no longer a folder, other than `active` and `_next`.
- **Settings → Voice → Public site** shows the address (`/<prefix>/…`) with Change for whoever may publish, and the
  extra pages list their whole addresses. `/public-site/prefix` changes the prefix and lists the old ones still
  redirecting, with "Stop sending them on".
- **A prefix that became reserved:** `getSitePrefix` reports it as conflicting; the live site leaves its pages
  unlinked; whoever may publish the site gets a dashboard item, in the section now titled "The community's site and
  wording", until they choose another. Moving off it doesn't keep it as a redirect.

