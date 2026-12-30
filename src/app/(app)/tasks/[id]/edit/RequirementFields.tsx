"use client";

import { useState } from "react";
import { Field } from "@/components/ui/Form";
import { INPUT } from "@/components/ui/kit";
import SelectField from "@/components/ui/SelectField";

type Option = { id: string; name: string };
type TaskOption = { id: string; title: string };
type Value = { tierId?: string; language?: string; taskId?: string; flag?: string };

/** The one input a requirement of this type needs. */
export function RequirementValueField({
  idPrefix,
  type,
  value = {},
  tiers,
  tasks,
}: {
  idPrefix: string;
  type: string;
  value?: Value;
  tiers: Option[];
  tasks: TaskOption[];
}) {
  const id = `requirement-value-${idPrefix}`;
  if (type === "tier") {
    return (
      <Field id={id} label="Tier">
        <SelectField name="requirementTierId" required defaultValue={value.tierId} className={INPUT}>
          <option value="" disabled>
            Pick a tier
          </option>
          {tiers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </SelectField>
      </Field>
    );
  }
  if (type === "language") {
    return (
      <Field id={id} label="Language">
        <input type="text" name="requirementLanguage" required defaultValue={value.language} className={INPUT} />
      </Field>
    );
  }
  if (type === "completed_task") {
    return (
      <Field id={id} label="Task they have completed">
        <SelectField name="requirementCompletedTaskId" required defaultValue={value.taskId} className={INPUT}>
          <option value="" disabled>
            Pick a task
          </option>
          {tasks.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </SelectField>
      </Field>
    );
  }
  if (type === "custom") {
    return (
      <Field id={id} label="Custom flag">
        <input type="text" name="requirementFlag" required defaultValue={value.flag} className={INPUT} />
      </Field>
    );
  }
  return null;
}

export function NewRequirementFields({ tiers, tasks }: { tiers: Option[]; tasks: TaskOption[] }) {
  const [type, setType] = useState("");
  return (
    <>
      <Field id="requirement-type" label="What is needed">
        <select name="requirementType" required value={type} onChange={(e) => setType(e.target.value)} className={INPUT}>
          <option value="" disabled>
            Pick a type
          </option>
          <option value="tier">Tier</option>
          <option value="language">Language</option>
          <option value="completed_task">Completed a specific task</option>
          <option value="custom">Custom flag</option>
        </select>
      </Field>
      <RequirementValueField key={type} idPrefix="new" type={type} tiers={tiers} tasks={tasks} />
      <Field id="requirement-mode" label="How it applies">
        <SelectField name="requirementMode" defaultValue="individual_gate" className={INPUT}>
          <option value="individual_gate">Individual gate</option>
          <option value="group_coverage">Group coverage</option>
          <option value="soft_priority">Soft priority</option>
        </SelectField>
      </Field>
    </>
  );
}
