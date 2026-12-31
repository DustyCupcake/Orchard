import { PALETTE, PALETTE_KEYS, type PaletteKey } from "@/lib/palette";

const RING = "peer-checked:outline-2 peer-checked:outline-offset-2 peer-checked:outline-[var(--text)] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--accent-1)]";

/**
 * One colour from the palette, as a row of radio buttons drawn as swatches.
 * Controlled with `value` and `onChange`, or left to the form with
 * `defaultValue`. `automatic` adds a first choice that submits "".
 */
export default function ColorSwatches({
  name,
  value,
  defaultValue,
  onChange,
  automatic = false,
}: {
  name: string;
  value?: PaletteKey;
  defaultValue?: PaletteKey | "";
  onChange?: (value: PaletteKey) => void;
  automatic?: boolean;
}) {
  const state = (key: PaletteKey | "") =>
    onChange ? { checked: value === key, onChange: () => key && onChange(key) } : { defaultChecked: (defaultValue ?? "") === key };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {automatic && (
        <label className="relative flex h-10 cursor-pointer items-center">
          <input type="radio" name={name} value="" {...state("")} className="peer absolute inset-0 cursor-pointer appearance-none" />
          <span className={`pointer-events-none rounded-[var(--radius-md)] border border-[var(--border)] px-2.5 py-1 text-[length:var(--text-meta)] text-[var(--text)] ${RING}`}>
            Automatic
          </span>
        </label>
      )}
      {PALETTE_KEYS.map((key) => (
        <label key={key} title={PALETTE[key].label} className="relative size-10 cursor-pointer">
          <input
            type="radio"
            name={name}
            value={key}
            {...state(key)}
            aria-label={PALETTE[key].label}
            className="peer absolute inset-0 cursor-pointer appearance-none rounded-full"
          />
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute inset-1 rounded-full ${RING}`}
            style={{ background: PALETTE[key].background }}
          />
        </label>
      ))}
    </div>
  );
}
