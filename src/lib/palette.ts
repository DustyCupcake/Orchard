/**
 * The ten colours a person or a shift series can be given. Stored by key, so a
 * shade can be adjusted without touching any row. One pastel each for both
 * themes: text on it is PALETTE_TEXT either way, and tests/palette.test.ts
 * holds every pair to 4.5:1. No red, amber or green: those mean a status
 * everywhere else.
 */
export const PALETTE = {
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

export type PaletteKey = keyof typeof PALETTE;
export const PALETTE_KEYS = Object.keys(PALETTE) as PaletteKey[];
export const PALETTE_TEXT = "#25221c";

export function isPaletteKey(value: string | null | undefined): value is PaletteKey {
  return !!value && Object.prototype.hasOwnProperty.call(PALETTE, value);
}
