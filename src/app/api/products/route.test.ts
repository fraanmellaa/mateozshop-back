import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => ({ products: 0, settle: 0 }));
vi.mock("@/app/utils/products", () => ({ getProducts: async () => (calls.products++, [{ id: 1 }]) }));
vi.mock("@/app/utils/auctions/process", () => ({ settleDueAuctionsNow: async () => void calls.settle++ }));

const { GET } = await import("./route");

describe("GET /api/products", () => {
  it("muchas visitas a la vez = una sola lectura de la base de datos (caché de 5 s)", async () => {
    const responses = await Promise.all(
      Array.from({ length: 50 }, () => GET(new NextRequest("http://localhost/api/products")))
    );
    for (const response of responses) expect((await response.json()).result).toEqual([{ id: 1 }]);
    expect(calls.products).toBe(1);
    expect(calls.settle).toBe(1);
  });
});
