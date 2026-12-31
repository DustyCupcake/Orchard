import { describe, expect, it } from "vitest";
import {
  AVATAR_COLORS,
  AVATAR_COLOR_KEYS,
  AVATAR_EMOJI_SUGGESTIONS,
  AVATAR_TEXT,
  avatarColorOf,
  avatarFromFormData,
  avatarLetters,
  isSingleEmoji,
} from "@/lib/avatars";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function form(fields: Record<string, string>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
}

describe("avatarLetters", () => {
  it.each([
    ["Maya", "MA"],
    ["Milo", "MI"],
    ["Maya Rodriguez", "MR"],
    ["Anna van der Berg", "AB"],
    ["toby.w", "TW"],
    ["Jean-Luc", "JL"],
    ["  élodie ", "ÉL"],
    ["X", "X"],
    ["🌻 Sunny", "SU"],
    ["李小龙", "李小"],
    ["ßa", "SA"],
    ["🌻", "?"],
    ["", "?"],
  ])("%s → %s", (name, letters) => {
    expect(avatarLetters(name)).toBe(letters);
  });
});

describe("avatarColorOf", () => {
  it("uses the chosen colour, and otherwise one that stays the same for an id", () => {
    const id = "8f14e45f-ceea-467f-a0e6-1b1b1b1b1b1b";
    expect(avatarColorOf({ id, avatarColor: "teal" })).toBe("teal");
    const derived = avatarColorOf({ id, avatarColor: null });
    expect(AVATAR_COLOR_KEYS).toContain(derived);
    expect(avatarColorOf({ id, avatarColor: null })).toBe(derived);
    // A key that no longer exists falls back rather than drawing nothing.
    expect(avatarColorOf({ id, avatarColor: "mauve" })).toBe(derived);
    expect(avatarColorOf({ id, avatarColor: "toString" })).toBe(derived);
  });

  it("spreads members over the whole set", () => {
    const seen = new Set(Array.from({ length: 300 }, () => avatarColorOf({ id: crypto.randomUUID(), avatarColor: null })));
    expect(seen.size).toBe(AVATAR_COLOR_KEYS.length);
  });

  it("keeps the letters readable on every colour", () => {
    for (const key of AVATAR_COLOR_KEYS) {
      const ratio = (luminance(AVATAR_COLORS[key].background) + 0.05) / (luminance(AVATAR_TEXT) + 0.05);
      expect(ratio, key).toBeGreaterThan(4.5);
    }
  });
});

describe("isSingleEmoji", () => {
  it.each([...AVATAR_EMOJI_SUGGESTIONS, "👍🏽", "🧑‍🌾", "👩‍❤️‍👩", "🇧🇪", "🏳️‍🌈", "🏴󠁧󠁢󠁳󠁣󠁴󠁿", "3️⃣", "❤", "❤️"])("takes %s", (e) => {
    expect(isSingleEmoji(e)).toBe(true);
  });
  it.each(["", "a", "3", "ab", "🌻🌻", "🌻 ", "🌻a", "<b>", "👍" + "\u0301".repeat(5), "🏽"])("refuses %j", (e) => {
    expect(isSingleEmoji(e)).toBe(false);
  });
});

describe("avatarFromFormData", () => {
  it("leaves the circle alone when the form doesn't carry it", () => {
    expect(avatarFromFormData(form({ name: "Maya" }))).toBeNull();
  });
  it("reads letters and emoji, dropping an emoji typed before switching to letters", () => {
    expect(avatarFromFormData(form({ avatarKind: "emoji", avatarColor: "sky", avatarEmoji: " 🦊 " }))).toEqual({ avatarColor: "sky", avatarEmoji: "🦊" });
    expect(avatarFromFormData(form({ avatarKind: "letters", avatarColor: "sky", avatarEmoji: "🦊" }))).toEqual({ avatarColor: "sky", avatarEmoji: null });
  });
  it("refuses an unknown colour, text for an emoji, and an unknown kind", () => {
    expect(() => avatarFromFormData(form({ avatarKind: "letters", avatarColor: "red" }))).toThrow(/colours/);
    expect(() => avatarFromFormData(form({ avatarKind: "emoji", avatarColor: "sky", avatarEmoji: "hi" }))).toThrow(/one emoji/);
    expect(() => avatarFromFormData(form({ avatarKind: "photo", avatarColor: "sky", avatarEmoji: "🦊" }))).toThrow(/one emoji/);
  });
});
