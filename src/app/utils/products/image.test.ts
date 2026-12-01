import { describe, expect, it } from "vitest";

import { PRODUCT_IMAGE_PATTERN, isProductImage } from "./image";

// El navegador aplica `pattern` anclado a todo el valor.
const matchesPattern = (value: string) => new RegExp(`^(?:${PRODUCT_IMAGE_PATTERN})$`).test(value);

const VALID = [
  "https://cdn.example.com/skins/ak-47.png",
  "http://example.com/a.jpg",
  "/slots/sweet-bonanza.jpg",
  "/slots/gates-of-olympus.jpg?v=2",
];
const INVALID = ["", "   ", "slots/sweet-bonanza.jpg", "//otra-web.com/a.jpg", "/", "/con espacio.jpg", "javascript:alert(1)", "ftp://example.com/a.jpg", "/slots\\a.jpg"];

describe("isProductImage", () => {
  it("acepta URLs completas y rutas de la web", () => {
    for (const value of VALID) expect(isProductImage(value), value).toBe(true);
  });

  it("rechaza lo que no es ni una cosa ni la otra", () => {
    for (const value of INVALID) expect(isProductImage(value), JSON.stringify(value)).toBe(false);
    expect(isProductImage(null)).toBe(false);
    expect(isProductImage("https://example.com/" + "a".repeat(2000))).toBe(false);
  });

  it("el formulario (pattern) acepta y rechaza lo mismo que la API", () => {
    for (const value of VALID) expect(matchesPattern(value), value).toBe(true);
    for (const value of INVALID.filter((v) => v.trim())) expect(matchesPattern(value), JSON.stringify(value)).toBe(false);
  });
});

describe("panelImageSrc", () => {
  it("pide a la web pública las imágenes guardadas como ruta y deja igual las URLs", async () => {
    const { panelImageSrc } = await import("./image");
    expect(panelImageSrc("/slots/sweet-bonanza.jpg")).toMatch(/^https:\/\/[^/]+\/slots\/sweet-bonanza\.jpg$/);
    expect(panelImageSrc("https://cdn.example.com/a.png")).toBe("https://cdn.example.com/a.png");
  });
});
