import { describe, expect, it } from "vitest";

import { chatName } from "./format";
import { twitchSafeText } from "./send";

describe("nombres y webs en los textos del bot", () => {
  it("un nombre normal se queda; uno que parece una web pasa a «alguien»", () => {
    expect(chatName("alvaro_23")).toBe("alvaro_23");
    expect(chatName("José María")).toBe("José María");
    expect(chatName("stake.com código X")).toBe("alguien");
    expect(chatName("discord.gg/abc")).toBe("alguien");
    expect(chatName("")).toBe("alguien");
    expect(chatName("un nombre larguísimo que no cabe en el chat").length).toBeLessThanOrEqual(25);
  });

  it("en Twitch se quitan también las webs sin https, pero no los números", () => {
    expect(twitchSafeText("Gana @x con 1.250€ y mira stake.com/promo ya")).toBe("Gana @x con 1.250€ y mira ya");
    expect(twitchSafeText("únete a discord.gg/abc")).toBe("únete a");
    expect(twitchSafeText("350,50€ · 12.350 pts")).toBe("350,50€ · 12.350 pts");
  });
});
