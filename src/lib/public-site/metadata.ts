import { renderContentText } from "../content";
import type { LiveSite } from "./live";

// The live site's title and description as plain text, for metadata and
// sharing previews (public-site plan §8). Published text has been checked,
// so a problem here means a bug; the page still gets the community's name.

function plain(source: string, live: LiveSite): string {
  try {
    return renderContentText("site.line", source, { community: live.communityName }, { terms: live.voice.words, bare: true }).trim();
  } catch {
    return "";
  }
}

export function siteTitle(live: LiveSite): string {
  return (!live.site.intro.hidden && plain(live.site.intro.title, live)) || live.communityName;
}

/** An extra page's title as plain text, for its tab and sharing previews. */
export function pageTitle(live: LiveSite, title: string): string {
  return plain(title, live) || live.communityName;
}

export function siteDescription(live: LiveSite): string | undefined {
  return (!live.site.intro.hidden && plain(live.site.intro.tagline, live)) || undefined;
}
