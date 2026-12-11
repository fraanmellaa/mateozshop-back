"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

// Pestañas para secciones hermanas que en el menú son una sola entrada
// (Verificaciones · Soporte capturas, Predicciones del directo · Classic).
export function SectionTabs({ tabs }: { tabs: { label: string; href: string }[] }) {
  const pathname = usePathname() ?? "";
  return (
    <nav className="mb-4 mt-4 flex gap-1 border-b" aria-label="Pestañas de la sección">
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              active
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
