import { AppError } from "./errors";

/**
 * How a member is shown as a small circle (docs/plans/shift-cards-and-avatars-plan.md
 * §3): an emoji they chose, or letters from their name, on a colour. Pure, so
 * the profile's preview and the server read the same rules.
 */

/** What anything that draws a member needs to know about them. */
export interface PersonRef {
  id: string;
  name: string;
  /** A key of AVATAR_COLORS; null = the one derived from the id. */
  avatarColor: string | null;
  /** One emoji; null = letters. */
  avatarEmoji: string | null;
}

/**
 * The choosable backgrounds. Stored by key, so a shade can be adjusted without
 * touching anyone's row. One pastel each for both themes: the text on it is
 * AVATAR_TEXT either way, and tests/avatars.test.ts holds every pair to 4.5:1.
 * No red, amber or green: those mean a status everywhere else.
 */
export const AVATAR_COLORS = {
  sky: { label: "Sky", background: "#a9d6ee" },
  blue: { label: "Blue", background: "#adc4f6" },
  indigo: { label: "Indigo", background: "#c4bff7" },
  violet: { label: "Violet", background: "#dcb9f2" },
  pink: { label: "Pink", background: "#f4b7d9" },
  peach: { label: "Peach", background: "#f3c4a8" },
  sand: { label: "Sand", background: "#dfd2ab" },
  teal: { label: "Teal", background: "#9edad4" },
  slate: { label: "Slate", background: "#c1c9d4" },
  cocoa: { label: "Cocoa", background: "#cdb4a0" },
} as const;

export type AvatarColor = keyof typeof AVATAR_COLORS;
export const AVATAR_COLOR_KEYS = Object.keys(AVATAR_COLORS) as AvatarColor[];
export const AVATAR_TEXT = "#25221c";

export function isAvatarColor(value: string | null | undefined): value is AvatarColor {
  return !!value && Object.prototype.hasOwnProperty.call(AVATAR_COLORS, value);
}

/** The member's colour: the one they chose, else one that follows from their id and so never changes. */
export function avatarColorOf(person: Pick<PersonRef, "id" | "avatarColor">): AvatarColor {
  if (isAvatarColor(person.avatarColor)) return person.avatarColor;
  let hash = 0;
  for (const ch of person.id) hash = (hash * 31 + ch.codePointAt(0)!) >>> 0;
  return AVATAR_COLOR_KEYS[hash % AVATAR_COLOR_KEYS.length];
}

/**
 * Two letters for a name: the first of its first and last word, or, for a
 * one-word name, its first two. Many members go by a single name, and one
 * letter each would make most circles look alike. Anything that is not a
 * letter or a digit is skipped; a name with none gives "?".
 */
export function avatarLetters(name: string): string {
  const words = name
    .normalize("NFC")
    .split(/[\s.\-_]+/u)
    .map((w) => [...w].filter((ch) => /[\p{L}\p{N}]/u.test(ch)))
    .filter((w) => w.length > 0);
  if (words.length === 0) return "?";
  const letters = words.length === 1 ? words[0].slice(0, 2) : [words[0][0], words[words.length - 1][0]];
  // Upper-casing can lengthen a letter ("ß" is "SS"), so take one of each.
  return letters.map((ch) => [...ch.toLocaleUpperCase("en")][0]).join("");
}

/** A starting set for the picker; any other emoji can be typed. */
export const AVATAR_EMOJI_SUGGESTIONS = [
  "🌻", "🌵", "🍄", "🌙", "☀️", "🔥", "🌊", "🍑",
  "🦊", "🐸", "🦉", "🐝", "🐙", "🦋", "🐌", "🐻",
  "🎈", "🎸", "🪩", "🎨", "🚲", "⛺", "🛠️", "✨",
] as const;

// One emoji, joined sequences included (🧑‍🌾, 👍🏽). Written out rather than
// `\p{RGI_Emoji}` alone, because that only knows the emoji of the runtime's own
// Unicode version, and a new phone has newer ones.
const PICTOGRAPH = "\\p{Extended_Pictographic}(?:\\p{Emoji_Modifier}|\\uFE0F)?";
const ONE_EMOJI = new RegExp(
  `^(?:${PICTOGRAPH}(?:\\u200D${PICTOGRAPH}){0,4}|\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{2,6}\\u{E007F})$`,
  "u",
);

/** Whether a string is exactly one emoji and nothing else. */
export function isSingleEmoji(value: string): boolean {
  return ONE_EMOJI.test(value);
}

/**
 * The circle a profile form asks for. `avatarKind` says which of the two was
 * chosen; a form without it (another one posting to the same action) changes
 * nothing.
 */
export function avatarFromFormData(formData: FormData): { avatarColor: AvatarColor; avatarEmoji: string | null } | null {
  if (!formData.has("avatarKind")) return null;
  const kind = String(formData.get("avatarKind"));
  const avatarColor = String(formData.get("avatarColor") ?? "");
  if (!isAvatarColor(avatarColor)) throw new AppError("Pick one of the colours shown.");
  if (kind === "letters") return { avatarColor, avatarEmoji: null };
  const avatarEmoji = String(formData.get("avatarEmoji") ?? "").trim();
  if (kind !== "emoji" || !isSingleEmoji(avatarEmoji)) throw new AppError("Pick one emoji, or choose Letters.");
  return { avatarColor, avatarEmoji };
}
