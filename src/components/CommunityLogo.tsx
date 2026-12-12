/**
 * A community's logo, with one image per theme.
 *
 * Both URLs are optional. When only one is set it is used in both themes,
 * which is what an existing community (whose single logo predates the
 * dark-mode field) keeps getting. When both are set, both images are
 * rendered and globals.css's `.orchard-logo-*` rules show exactly one —
 * CSS rather than a client component, because the theme can follow the
 * device (prefers-color-scheme) or an explicit <html data-theme> override,
 * and CSS already knows which is in effect without a hydration round-trip.
 */
export default function CommunityLogo({
  name,
  logoUrl,
  logoUrlDark,
  className,
  alt,
}: {
  name: string;
  logoUrl: string | null;
  logoUrlDark: string | null;
  className: string;
  alt?: string;
}) {
  const light = logoUrl ?? logoUrlDark;
  const dark = logoUrlDark ?? logoUrl;
  if (!light || !dark) return null;

  // A single image: render it once rather than twice with a hide rule.
  if (light === dark) {
    // eslint-disable-next-line @next/next/no-img-element -- a community-supplied external URL, not an optimizable local/remote-pattern asset
    return <img src={light} alt={alt ?? name} className={className} />;
  }

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element -- a community-supplied external URL, not an optimizable local/remote-pattern asset */}
      <img src={light} alt={alt ?? name} className={`${className} orchard-logo-light`} />
      {/* eslint-disable-next-line @next/next/no-img-element -- a community-supplied external URL, not an optimizable local/remote-pattern asset */}
      <img src={dark} alt={alt ?? name} className={`${className} orchard-logo-dark`} />
    </>
  );
}
