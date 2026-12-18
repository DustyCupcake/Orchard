import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { getViewingContext } from "@/lib/view-as";
import { getVisibleContribution } from "@/lib/contribution";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import ContributionCategories from "@/components/ContributionCategories";
import { Banner } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";

export const dynamic = "force-dynamic";

export default async function MemberContributionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) {
    redirect(await loginUrl());
  }

  const { id } = await params;
  if (id === viewing.id) {
    redirect("/contribution");
  }

  let result: Awaited<ReturnType<typeof getVisibleContribution>> | null = null;
  let error: string | null = null;
  try {
    result = await getVisibleContribution(viewing, id);
  } catch (err) {
    if (err instanceof NotFoundError) {
      notFound();
    } else if (err instanceof ForbiddenError) {
      error = err.message;
    } else {
      throw err;
    }
  }

  return (
    <Page width="content">
      <PageHeader
        title={result ? <>{result.memberName}&rsquo;s contribution</> : "Contribution"}
        back={{ href: "/contribution", label: "Your contribution" }}
      />

      {error && <div className="mt-4"><Banner tone="danger">{error}</Banner></div>}

      {result && (
        <>
          <div className="mt-4">
            <ContributionCategories categories={result.categories} />
          </div>
        </>
      )}
    </Page>
  );
}
