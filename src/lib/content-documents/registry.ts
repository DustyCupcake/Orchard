import { listDocumentSpecs, type DocumentSpec } from "./spec";
import "../public-site/document";
import "../voice/document";
import "../voice/pages";
import "../voice/emails";
import "../privacy/document";

// Every content document's module, imported for its `defineDocument` call, so
// a reader that starts from a stored key (the "changes waiting" item, the
// history) knows every document there is. Add each one here as it is built:
// the public site (public-site plan slice B), each email's wording (step E3)
// and the voice (step F3). The public site is the first.

export function listRegisteredDocumentSpecs(): DocumentSpec[] {
  return listDocumentSpecs();
}
