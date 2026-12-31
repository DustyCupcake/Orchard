import { describe, expect, it } from "vitest";
import { PALETTE, PALETTE_KEYS, PALETTE_TEXT } from "@/lib/palette";

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe("palette", () => {
  it.each(PALETTE_KEYS)("text is readable on %s", (key) => {
    expect((luminance(PALETTE[key].background) + 0.05) / (luminance(PALETTE_TEXT) + 0.05)).toBeGreaterThan(4.5);
  });
});
