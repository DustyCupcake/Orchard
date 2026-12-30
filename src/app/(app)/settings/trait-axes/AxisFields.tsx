import type { traitAxis } from "@/db/schema";
import { TextField, ToggleField } from "../ui";

export default function AxisFields({ axis }: { axis?: typeof traitAxis.$inferSelect }) {
  return (
    <>
      <TextField label="Low end" name="lowLabel" defaultValue={axis?.lowLabel} placeholder="e.g. wants direction" required />
      <TextField label="High end" name="highLabel" defaultValue={axis?.highLabel} placeholder="e.g. wants independence" required />
      <TextField
        label="Five option labels, separated by “|” (optional)"
        name="optionLabels"
        defaultValue={axis?.optionLabels.join(" | ")}
        hint="Shown as labelled choices instead of a slider between the two ends."
        wide
      />
      <ToggleField label="Ask during onboarding" name="askAtOnboarding" defaultChecked={axis?.askAtOnboarding} hint="Left off, it can still be set any time on a member's profile." />
    </>
  );
}
