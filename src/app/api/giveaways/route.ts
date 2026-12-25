import { getGiveaways } from "@/app/utils/giveaways";
import { shortCache } from "@/app/utils/overlays";
import { NextResponse } from "next/server";

// La lista lee las entradas y el ganador de cada sorteo: es de las rutas más
// lentas. Varias visitas seguidas comparten la misma lectura durante 3 s.
const load = shortCache(getGiveaways, 3000);

export async function GET() {
  try {
    const giveaways = await load();
    return NextResponse.json(
      {
        success: true,
        result: giveaways ?? [],
      },
      {
        status: 200,
      }
    );
  } catch (error) {
    console.error("Error fetching giveaways:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
