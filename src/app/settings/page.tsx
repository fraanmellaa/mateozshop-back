import { SiteHeader } from "../components/Header";
import { BOT_ACCOUNT_MESSAGES, listBotStatus } from "../utils/chat/botAccount";
import { listMods } from "../utils/panel/mods";
import { getGamesSettings } from "../utils/settings";
import { DEFAULT_GAMES_SETTINGS } from "../utils/settings/schema";

import BotSection from "./BotSection";
import ModsSection from "./ModsSection";
import PageBody from "./PageBody";
import { requireAdminPage } from "@/app/utils/auth";

export const dynamic = "force-dynamic";

type Search = { bot_connected?: string; bot_error?: string };

/** Aviso de vuelta del OAuth del bot. Solo textos fijos: nada de lo que llega en la URL se enseña tal cual. */
function botMessage(search: Search): { ok: boolean; text: string } | null {
  if (search.bot_connected === "kick" || search.bot_connected === "twitch") {
    return { ok: true, text: `Cuenta del bot conectada en ${search.bot_connected === "kick" ? "Kick" : "Twitch"}.` };
  }
  if (typeof search.bot_error === "string") {
    return { ok: false, text: BOT_ACCOUNT_MESSAGES[search.bot_error] ?? BOT_ACCOUNT_MESSAGES.INTERNAL_SERVER_ERROR };
  }
  return null;
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAdminPage();
  const [settings, mods, bots, search] = await Promise.all([getGamesSettings(), listMods(), listBotStatus(), searchParams]);

  return (
    <div className="p-6">
      <SiteHeader title="Ajustes de los juegos" />
      <PageBody settings={settings} defaults={DEFAULT_GAMES_SETTINGS} />
      <BotSection available={bots.available} bots={bots.items} message={botMessage(search)} />
      <ModsSection available={mods.available} mods={mods.items} />
    </div>
  );
}
