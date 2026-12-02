import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/utils/bonuses", () => ({ getActiveBonuses: async () => [] }));

import { isChatCommand, parseChatCommand } from "./commands";
import { twitchSafeText } from "./send";
import { TEXT_COMMANDS, type TextCommandKey, bonusAnchor, textCommandText, textCommandsHelp } from "./textCommands";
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
    expect(textCommandText("barcelona", "kick")).toBe("🎰 30€ sin depósito + bono hasta 200€ → mateoz.com/bonos#casino-barcelona");
    expect(textCommandText("yocasino", "kick")).toBe("🎰 200€ + 50 tiradas → mateoz.com/bonos#yocasino");
    expect(textCommandText("bonos", "kick")).toBe("🎰 Las mejores ofertas de casinos con licencia en España, todas en un sitio → mateoz.com/bonos");
    expect(textCommandText("vip", "kick")).toBe("⭐ Regístrate en un casino desde mateoz.com/bonos, verifícate en mateoz.com/verificate y desbloquea los premios VIP");
    expect(textCommandText("discord", "kick")).toBe("💬 Entra al Discord para no perderte nada → discord.gg/mateoz");
    expect(textCommandText("horario", "kick")).toBe("🔴 Directo todos los días a las 15:00");
  });

  it("la oferta sale de la tabla de bonos; desactivado, se manda a la lista", () => {
    const offers = { "casino barcelona": "30€ sin depósito + 200%" };
    expect(textCommandText("barcelona", "kick", { offers })).toBe("🎰 30€ sin depósito + 200% → mateoz.com/bonos#casino-barcelona");
    expect(textCommandText("barcelona", "kick", { offers, withName: true })).toBe(
      "🎰 Casino Barcelona: 30€ sin depósito + 200% → mateoz.com/bonos#casino-barcelona"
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
