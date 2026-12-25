"use client";

import {
  Archive,
  User2,
  Home,
  ShoppingCart,
  Trophy,
  LogOut,
  Medal,
  Settings,
  Gift,
  Package,
  Coins,
  Radio,
  Swords,
  Newspaper,
  Megaphone,
  Scale,
  BadgeCheck,
  Vote,
  ChartColumn,
  Clapperboard,
  MonitorPlay,
  KeyRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarFooter,
} from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";

type Item = {
  title: string;
  url: string;
  icon: LucideIcon;
  // Otras rutas que cuentan como esta entrada (pestañas dentro de la misma sección).
  also?: string[];
};

// El menú va por bloques, del día a día a lo que casi no se toca. Las secciones
// hermanas (Verificaciones y su soporte, Predicciones y las Classic) son una
// sola entrada con pestañas dentro (ver SectionTabs).
const groups: { label: string; items: Item[] }[] = [
  {
    label: "Día a día",
    items: [
      { title: "Inicio", url: "/", icon: Home },
      { title: "Directo", url: "/directo", icon: MonitorPlay },
      { title: "Verificaciones", url: "/verifications", icon: BadgeCheck },
      { title: "Pedidos", url: "/orders", icon: ShoppingCart },
      { title: "Usuarios", url: "/users", icon: User2 },
    ],
  },
  {
    label: "Tienda",
    items: [
      { title: "Productos", url: "/products", icon: Archive },
      { title: "Sorteos", url: "/giveaways", icon: Trophy },
      { title: "Códigos", url: "/codes", icon: KeyRound },
      { title: "Cajas", url: "/loot-boxes", icon: Package },
      { title: "Bonos", url: "/bonuses", icon: Gift },
    ],
  },
  {
    label: "Juegos del directo",
    items: [
      { title: "Predicciones", url: "/stream-predictions", icon: Vote, also: ["/classic-predictions"] },
      { title: "Torneos", url: "/tournaments", icon: Swords },
      { title: "Slots", url: "/slots", icon: Clapperboard },
      { title: "Pronósticos", url: "/predictions", icon: Newspaper },
      { title: "TikTok", url: "/tiktok-leaderboards", icon: Medal },
    ],
  },
  {
    label: "Puntos y números",
    items: [
      { title: "Economía", url: "/economy", icon: Coins },
      { title: "Números", url: "/stats", icon: ChartColumn },
    ],
  },
  {
    label: "Web y ajustes",
    items: [
      { title: "Novedades", url: "/news", icon: Megaphone },
      { title: "Textos legales", url: "/legal", icon: Scale },
      { title: "Conexiones", url: "/connections", icon: Radio },
      { title: "Ajustes", url: "/settings", icon: Settings },
    ],
  },
];

function matches(pathname: string, url: string) {
  if (url === "/") return pathname === "/";
  return pathname === url || pathname.startsWith(url + "/");
}

function isActive(pathname: string, item: Item) {
  return [item.url, ...(item.also ?? [])].some((url) => matches(pathname, url));
}

export function AppSidebar() {
  const router = useRouter();
  const pathname = usePathname() ?? "/";

  const handleLogout = async () => {
    try {
      const response = await fetch("/api/auth/logout", {
        method: "POST",
      });

      if (response.ok) {
        toast.success("Sesión cerrada");
        router.push("/login");
        router.refresh();
      } else {
        toast.error("No se ha podido cerrar la sesión");
      }
    } catch (error) {
      toast.error("No se ha podido conectar. Prueba otra vez.");
      console.error("Error:", error);
    }
  };

  return (
    <Sidebar collapsible="offcanvas" variant="inset">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              asChild
              className="data-[slot=sidebar-menu-button]:!p-1.5"
            >
              <Link href="/">
                <span className="text-base font-semibold">
                  MateoZ Shop
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {groups.map((group) => (
          <SidebarGroup key={group.label} className="py-1">
            <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => (
                  <SidebarMenuItem key={item.url}>
                    <SidebarMenuButton asChild isActive={isActive(pathname, item)}>
                      <Link href={item.url}>
                        <item.icon />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <Button
              variant="ghost"
              onClick={handleLogout}
              className="w-full justify-start text-muted-foreground hover:text-foreground"
            >
              <LogOut className="h-4 w-4 mr-2" />
              Cerrar sesión
            </Button>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
