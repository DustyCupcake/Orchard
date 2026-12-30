"use client";

import { useState } from "react";
import { Field } from "@/components/ui/Form";
import { CheckField, INPUT } from "@/components/ui/kit";
import { isChoiceType, RESPONSE_TYPES, RESPONSE_TYPE_LABELS, type ResponseType } from "@/lib/field-shape";

// The same answer types as every other question in the app, with the labels
// from src/lib/field-shape.ts. Options show only for the types that have them.
export default function QuestionFields() {
  const [type, setType] = useState<ResponseType>("text");
  return (
    <>
      <Field id="question-text" label="Question">
        <input type="text" name="text" required className={INPUT} />
      </Field>
      <Field id="question-type" label="Kind of answer">
        <select name="responseType" value={type} onChange={(e) => setType(e.target.value as ResponseType)} className={INPUT}>
          {RESPONSE_TYPES.map((rt) => (
            <option key={rt} value={rt}>
              {RESPONSE_TYPE_LABELS[rt]}
            </option>
          ))}
        </select>
      </Field>
      {isChoiceType(type) && (
        <Field id="question-options" label="Options" hint="Separate them with commas.">
          <input type="text" name="options" required className={INPUT} />
        </Field>
      )}
      <input type="hidden" name="multiline" value="on" />
      <Field id="question-deadline" label="Needed by" optional>
        <input type="date" name="deadline" className={`${INPUT} w-fit`} />
      </Field>
      <CheckField name="priority" label="The task can’t move forward without this" />
    </>
  );
}
