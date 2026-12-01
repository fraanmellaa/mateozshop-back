import { SiteHeader } from "../components/Header";
import { requireAdminPage } from "../utils/auth";
import { listSlots } from "../utils/slots";

import PageBody from "./PageBody";

export const dynamic = "force-dynamic";

// Slots (bonos): la lista para decir de qué bono va una predicción. Se elige al
// abrir una predicción en /stream-predictions o en /classic-predictions.
export default async function SlotsPage() {
  // El proxy ya filtra; cada página lo vuelve a comprobar antes de leer nada.
  await requireAdminPage();
  const initial = await listSlots();

  return (
    <div className="p-6">
      <SiteHeader title="Slots" />
      <PageBody initial={initial} />
    </div>
  );
}
