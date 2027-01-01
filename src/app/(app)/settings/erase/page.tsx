import { notFound } from "next/navigation";
import { listErasableMembers, mayErase } from "@/lib/members/erase";
import { loadSettingsScreen, SettingsScreen } from "../screen";
import EraseForm from "./EraseForm";

export const dynamic = "force-dynamic";

export default async function ErasePage() {
  const { viewing, authorized } = await loadSettingsScreen({ adminOnly: true });
  if (!(await mayErase(viewing))) notFound();
  const members = await listErasableMembers(viewing);
  return (
    <SettingsScreen
      title="Erase a person's data"
      description="For somebody who asks for it and can't do it themselves. A member who can sign in should leave from Profile → Privacy and consent. You have a month to answer a request."
      tab="profile-privacy"
      anchor="erasure"
      authorized={authorized}
    >
      <EraseForm members={members.map((m) => ({ id: m.id, name: m.leftAt ? `${m.name} (left)` : m.name }))} />
    </SettingsScreen>
  );
}
