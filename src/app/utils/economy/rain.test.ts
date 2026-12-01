import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ rpc: null as unknown, events: [] as unknown[] }));
vi.mock("@/lib/supabase/admin", () => ({
  getSupabaseAdmin: () => ({ rpc: async () => ({ data: state.rpc, error: null }) }),
}));
vi.mock("@/app/utils/streamEvents", () => ({
  addStreamEvent: async (...args: unknown[]) => void state.events.push(args),
}));
vi.mock("./settings", () => ({
  getEconomySettings: async () => ({ streamPoints: { dailyCap: 2000, windowMinutes: 10 } }),
}));
vi.mock("./monthly", () => ({ isResetBlocking: async () => false }));

import { grantStreamPoints } from "./rain";

const grant = (allowOffline?: boolean) =>
  grantStreamPoints({ points: 50, issuer: { platform: "streamdeck", id: "streamdeck" }, allowOffline });

describe("grantStreamPoints: aviso al bot de Discord", () => {
  beforeEach(() => {
    state.events = [];
  });

  it("en directo avisa al bot", async () => {
    state.rpc = { ok: true, points: 50, recipients: 12, left: 1950, kind: "lluvia", live: true };
    const result = await grant();
    expect(result).toMatchObject({ ok: true, live: true, recipients: 12 });
    expect(state.events).toEqual([["lluvia", { puntos: 50, tipo: "lluvia", personas: 12 }]]);
  });

  it("sin directo y sin nadie que cobre, no avisa al bot (como en el chat)", async () => {
    state.rpc = { ok: true, points: 50, recipients: 0, left: 2000, kind: "lluvia", live: false };
    const result = await grant(true);
    expect(result).toMatchObject({ ok: true, live: false, recipients: 0 });
    expect(state.events).toEqual([]);
  });
});
