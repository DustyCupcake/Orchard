import CommunityLogo from "@/components/CommunityLogo";
import { logoSrc, type VoiceContent } from "@/lib/voice/document";
import { resolveTheme } from "@/lib/voice/theme";

// A small piece of page in the voice's look: a heading, a line, a button, and
// the logo if there is one. Drawn from the content it is given, so the Look
// screen can show the saved draft before anything is published.
export function VoiceSample({ voice }: { voice: VoiceContent }) {
  const theme = resolveTheme(voice);

  return (
    <div
      className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] p-5"
      style={{ fontFamily: theme.fontStack }}
    >
      {/* The light or dark logo, whichever suits the theme it is seen in, as the sidebar does. */}
      <CommunityLogo
        name=""
        alt=""
        logoUrl={logoSrc(voice.logos.light)}
        logoUrlDark={logoSrc(voice.logos.dark)}
        className="h-10 w-auto self-start object-contain"
      />
      <p className="text-[length:var(--text-title)] font-semibold text-[var(--text)]">Come and see what we do</p>
      <p className="text-[length:var(--text-body)] text-[var(--text-muted)]">
        A line of ordinary text, with{" "}
        <span className="underline" style={{ color: theme.secondary }}>
          a link
        </span>{" "}
        in it.
      </p>
      <span
        className="inline-block self-start px-4 py-2 text-[length:var(--text-body)] font-medium"
        style={{ background: theme.primary, color: theme.primaryText, borderRadius: theme.buttonRadius }}
      >
        Get involved
      </span>
    </div>
  );
}
