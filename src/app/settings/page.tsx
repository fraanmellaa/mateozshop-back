import { SiteHeader } from "../components/Header";
import { listMods } from "../utils/panel/mods";
import { getGamesSettings } from "../utils/settings";
import { DEFAULT_GAMES_SETTINGS } from "../utils/settings/schema";

import ModsSection from "./ModsSection";
import PageBody from "./PageBody";
import { requireAdminPage } from "@/app/utils/auth";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  await requireAdminPage();
  const [settings, mods] = await Promise.all([getGamesSettings(), listMods()]);

  return (
    <div className="p-6">
      <SiteHeader title="Ajustes de los juegos" />
      <PageBody settings={settings} defaults={DEFAULT_GAMES_SETTINGS} />
      <ModsSection available={mods.available} mods={mods.items} />
    </div>
  );
}
