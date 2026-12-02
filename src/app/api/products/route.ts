import { NextRequest, NextResponse } from "next/server";

import { settleDueAuctionsNow } from "@/app/utils/auctions/process";
import { shortCache } from "@/app/utils/overlays";
import { getProducts } from "@/app/utils/products";

// Lectura pública de la tienda: la piden todas las visitas. Se comparte 5 s
// (las pujas se cierran aquí también, así que no más: una puja que acaba no
// tarda en verse). Pujar y comprar leen siempre la base de datos.
const CACHE_MS = 5000;
const load = {
  live: shortCache(async () => {
    await settleDueAuctionsNow();
    return getProducts({ includeArchived: false });
  }, CACHE_MS),
  archived: shortCache(async () => {
    await settleDueAuctionsNow();
    return getProducts({ includeArchived: true });
  }, CACHE_MS),
};

export async function GET(request: NextRequest) {
  const includeArchived =
    request.nextUrl.searchParams.get("includeArchivedAuctions") === "1";

  try {
    // Las pujas que ya han terminado se cierran aquí, sin esperar al cron.
    const products = await (includeArchived ? load.archived : load.live)();
    return NextResponse.json({ success: true, result: products }, { status: 200 });
  } catch (error) {
    console.error("Error fetching products:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
