import { avatarColorOf, avatarLetters, type PersonRef } from "@/lib/avatars";
import { PALETTE, PALETTE_TEXT } from "@/lib/palette";

// People as small circles (docs/plans/shift-cards-and-avatars-plan.md §3). The
// one round thing in the app: a circle is a person. No hooks, so these render
// in Server and Client Components alike.

/** 20 beside running text, 28 on cards, 36 in lists, 64 on a profile. */
export type AvatarSize = 20 | 28 | 36 | 64;

const LETTER_PX: Record<AvatarSize, number> = { 20: 9, 28: 11, 36: 13, 64: 24 };
const EMOJI_PX: Record<AvatarSize, number> = { 20: 12, 28: 16, 36: 21, 64: 38 };

/**
 * One member's circle. Beside their written name it is decoration (the
 * default); pass `labelled` where it stands alone, so it carries the name.
 */
export function Avatar({ person, size = 28, labelled = false }: { person: PersonRef; size?: AvatarSize; labelled?: boolean }) {
  return (
    <span
      {...(labelled ? { role: "img", "aria-label": person.name } : { "aria-hidden": true })}
      title={person.name}
      className="inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-medium leading-none"
      style={{
        width: size,
        height: size,
        background: PALETTE[avatarColorOf(person)].background,
        color: PALETTE_TEXT,
        fontSize: person.avatarEmoji ? EMOJI_PX[size] : LETTER_PX[size],
      }}
    >
      {person.avatarEmoji ?? avatarLetters(person.name)}
    </span>
  );
}

/** Names in a line, each with its circle. */
export function PeopleInline({ people }: { people: PersonRef[] }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1 align-middle">
      {people.map((p, i) => (
        <span key={p.id} className="inline-flex min-w-0 items-center gap-1">
          <Avatar person={p} size={20} />
          <span className="min-w-0 break-words">
            {p.name}
            {i < people.length - 1 && ","}
          </span>
        </span>
      ))}
    </span>
  );
}
