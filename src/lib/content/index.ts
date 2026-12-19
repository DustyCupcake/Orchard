import { AppError } from "../errors";
import { getField, type FieldKey } from "./fields";
import { parseContent } from "./parse";
import { PROFILES } from "./profiles";
import { defaultTerms } from "./placeholders";
import { renderBlocksText } from "./render-text";
import type { Block, ContentProblem } from "./types";

// What the rest of the server uses: check a field's text before saving or
// sending it, and render it to text. See docs/plans/community-voice-plan.md §3.

/** A field's text was refused. The message names the field and each problem's line. */
export class ContentError extends AppError {
  problems: ContentProblem[];
  constructor(message: string, problems: ContentProblem[]) {
    super(message);
    this.problems = problems;
  }
}

/** One readable sentence or list for whoever typed it, with line numbers where they help. */
export function describeProblems(label: string, problems: ContentProblem[], multiLine: boolean): string {
  const lines = problems.map((p) => (multiLine && p.line > 0 ? `Line ${p.line} of ${label}: ${p.message}` : p.message));
  return lines.join(". ").replace(/\.\.+/g, ".");
}

/** Parse a field's text, throwing a ContentError if anything in it is refused. */
export function checkContent(fieldKey: FieldKey, source: string): Block[] {
  const spec = getField(fieldKey);
  const { blocks, problems } = parseContent(source, spec);
  if (problems.length > 0) {
    throw new ContentError(describeProblems(spec.label, problems, !PROFILES[spec.profile].singleLine), problems);
  }
  return blocks;
}

/**
 * A field's text as plain text, with each placeholder's value filled in.
 * The text is parsed first and the values placed afterwards, in one pass, so a
 * value is never read as markup or as another placeholder.
 */
export function renderContentText(
  fieldKey: FieldKey,
  source: string,
  values: Readonly<Record<string, string>>,
  opts: { sections?: ReadonlySet<string>; terms?: Readonly<Record<string, string>>; baseUrl?: string; bare?: boolean } = {},
): string {
  const blocks = checkContent(fieldKey, source);
  const singleLine = PROFILES[getField(fieldKey).profile].singleLine;
  return renderBlocksText(blocks, {
    values,
    terms: opts.terms ?? defaultTerms(),
    sections: opts.sections,
    singleLine,
    baseUrl: opts.baseUrl,
    bare: opts.bare,
  });
}

export { parseContent } from "./parse";
export type { Block, ContentProblem } from "./types";
