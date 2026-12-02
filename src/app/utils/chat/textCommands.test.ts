import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/utils/bonuses", () => ({ getActiveBonuses: async () => [] }));

import { isChatCommand, parseChatCommand } from "./commands";
import { twitchSafeText } from "./send";
import { TEXT_COMMANDS, type TextCommandKey, bonusAnchor, spainTimeText, textCommandAllowed, textCommandText, textCommandsHelp } from "./textCommands";
import { TIMER_ORDER, nextTimer, timerDue } from "./timers";

describe("comandos de texto", () => {
  it("cada palabra lleva a su comando, con lo que sea detrás", () => {
    for (const [text, key] of [
      ["!casino", "bonos"], ["!CASINOS", "bonos"], ["!ofertas", "bonos"], ["!bonos", "bonos"],
      ["!madrid", "granmadrid"], ["!granmadrid", "granmadrid"], ["!shop", "tienda"], ["!extensión", "extension"],
      ["!discord porfa", "discord"], ["!jr", "jr"],
    ] as const) {
      expect(parseChatCommand(text), text).toEqual({ type: "text", key });
      expect(isChatCommand(text), text).toBe(true);
    }
    expect(parseChatCommand("!discordia")).toBeNull();
    expect(parseChatCommand("hola !discord")).toBeNull();
  });

  it("Kick: la oferta y el enlace por la web, sin el nombre del casino", () => {
    expect(textCommandText("barcelona", "kick")).toBe("🎰 30€ sin depósito + bono hasta 200€ → https://mateoz.com/bonos#casino-barcelona");
    expect(textCommandText("yocasino", "kick")).toBe("🎰 200€ + 50 tiradas → https://mateoz.com/bonos#yocasino");
    expect(textCommandText("bonos", "kick")).toBe("🎰 Las mejores ofertas de casinos con licencia en España, todas en un sitio → https://mateoz.com/bonos");
    expect(textCommandText("vip", "kick")).toBe("⭐ Regístrate en un casino desde https://mateoz.com/bonos, verifícate en https://mateoz.com/verificate y desbloquea los premios VIP");
    expect(textCommandText("discord", "kick")).toBe("💬 Entra al Discord para no perderte nada → https://discord.gg/mateoz");
    expect(textCommandText("horario", "kick")).toBe("🔴 Directo todos los días a las 15:00");
  });

  it("la oferta sale de la tabla de bonos; desactivado, se manda a la lista", () => {
    const offers = { "casino barcelona": "30€ sin depósito + 200%" };
    expect(textCommandText("barcelona", "kick", { offers })).toBe("🎰 30€ sin depósito + 200% → https://mateoz.com/bonos#casino-barcelona");
    expect(textCommandText("barcelona", "kick", { offers, withName: true })).toBe(
      "🎰 Casino Barcelona: 30€ sin depósito + 200% → https://mateoz.com/bonos#casino-barcelona"
    );
    expect(textCommandText("betway", "kick", { offers })).toBe(textCommandText("bonos", "kick"));
  });

  it("Twitch: igual que Kick, y el filtro deja solo las webs propias", () => {
    for (const key of Object.keys(TEXT_COMMANDS) as TextCommandKey[]) {
      const text = textCommandText(key, "twitch");
      expect(text, key).toBe(textCommandText(key, "kick"));
      expect(twitchSafeText(text, { enlacesPropios: true }), key).toBe(text);
    }
    expect(textCommandsHelp("twitch")).toBe(textCommandsHelp("kick"));
    // Cualquier otra web se sigue quitando, también con las propias permitidas.
    expect(twitchSafeText("Mira stake.com y mateoz.com/bonos y https://otra.web/x", { enlacesPropios: true })).toBe(
      "Mira y mateoz.com/bonos y"
    );
    expect(twitchSafeText("únete discord.gg/otro o mateoz.com.stake.com", { enlacesPropios: true })).toBe("únete o");
    // Sin la opción, como siempre: fuera mateoz.com.
    expect(twitchSafeText("🛒 Premios → mateoz.com")).toBe("🛒 Premios →");
  });

  it("el ancla es la misma que la de la web", () => {
    expect(bonusAnchor("Casino Gran Madrid")).toBe("casino-gran-madrid");
    expect(bonusAnchor("DAZNBet")).toBe("daznbet");
  });
});

describe("timers", () => {
  it("en orden y vuelta a empezar, igual en Twitch", () => {
    expect(TIMER_ORDER).toEqual(["barcelona", "tienda", "granmadrid", "discord", "betfair", "extension", "jr", "vip"]);
    expect(nextTimer(0, "kick")).toEqual({ key: "barcelona", next: 1 });
    expect(nextTimer(7, "kick")).toEqual({ key: "vip", next: 0 });
    expect(nextTimer(0, "twitch")).toEqual({ key: "barcelona", next: 1 });
  });

  it("cada 5 minutos y con al menos 3 mensajes desde el último", () => {
    expect(timerDue({ sentAt: 1000, index: 0 }, 10, 1000 + 200)).toBe("too_soon");
    expect(timerDue({ sentAt: 1000, index: 0 }, 2, 1000 + 300)).toBe("quiet_chat");
    expect(timerDue({ sentAt: 1000, index: 0 }, 3, 1000 + 300)).toBeNull();
  });
});

describe("comandos que venían de StreamElements", () => {
  it("mencionan a quien escribe y los de subs solo en Twitch", () => {
    expect(parseChatCommand("!instagram")).toEqual({ type: "text", key: "ig" });
    expect(parseChatCommand("!yt")).toEqual({ type: "text", key: "youtube" });
    expect(parseChatCommand("!cumpleaños")).toEqual({ type: "text", key: "cumple" });
    expect(parseChatCommand("!musica")).toEqual({ type: "text", key: "playlist" });
    expect(parseChatCommand("!spotify")).toEqual({ type: "text", key: "playlist" });
    expect(parseChatCommand("!voces")).toEqual({ type: "text", key: "tts" });
    expect(textCommandText("tts", "kick")).toContain("https://mateoz.com/tts");
    const playlist = textCommandText("playlist", "twitch");
    expect(twitchSafeText(playlist, { enlacesPropios: true })).toBe(playlist);
    expect(textCommandText("youtube", "kick", { who: "ana" })).toBe("@ana Este es mi canal de Youtube https://www.youtube.com/c/MateoZfn");
    expect(textCommandText("edad", "twitch", { who: "ana" })).toBe("Mateo tiene 23 años");
    expect(textCommandAllowed("sub", "kick")).toBe(false);
    expect(textCommandAllowed("sub", "twitch")).toBe(true);
    expect(textCommandAllowed("ig", "kick")).toBe(true);
  });

  it("!hora: la de España al momento", () => {
    expect(spainTimeText(new Date("2026-12-02T14:07:00Z"))).toBe("En España son las 15:07");
    expect(spainTimeText(new Date("2026-07-02T14:07:00Z"))).toBe("En España son las 16:07");
  });

  it("en Twitch pasan las redes, y Stake y webs random no", () => {
    const redes = textCommandText("redes", "twitch");
    expect(twitchSafeText(redes, { enlacesPropios: true })).toBe(redes);
    expect(twitchSafeText(textCommandText("lorena", "twitch"), { enlacesPropios: true })).toBe(textCommandText("lorena", "twitch"));
    expect(twitchSafeText("ve a https://stake.com/x o kick.com.stake.com o https://instagram.com.evil.io/a", { enlacesPropios: true })).toBe("ve a o o");
  });
});
