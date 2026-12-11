import Link from "next/link";
import { BadgeCheck, MessagesSquare, MonitorPlay, PackageCheck, ShoppingCart, type LucideIcon } from "lucide-react";

import { SiteHeader } from "./components/Header";
import { getHomeCounts } from "./utils/home";
import { requireAdminPage } from "@/app/utils/auth";

export const dynamic = "force-dynamic";

type Card = { title: string; href: string; icon: LucideIcon; value: number | null; hint: string };

// Inicio: lo que está esperando al equipo, con un clic a cada sitio.
export default async function MainPage() {
  await requireAdminPage();
  const counts = await getHomeCounts();

  const cards: Card[] = [
    { title: "Verificaciones", href: "/verifications", icon: BadgeCheck, value: counts.verifications, hint: "solicitudes por revisar" },
    { title: "Soporte capturas", href: "/verifications/soporte", icon: MessagesSquare, value: counts.supportUnread, hint: "chats con mensajes sin leer" },
    { title: "Pedidos", href: "/orders", icon: ShoppingCart, value: counts.ordersToReview, hint: "por revisar o comprobar" },
    { title: "Entregas", href: "/orders", icon: PackageCheck, value: counts.deliveries, hint: "premios por entregar" },
  ];

  return (
    <div className="p-6">
      <SiteHeader title="Inicio" />
      <div className="mt-6 space-y-6">
        <section>
          <h2 className="mb-3 text-sm font-medium text-muted-foreground">Lo que te espera</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {cards.map((card) => {
              const pending = (card.value ?? 0) > 0;
              return (
                <Link
                  key={card.title}
                  href={card.href}
                  className={`rounded-xl border p-4 transition-colors hover:bg-muted/50 ${
                    pending ? "border-amber-500/50 bg-amber-500/5" : ""
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <card.icon className="h-4 w-4" />
                    {card.title}
                  </div>
                  <div className={`mt-2 text-3xl font-semibold tabular-nums ${pending ? "text-amber-400" : ""}`}>
                    {card.value === null ? "—" : card.value.toLocaleString("es-ES")}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {card.value === null ? "No se ha podido cargar" : card.value === 0 ? "Todo al día" : card.hint}
                  </div>
                </Link>
              );
            })}
          </div>
        </section>

        <section>
          <Link
            href="/directo"
            className="flex items-center gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/50"
          >
            <MonitorPlay className="h-5 w-5" />
            <div>
              <div className="font-medium">Ir al panel del directo</div>
              <div className="text-xs text-muted-foreground">Todo lo que manejas mientras emites</div>
            </div>
          </Link>
        </section>
      </div>
    </div>
  );
}
