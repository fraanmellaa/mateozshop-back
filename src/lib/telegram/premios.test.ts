import { afterEach, describe, expect, it, vi } from "vitest";

import { chatsPremios, enviarTelegramPremios, escaparHtml, mensajePremio, mensajeVerificacion, PERFIL_BOT } from "./premios";

describe("mensajePremio", () => {
  it("formatea un premio normal", () => {
    expect(
      mensajePremio(
        { id: 42, producto: "Skin AK", usuario: "pepe", total: 500, vip: false, needsReview: false },
        "https://panel.example"
      )
    ).toBe(
      "🎁 <b>Premio canjeado #42</b>\nSkin AK\n👤 pepe\n💰 500 puntos\nhttps://panel.example/orders/42"
    );
  });

  it("marca VIP y revisión, y escapa el HTML", () => {
    const texto = mensajePremio(
      { id: 7, producto: "<b>Caja</b> & más", usuario: "a<b", total: 3, vip: true, needsReview: true },
      "https://panel.example"
    );
    expect(texto).toContain("&lt;b&gt;Caja&lt;/b&gt; &amp; más");
    expect(texto).toContain("👤 a&lt;b");
    expect(texto).toContain("💰 3 puntos VIP");
    expect(texto).toContain("⚠️ Pendiente de revisión");
  });
});

describe("escaparHtml", () => {
  it("escapa & < >", () => {
    expect(escaparHtml("a & <b>")).toBe("a &amp; &lt;b&gt;");
  });
});

describe("mensajeVerificacion", () => {
  it("formatea una verificación nueva y escapa el HTML", () => {
    expect(
      mensajeVerificacion({ id: 9, usuario: "ana<", casino: "Bet & Co", usuarioCasino: "ana99" }, "https://panel.example")
    ).toBe("🛡️ <b>Verificación nueva #9</b>\n👤 ana&lt;\n🎰 Bet &amp; Co · ana99\nhttps://panel.example/verifications");
  });
});

describe("PERFIL_BOT", () => {
  it("respeta los límites de Telegram", () => {
    expect(PERFIL_BOT.name.length).toBeLessThanOrEqual(64);
    expect(PERFIL_BOT.shortDescription.length).toBeLessThanOrEqual(120);
    expect(PERFIL_BOT.description.length).toBeLessThanOrEqual(512);
    for (const c of PERFIL_BOT.commands) expect(c.command).toMatch(/^[a-z0-9_]{1,32}$/);
  });
});

describe("varios chats", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("lee la lista separada por comas", () => {
    vi.stubEnv("TELEGRAM_PREMIOS_CHAT_ID", " 1, 2 ,,3 ");
    expect(chatsPremios()).toEqual(["1", "2", "3"]);
  });

  it("envía a todos y vale con que llegue a uno", async () => {
    vi.stubEnv("TELEGRAM_PREMIOS_TOKEN", "t");
    vi.stubEnv("TELEGRAM_PREMIOS_CHAT_ID", "1,2");
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => ({
      ok: JSON.parse(init.body).chat_id === "2",
    }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});

    expect(await enviarTelegramPremios("hola")).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
