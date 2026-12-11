import { SiteHeader } from "../components/Header";
import { getCodesOverview } from "../utils/codes";
import PageBody from "./PageBody";
import { requireAdminPage } from "@/app/utils/auth";

export const dynamic = "force-dynamic";

export default async function CodesPage() {
  await requireAdminPage();
  const { rows, targets } = await getCodesOverview();

  return (
    <div className="p-6">
      <SiteHeader title="Códigos de premios" />
      <PageBody rows={rows} targets={targets} />
    </div>
  );
}
