import { describe, expect, it } from "vitest";

import { GameError } from "./errors";
import { gameErrorResponse } from "./http";

describe("errores de los juegos", () => {
  it("si la base de datos no contesta a tiempo: 503 con un mensaje claro", async () => {
    const error = new Error("crash_tick failed: AbortError: The operation was aborted due to timeout");
    const response = gameErrorResponse(error, "extension");
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false, error: "SERVER_BUSY", mensaje: expect.stringMatching(/lento/) });
  });

  it("los errores conocidos llevan su mensaje en español", async () => {
    const response = gameErrorResponse(new GameError("BETS_CLOSED", 409), "extension");
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "BETS_CLOSED", mensaje: expect.stringMatching(/cerradas/) });
  });
});
