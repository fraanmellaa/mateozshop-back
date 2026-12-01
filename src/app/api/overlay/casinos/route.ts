import { NextResponse } from "next/server";

import { getActiveBonuses } from "@/app/utils/bonuses";

// Casinos y bonos para el overlay giratorio de casinos (mateoz.com/overlay/casinos.html).
// Los mismos que ve España en /bonuses, en el mismo orden. Público, como
// /api/bonuses: sin enlaces de afiliado ni datos internos.
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Cache-Control": "public, s-maxage=60, stale-while-revalidate=120",
};

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

export async function GET() {
  try {
    const bonos = await getActiveBonuses("ES");
    const casinos = bonos.map((b) => ({ casino: b.casino_name, bono: b.offer, logo: b.image }));
    return NextResponse.json({ ok: true, casinos }, { headers: CORS });
  } catch (error) {
    console.error("Error en /api/overlay/casinos:", error);
    return NextResponse.json({ ok: false }, { status: 500, headers: CORS });
  }
}
