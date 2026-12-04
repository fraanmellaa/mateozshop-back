import { NextResponse } from "next/server";

import { getMonthlyLeaderboard } from "@/app/utils/economy/leaderboard";
import { adMonth } from "@/app/utils/economy/time";
import { getProducts } from "@/app/utils/products";

// Datos del overlay giratorio del directo (mateoz.com/overlay/rotativo.html).
// Solo devuelve lo que ya es público en la tienda y en la leaderboard: sin
// claves, sin ids de usuario y sin emails. Se puede leer desde otro dominio.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "public, s-maxage=10, stale-while-revalidate=20",
};

// Escaparate VIP de la web (front: VERIFIED_PRIZES en puntos/components/LockedPrize.tsx).
const WEB = "https://mateoz.com";
const VIP_ESCAPARATE = [
  { nombre: "iPhone 18 Pro", imagen: `${WEB}/img/premios/iphone-18-pro.webp`, abre: null },
  { nombre: "PlayStation 5", imagen: `${WEB}/img/premios/ps5.webp`, abre: null },
  { nombre: "Apple Watch", imagen: `${WEB}/img/premios/apple-watch.webp?v=2`, abre: null },
];

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET() {
  try {
    const now = Math.floor(Date.now() / 1000);
    const [products, board] = await Promise.all([getProducts(), getMonthlyLeaderboard(adMonth())]);

    // Pujas en marcha ahora mismo (las que acaban antes, primero).
    const pujas = products
      .filter(
        (p) =>
          (p.auction_status === "in_progress" || p.auction_status === "finalizing") &&
          p.auction_ends_at !== null &&
          p.auction_ends_at > now
      )
      .sort((a, b) => (a.auction_ends_at ?? 0) - (b.auction_ends_at ?? 0))
      .map((p) => ({
        nombre: p.name,
        imagen: p.image,
        vip: p.currency === "vip",
        puja: p.current_bid,
        ganando: p.current_bidder_name,
        minima: p.min_next_bid,
        cierra: p.auction_ends_at,
      }));

    // Premios VIP del mes (los que hay en la tienda, abiertos o por abrir).
    const vipReales = products
      .filter((p) => p.currency === "vip")
      .map((p) => ({ nombre: p.name, imagen: p.image, abre: p.opens_at }));
    // Si aún no hay premios VIP creados en el panel, el mismo escaparate que
    // enseña mateoz.com/verificate, para que el overlay no se quede sin ellos.
    const vip = vipReales.length > 0 ? vipReales : VIP_ESCAPARATE;

    // Sin pujas en marcha (p. ej. al empezar el mes), premios por los que ya se
    // puede pujar: los de más valor primero, para que el overlay no quede vacío.
    const premios = products
      .filter((p) => p.currency !== "vip" && p.open && p.stock > 0 && p.auction_status === "waiting")
      .sort((a, b) => b.min_next_bid - a.min_next_bid)
      .slice(0, 3)
      .map((p) => ({ nombre: p.name, imagen: p.image, desde: p.min_next_bid }));

    const top = board.entries.slice(0, 3).map((e) => ({
      puesto: e.position,
      usuario: e.username,
      puntos: e.points,
    }));

    return NextResponse.json({ ok: true, ahora: now, pujas, premios, vip, top }, { headers: CORS });
  } catch (error) {
    console.error("Error en /api/overlay/rotativo:", error);
    return NextResponse.json({ ok: false }, { status: 500, headers: CORS });
  }
}
