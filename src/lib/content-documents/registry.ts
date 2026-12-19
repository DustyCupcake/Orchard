import { listDocumentSpecs, type DocumentSpec } from "./spec";

// Every content document's module, imported for its `defineDocument` call, so
// a reader that starts from a stored key (the "changes waiting" item, the
// history) knows every document there is. Add each one here as it is built:
// the public site (public-site plan slice B), each email's wording (step E3)
// and the voice (step F3). None exists yet; F2 is the mechanism alone.

export function listRegisteredDocumentSpecs(): DocumentSpec[] {
  return listDocumentSpecs();
}
