import { describe, expect, it } from "vitest";

import { nextVipOpensAt, vipWindow, vipWindowOpen } from "./schema";

// Las mismas fechas que migrations/tests/0073_vip_ultimas_48h.test.ts: el JS
// tiene que dar lo mismo que vip_window_opens_at.
const utc = (y: number, m: number, d: number, h = 0, min = 0) => Date.UTC(y, m - 1, d, h, min) / 1000;

describe("vipWindow · últimas 48 h de la temporada (hora de Andorra)", () => {
  it("diciembre de 2026: del 30/12 00:00 de Andorra (29/12 23:00 UTC) al 1/1 00:00", () => {
    const window = { opensAt: utc(2026, 12, 29, 23), closesAt: utc(2026, 12, 31, 23) };
    expect(vipWindow(utc(2026, 12, 1, 12))).toEqual(window);
    expect(vipWindow(utc(2026, 12, 31, 22, 59))).toEqual(window);
    expect(vipWindowOpen(window.opensAt - 1)).toBe(false);
    expect(vipWindowOpen(window.opensAt)).toBe(true);
    expect(vipWindowOpen(window.closesAt - 1)).toBe(true);
    expect(vipWindowOpen(window.closesAt)).toBe(false);
    // 1/1/2027 00:00 de Andorra ya es enero.
    expect(vipWindow(window.closesAt)).toEqual({ opensAt: utc(2027, 1, 29, 23), closesAt: utc(2027, 1, 31, 23) });
  });

  it("meses de 30 y 31 días, febrero y bisiesto", () => {
    expect(vipWindow(utc(2026, 11, 5)).opensAt).toBe(utc(2026, 11, 28, 23));
    expect(vipWindow(utc(2026, 7, 5)).opensAt).toBe(utc(2026, 7, 29, 22));
    expect(vipWindow(utc(2026, 6, 5)).opensAt).toBe(utc(2026, 6, 28, 22));
    expect(vipWindow(utc(2027, 2, 5))).toEqual({ opensAt: utc(2027, 2, 26, 23), closesAt: utc(2027, 2, 28, 23) });
    expect(vipWindow(utc(2028, 2, 5)).opensAt).toBe(utc(2028, 2, 27, 23));
  });

  it("cambio de hora de marzo y octubre", () => {
    expect(vipWindow(utc(2026, 10, 10)).opensAt).toBe(utc(2026, 10, 29, 23));
    expect(vipWindow(utc(2027, 3, 5)).opensAt).toBe(utc(2027, 3, 29, 22));
    // El cambio cae dentro de la ventana: 49 h en octubre de 2027, 47 h en marzo de 2025.
    expect(vipWindow(utc(2027, 10, 5))).toEqual({ opensAt: utc(2027, 10, 29, 22), closesAt: utc(2027, 10, 31, 23) });
    expect(vipWindow(utc(2025, 3, 5))).toEqual({ opensAt: utc(2025, 3, 29, 23), closesAt: utc(2025, 3, 31, 22) });
  });

  it("nextVipOpensAt: la de este mes si no ha llegado; si ya empezó, la del siguiente", () => {
    expect(nextVipOpensAt(utc(2026, 12, 26, 12))).toBe(utc(2026, 12, 29, 23));
    expect(nextVipOpensAt(utc(2026, 12, 30, 12))).toBe(utc(2027, 1, 29, 23));
    expect(nextVipOpensAt(utc(2027, 1, 30, 12))).toBe(utc(2027, 2, 26, 23));
  });
});
