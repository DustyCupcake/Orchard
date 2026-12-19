import { BUTTON_SHAPES, DEFAULT_ACCENTS, FONTS, type VoiceContent } from "./document";

// The theme's fields resolved for a page (community-voice plan §3.4). Pure, so
// a server component, the public site and later the email shell read the same
// colours from the same fields.

/** Relative luminance (WCAG 2) of a #rrggbb colour. */
function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The text colour for a button in this colour: white or near-black, whichever
 * reads better. The community picks the colour; it never has to pick the text
 * on it, so no choice of accent makes a button unreadable.
 */
export function readableTextOn(hex: string): string {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#1a1a1a") ? "#ffffff" : "#1a1a1a";
}

export type ResolvedTheme = {
  primary: string;
  primaryText: string;
  secondary: string;
  fontStack: string;
  buttonRadius: string;
};

export function resolveTheme(voice: Pick<VoiceContent, "colours" | "font" | "buttonShape">): ResolvedTheme {
  const primary = voice.colours.primary ?? DEFAULT_ACCENTS.primary;
  return {
    primary,
    primaryText: readableTextOn(primary),
    secondary: voice.colours.secondary ?? DEFAULT_ACCENTS.secondary,
    fontStack: FONTS.find((f) => f.key === voice.font)?.stack ?? FONTS[0].stack,
    buttonRadius: BUTTON_SHAPES.find((b) => b.key === voice.buttonShape)?.radius ?? BUTTON_SHAPES[0].radius,
  };
}

/** The theme as CSS custom properties, for the element a public page is drawn in. */
export function themeStyle(theme: ResolvedTheme): Record<string, string> {
  return {
    "--site-accent": theme.primary,
    "--site-accent-fg": theme.primaryText,
    "--site-accent-2": theme.secondary,
    "--site-font": theme.fontStack,
    "--site-radius": theme.buttonRadius,
  };
}
