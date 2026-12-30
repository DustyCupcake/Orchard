import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { loginUrl } from "@/lib/login-destination";
import { isModuleEnabled } from "@/lib/modules";
import { getCommunity } from "@/lib/settings";
import { getViewingContext } from "@/lib/view-as";
import { BUTTON_GHOST } from "@/components/ui/kit";
import Page from "@/components/ui/Page";
import PageHeader from "@/components/ui/PageHeader";
import { createRecipeAction } from "../../actions";
import RecipeForm from "../../RecipeForm";

export const dynamic = "force-dynamic";

export default async function NewRecipePage() {
  const { real, viewing } = await getViewingContext();
  if (!real || !viewing) redirect(await loginUrl());
  if (!isModuleEnabled(await getCommunity(viewing), "kitchen")) notFound();

  return (
    <Page
      width="form"
      header={
        <PageHeader
          title="Suggest a recipe"
          description={`It goes into the shared box as ${viewing.name}. A kitchen holder will review it; everyone can Yum and comment on it either way.`}
          back={{ href: "/kitchen/recipes", label: "Recipe box" }}
        />
      }
    >
      <RecipeForm
        action={createRecipeAction}
        hidden={{}}
        submitLabel="Add to recipe box"
        cancel={
          <Link href="/kitchen/recipes" className={BUTTON_GHOST}>
            Cancel
          </Link>
        }
      />
    </Page>
  );
}
