import { NextResponse } from "next/server";

import { SLOT_MESSAGES, SlotError } from "@/app/utils/slots";

export function slotFail(error: unknown, context: string) {
  if (error instanceof SlotError) {
    return NextResponse.json(
      { success: false, code: error.code, error: SLOT_MESSAGES[error.code] ?? error.code },
      { status: error.status }
    );
  }
  console.error(`${context}:`, error);
  return NextResponse.json({ success: false, error: "Error interno del servidor" }, { status: 500 });
}
