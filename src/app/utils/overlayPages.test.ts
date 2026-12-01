import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

// Las páginas de OBS (public/overlay/) no tienen build: se comprueba el texto.
const page = (name: string) => fs.readFileSync(path.resolve(__dirname, "../../../public/overlay", name), "utf8");
const ROTATING = ["rotativo.html", "casinos.html", "casinos-barra.html"];

describe("overlays de OBS", () => {
  it.each(ROTATING)("%s rota por reloj cada 9 s, para cambiar a la vez que los demás", (name) => {
    const html = page(name);
    expect(html).toContain("const SEG = Math.max(4, Number(Q.get('seg')) || 9) * 1000;");
    expect(html).toContain("Math.floor(Date.now() / SEG) %");
    expect(html).toContain("SEG - Date.now() % SEG");
    expect(html).not.toMatch(/setInterval\(siguiente/);
  });

  it.each(ROTATING)("%s pide los datos a panel.mateoz.com por defecto y ocupa toda la fuente", (name) => {
    const html = page(name);
    expect(html).toContain("Q.get('api') || 'https://panel.mateoz.com'");
    expect(html).toMatch(/html,body\{height:100%/);
  });

  it.each(["apuestas.html", "bono.html"])("%s se escala a cualquier tamaño de fuente", (name) => {
    const html = page(name);
    expect(html).toContain("Math.min(innerWidth / 1920, innerHeight / 1080)");
    expect(html).toContain("html{width:100%;height:100%");
  });

  it.each(["apuestas.html", "bono.html"])("%s enseña el resultado 5 s y se va con un fundido", (name) => {
    const html = page(name);
    expect(html).toContain("const RESULTADO_MS = 5000;");
    expect(html).toContain("d.estado !== 'resultado' && d.estado !== 'cerrada'");
    expect(html).toContain("#p.fin{transition:opacity 1.5s");
    expect(html).toMatch(/resultadoVisto\(d\)\) \{ p\.classList\.remove\('ver'\)/);
  });

  it("bono.html enseña la ruleta del empate antes del resultado (?test=empate)", () => {
    const html = page("bono.html");
    expect(html).toContain("function ruleta(d, clave)");
    expect(html).toContain("if (rulGirando) return;");
    expect(html).toContain("d.empate.length > 1");
    expect(html).toContain("TEST === 'empate'");
    // El ganador lo decide el servidor: la ruleta no sortea nada.
    expect(html).toContain("lista.findIndex(v => v.gana)");
    // Con &vol=0 no suena.
    expect(html).toContain("if (!VOL) return;");
  });

  it("rotativo.html enseña premios de la tienda si no hay pujas en marcha", () => {
    const html = page("rotativo.html");
    expect(html).toContain("function pPremio(p)");
    expect(html).toContain("if (!vivas.length) (d.premios || [])");
  });
});
