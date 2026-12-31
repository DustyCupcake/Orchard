"use client";

import { useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import ColorSwatches from "@/components/ui/ColorSwatches";
import SegmentedControl from "@/components/ui/SegmentedControl";
import { INPUT } from "@/components/ui/kit";
import {
  AVATAR_EMOJI_SUGGESTIONS,
  avatarColorOf,
  isSingleEmoji,
  type PersonRef,
} from "@/lib/avatars";
import type { PaletteKey } from "@/lib/palette";

/**
 * The profile form's circle: letters or an emoji, and a colour, with the result
 * shown as it changes. Submits `avatarKind`, `avatarColor` and `avatarEmoji`,
 * which avatarFromFormData (src/lib/avatars.ts) reads and checks again.
 */
export default function AvatarFields({ person }: { person: PersonRef }) {
  const [kind, setKind] = useState<"letters" | "emoji">(person.avatarEmoji ? "emoji" : "letters");
  const [emoji, setEmoji] = useState(person.avatarEmoji ?? "");
  const [color, setColor] = useState<PaletteKey>(avatarColorOf(person));

  const typed = emoji.trim();
  const valid = isSingleEmoji(typed);
  const preview = { ...person, avatarColor: color, avatarEmoji: kind === "emoji" && valid ? typed : null };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <Avatar person={preview} size={64} />
        <SegmentedControl
          value={kind}
          onChange={setKind}
          options={[
            { value: "letters", label: "Letters" },
            { value: "emoji", label: "Emoji" },
          ]}
        />
        <input type="hidden" name="avatarKind" value={kind} />
      </div>

      {kind === "emoji" && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Suggested emoji">
            {AVATAR_EMOJI_SUGGESTIONS.map((e) => (
              <button
                key={e}
                type="button"
                aria-pressed={typed === e}
                onClick={() => setEmoji(e)}
                className={`flex size-10 items-center justify-center rounded-[var(--radius-md)] border text-[length:20px] leading-none ${
                  typed === e
                    ? "border-[var(--accent-1)] bg-[var(--accent-1-soft)]"
                    : "border-transparent hover:bg-[var(--surface-sunken)]"
                }`}
              >
                {e}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1.5">
            <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">Or type any other</span>
            <input
              type="text"
              name="avatarEmoji"
              value={emoji}
              onChange={(e) => setEmoji(e.target.value)}
              // The browser holds the submit back, so a mistake here doesn't
              // cost the rest of the form's changes.
              ref={(el) => el?.setCustomValidity(valid ? "" : "Pick one emoji, or choose Letters.")}
              autoComplete="off"
              className={`${INPUT} max-w-28`}
            />
          </label>
        </div>
      )}

      <fieldset>
        <legend className="mb-1.5 text-[length:var(--text-body)] font-medium text-[var(--text)]">Colour</legend>
        <ColorSwatches name="avatarColor" value={color} onChange={setColor} />
      </fieldset>
    </div>
  );
}
