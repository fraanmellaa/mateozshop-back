import { SiteHeader } from "../../components/Header";
import { SectionTabs } from "../../components/SectionTabs";
import { VERIFICATION_TABS } from "../../components/sectionTabsList";
import { requireAdminPage } from "@/app/utils/auth";

import SupportInbox from "./SupportInbox";

export const dynamic = "force-dynamic";

// Soporte capturas: el chat con los usuarios sobre su verificación (aprobada,
// rechazada, dudas). La bandeja y las conversaciones se cargan desde el navegador.
export default async function VerificationSupportPage() {
  await requireAdminPage();
  return (
    <div className="p-6">
      <SiteHeader title="Verificaciones" />
      <SectionTabs tabs={VERIFICATION_TABS} />
      <SupportInbox />
    </div>
  );
}
