import { getGiveawayById } from "@/app/utils/giveaways";
import { NextRequest, NextResponse } from "next/server";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const resolvedParams = await params;
  const id = resolvedParams.id;

  // Solo dígitos y dentro de un int de Postgres: «12abc» o un número enorme no llegan a la base de datos.
  const giveawayId = /^\d{1,10}$/.test(id) ? Number(id) : NaN;
  if (!Number.isSafeInteger(giveawayId) || giveawayId <= 0 || giveawayId > 2_147_483_647) {
    return NextResponse.json(
      {
        success: false,
        error: "INVALID_GIVEAWAY_ID",
      },
      {
        status: 400,
      }
    );
  }

  let giveaway;
  try {
    giveaway = await getGiveawayById(giveawayId);
  } catch (error) {
    console.error("Error fetching giveaway:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }

  if (!giveaway)
    return NextResponse.json(
      {
        success: false,
        error: "GIVEAWAY_NOT_FOUND",
      },
      {
        status: 404,
      }
    );

  return NextResponse.json(
    {
      success: true,
      result: giveaway,
    },
    {
      status: 200,
    }
  );
}
