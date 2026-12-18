// What any page in the signed-in app shows while its server render is still
// on the way (docs/ui-guidelines.md §7). A quiet skeleton in the shape of a
// page header and a few rows, inside the shell, so navigating gives instant
// feedback instead of a frozen screen. Pages with a distinctive shape can
// add their own loading.tsx next to them.
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-[880px] px-6 py-10 md:px-12 md:py-14" aria-busy="true">
      <span className="sr-only" role="status">
        Loading…
      </span>
      <div aria-hidden="true" className="animate-pulse motion-reduce:animate-none">
        <div className="h-9 w-64 max-w-full rounded-[var(--radius-md)] bg-[var(--surface-sunken)]" />
        <div className="mt-3 h-4 w-96 max-w-full rounded-[var(--radius-sm)] bg-[var(--surface-sunken)]" />
        <div className="mt-10 flex flex-col gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 rounded-[var(--radius-md)] bg-[var(--surface-sunken)]" />
          ))}
        </div>
      </div>
    </main>
  );
}
