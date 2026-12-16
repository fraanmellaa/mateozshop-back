import { describe, expect, it } from "vitest";

import { escaparHtml, mensajePremio } from "./premios";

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
