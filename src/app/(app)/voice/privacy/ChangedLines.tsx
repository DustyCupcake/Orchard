/** What Orchard's text for a section lost and gained, line by line, so a checker reads the difference and not two whole texts. */
export function ChangedLines({ was, is }: { was: string; is: string }) {
  const lines = (text: string) => text.split("\n").filter((l) => l.trim());
  const before = lines(was);
  const now = lines(is);
  const groups = [
    { title: "No longer in Orchard's text", lines: before.filter((l) => !now.includes(l)) },
    { title: "New in Orchard's text", lines: now.filter((l) => !before.includes(l)) },
  ].filter((g) => g.lines.length > 0);
  return (
    <div className="flex flex-col gap-3">
      {groups.map((g) => (
        <div key={g.title} className="min-w-0 rounded-[var(--radius-md)] border border-[var(--border)] p-3">
          <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{g.title}</p>
          {g.lines.map((l, i) => (
            <p key={i} className="mt-1 whitespace-pre-wrap break-words text-[length:var(--text-body)] text-[var(--text)]">
              {l}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
