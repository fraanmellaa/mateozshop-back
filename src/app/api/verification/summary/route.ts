import { NextResponse } from "next/server";

import { VipUnavailableError } from "@/app/utils/points/vip";
import { getShopSettings } from "@/app/utils/shop/settings";
import { nextVipOpensAt } from "@/app/utils/shop/schema";
import { getProducts } from "@/app/utils/products";
import { countVerifiedUsers } from "@/app/utils/verification";

// Datos públicos de la página de verificación: cuántas cuentas hay verificadas,
// los puntos VIP por minuto de cada tramo y cuándo se abren las pujas VIP. Los
// premios VIP se abren todos a la vez en las últimas 48 h de la temporada
// (migración 0073): `vip_open` dice si alguno se puede pujar ya y, si no,
// `vip_opens_at` es el inicio de la próxima ventana (la de este mes o, si ya
// empezó, la del siguiente), aunque aún no haya premios VIP creados.
export async function GET() {
  try {
    const settings = await getShopSettings();
    let verified = 0;
    let available = true;
    try {
      verified = await countVerifiedUsers();
    } catch (error) {
      if (!(error instanceof VipUnavailableError)) throw error;
      available = false; // falta la migración 0032
    }

    const vipProducts = (await getProducts().catch(() => [])).filter(
      (product) => product.currency === "vip" && product.stock > 0
    );
    const open = vipProducts.some((product) => product.open);
    return NextResponse.json({
      success: true,
      data: {
        available,
        verified,
        rates: [settings.vipPointsPerMinute, settings.vipPointsPerMinuteTwo, settings.vipPointsPerMinuteThree],
        vip_open: open,
        vip_opens_at: open ? null : nextVipOpensAt(),
      },
    });
  } catch (error) {
    console.error("Error reading verification summary:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
