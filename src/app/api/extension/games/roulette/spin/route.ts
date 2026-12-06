import { NextRequest } from "next/server";

import { playRouletteSpin } from "@/app/utils/games/engine";
import { gameRoute, rouletteBody } from "@/app/utils/games/http";

// Una tirada de ruleta con todas las fichas: el número sale en el servidor.
export function POST(request: NextRequest) {
  return gameRoute(request, "extension", { schema: rouletteBody }, ({ userId, body }) =>
    playRouletteSpin(userId, body)
  );
}
