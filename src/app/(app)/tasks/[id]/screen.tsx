import type { ReactNode } from "react";
import { notFound, redirect } from "next/navigation";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { NotFoundError } from "@/lib/errors";
import { loginUrl } from "@/lib/login-destination";
import { getTask } from "@/lib/tasks";
import { getViewingContext } from "@/lib/view-as";

/** The task a form screen under /tasks/[id] is about, and who is looking at it. */
export async function loadTaskScreen(id: string) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  try {
    const task = await getTask(viewing, id);
    const holds = task.assignments.some((a) => a.memberId === viewing.id && !a.isShadow);
    return { viewing, task, holds };
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
}

export function TaskScreen({
  title,
  description,
  back,
  children,
}: {
  title: string;
  description?: ReactNode;
  back: { href: string; label: string };
  children: ReactNode;
}) {
  return (
    <Page width="form" header={<PageHeader back={back} title={title} description={description} />}>
      {children}
    </Page>
  );
}
