import type { profileQuestion } from "@/db/schema";
import { toFieldShape, type LinkableQuestion, type TextValidation } from "@/lib/field-shape";

/** The profile questions a form field may be linked to. src/lib/forms.ts only accepts a once-ever, live, public
 *  one, so the others aren't offered. The shape travels along because linking a field copies it. */
export function linkableQuestions(questions: (typeof profileQuestion.$inferSelect)[]): LinkableQuestion[] {
  return questions
    .filter((q) => q.scope === "once_ever" && !q.archivedAt && !q.sensitive)
    .map((q) => ({
      id: q.id,
      label: q.label,
      helpText: q.helpText ?? "",
      shape: toFieldShape({
        responseType: q.responseType,
        options: q.options,
        multiline: q.multiline,
        validation: q.validation as TextValidation,
        allowOther: q.allowOther,
        min: q.min,
        max: q.max,
        step: q.step,
      }),
    }));
}
