"use client";

import { useId, useState } from "react";
import { BUTTON_GHOST, BUTTON_SECONDARY, INPUT } from "@/components/ui/kit";
import { IMAGE_ACCEPT } from "@/lib/storage/image-limits";

// Uploading the public site's images (docs/plans/public-site-plan.md §5.2), and
// the community's logos (voice plan §3.4), and choosing where they go. The bytes go straight to /api/files, which re-encodes
// them and answers with the stored file's id; the form only ever carries ids,
// and the server checks each one is this community's own site image.

export type PickedImage = { id: string; thumb: string };

type Purpose = "public_site" | "voice";

// An upload's id, or (for a logo set before uploads) the web address itself.
const thumbUrl = (value: string) => (/^https?:\/\//.test(value) ? value : `/api/files/${value}/full`);

async function upload(file: File, purpose: Purpose): Promise<PickedImage> {
  const params = new URLSearchParams({ purpose, name: file.name, ...(purpose === "public_site" ? { consent: "yes" } : {}) });
  const response = await fetch(`/api/files?${params}`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream" },
    body: file,
  });
  const json = (await response.json().catch(() => ({}))) as {
    file?: { id: string; variants: { name: string; width: number; url: string }[] };
    error?: string;
  };
  if (!response.ok || !json.file) throw new Error(json.error ?? "The upload didn't work. Try again.");
  const smallest = [...json.file.variants].sort((a, b) => a.width - b.width)[0];
  return { id: json.file.id, thumb: smallest?.url ?? thumbUrl(json.file.id) };
}

/** The consent line (for a photo) and the file input, shared by both controls. */
function Uploader({
  label,
  onUploaded,
  purpose = "public_site",
}: {
  label: string;
  onUploaded: (image: PickedImage) => void;
  purpose?: Purpose;
}) {
  const id = useId();
  const asksConsent = purpose === "public_site";
  const [consent, setConsent] = useState(!asksConsent);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      onUploaded(await upload(file, purpose));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-[var(--radius-md)] border border-dashed border-[var(--border)] p-3">
      {asksConsent && (
        <label className="flex items-start gap-2 text-[length:var(--text-meta)] text-[var(--text)]">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5" />
          <span>Anyone recognisable in it is fine with it being on the public website.</span>
        </label>
      )}
      <label htmlFor={id} className={`${BUTTON_SECONDARY} w-fit ${consent && !busy ? "" : "pointer-events-none opacity-50"}`}>
        {busy ? "Uploading…" : label}
      </label>
      <input id={id} type="file" accept={IMAGE_ACCEPT} disabled={!consent || busy} onChange={onChange} className="sr-only" />
      <p className="text-[length:var(--text-micro)] text-[var(--text-muted)]">JPEG, PNG, WebP or AVIF, up to 15 MB. Location data is removed.</p>
      {error && (
        <p role="alert" className="text-[length:var(--text-meta)] text-[var(--danger)]">
          {error}
        </p>
      )}
    </div>
  );
}

/** One optional image: a cover photo, the About photo, a logo. */
export function ImageField({
  name,
  label,
  initialId,
  purpose = "public_site",
  hint,
  fit = "cover",
}: {
  name: string;
  label: string;
  initialId: string | null;
  purpose?: Purpose;
  hint?: string;
  /** A logo is shown whole; a photo is cropped to the frame. */
  fit?: "cover" | "contain";
}) {
  const [image, setImage] = useState<PickedImage | null>(initialId ? { id: initialId, thumb: thumbUrl(initialId) } : null);
  return (
    <div className="flex flex-col gap-2">
      <span className="text-[length:var(--text-body)] font-medium text-[var(--text)]">
        {label} <span className="font-normal text-[var(--text-muted)]">(optional)</span>
      </span>
      {hint && <span className="text-[length:var(--text-meta)] text-[var(--text-muted)]">{hint}</span>}
      <input type="hidden" name={name} value={image?.id ?? ""} />
      {image ? (
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={image.thumb}
            alt=""
            className={`h-20 w-28 rounded-[var(--radius-sm)] ${fit === "contain" ? "border border-[var(--border)] object-contain p-1" : "object-cover"}`}
          />
          <button type="button" className={BUTTON_GHOST} onClick={() => setImage(null)}>
            Remove
          </button>
        </div>
      ) : (
        <Uploader label={purpose === "voice" ? "Upload a logo" : "Upload a photo"} onUploaded={setImage} purpose={purpose} />
      )}
    </div>
  );
}

type Row = { key: string; id: string; thumb: string; alt: string; caption: string };

/** The photo list: up to `max`, each with a description and a caption, in order. */
export function PhotoList({ initial, max }: { initial: { fileId: string; alt: string; caption: string }[]; max: number }) {
  const [rows, setRows] = useState<Row[]>(
    initial.map((p, i) => ({ key: `${p.fileId}-${i}`, id: p.fileId, thumb: thumbUrl(p.fileId), alt: p.alt, caption: p.caption })),
  );
  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const move = (index: number, by: number) =>
    setRows((rs) => {
      const next = [...rs];
      const [row] = next.splice(index, 1);
      next.splice(index + by, 0, row);
      return next;
    });

  return (
    <div className="flex flex-col gap-4">
      {rows.length === 0 && <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">No photos yet.</p>}
      <ol className="flex flex-col gap-4">
        {rows.map((row, i) => (
          <li key={row.key} className="flex flex-col gap-3 rounded-[var(--radius-md)] border border-[var(--border)] p-3 sm:flex-row">
            <input type="hidden" name="photo.fileId" value={row.id} />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={row.thumb} alt="" className="h-24 w-32 shrink-0 rounded-[var(--radius-sm)] object-cover" />
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <label className="flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Description, for people who can&apos;t see it
                <input name="photo.alt" value={row.alt} onChange={(e) => update(row.key, { alt: e.target.value })} className={INPUT} required />
              </label>
              <label className="flex flex-col gap-1 text-[length:var(--text-meta)] text-[var(--text-muted)]">
                Caption (optional)
                <input name="photo.caption" value={row.caption} onChange={(e) => update(row.key, { caption: e.target.value })} className={INPUT} />
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="button" className={BUTTON_GHOST} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move photo ${i + 1} up`}>
                  Up
                </button>
                <button type="button" className={BUTTON_GHOST} disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move photo ${i + 1} down`}>
                  Down
                </button>
                <button type="button" className={BUTTON_GHOST} onClick={() => setRows((rs) => rs.filter((r) => r.key !== row.key))}>
                  Take off the page
                </button>
              </div>
            </div>
          </li>
        ))}
      </ol>
      {rows.length < max ? (
        <Uploader
          label="Add a photo"
          onUploaded={(img) => setRows((rs) => [...rs, { key: `${img.id}-${Date.now()}`, id: img.id, thumb: img.thumb, alt: "", caption: "" }])}
        />
      ) : (
        <p className="text-[length:var(--text-meta)] text-[var(--text-muted)]">That is the most there can be: {max}.</p>
      )}
    </div>
  );
}
