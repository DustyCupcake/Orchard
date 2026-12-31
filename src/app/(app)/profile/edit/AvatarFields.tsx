"use client";

import { useState } from "react";
import { Avatar } from "@/components/ui/Avatar";
import SegmentedControl from "@/components/ui/SegmentedControl";
import { INPUT } from "@/components/ui/kit";
import {
  AVATAR_COLORS,
  AVATAR_COLOR_KEYS,
  AVATAR_EMOJI_SUGGESTIONS,
  avatarColorOf,
  isSingleEmoji,
  type AvatarColor,
  type PersonRef,
} from "@/lib/avatars";

/**
 * The profile form's circle: letters or an emoji, and a colour, with the result
 * shown as it changes. Submits `avatarKind`, `avatarColor` and `avatarEmoji`,
 * which avatarFromFormData (src/lib/avatars.ts) reads and checks again.
 */
export default function AvatarFields({ person }: { person: PersonRef }) {
  const [kind, setKind] = useState<"letters" | "emoji">(person.avatarEmoji ? "emoji" : "letters");
  const [emoji, setEmoji] = useState(person.avatarEmoji ?? "");
  const [color, setColor] = useState<AvatarColor>(avatarColorOf(person));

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
        <div className="flex flex-wrap gap-2">
          {AVATAR_COLOR_KEYS.map((key) => (
            <label key={key} title={AVATAR_COLORS[key].label} className="relative size-10 cursor-pointer">
              <input
                type="radio"
                name="avatarColor"
                value={key}
                checked={color === key}
                onChange={() => setColor(key)}
                aria-label={AVATAR_COLORS[key].label}
                className="peer absolute inset-0 cursor-pointer appearance-none rounded-full"
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-1 rounded-full peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-[var(--text)]"
                style={{ background: AVATAR_COLORS[key].background }}
              />
            </label>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
