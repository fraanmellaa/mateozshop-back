import { NextResponse } from "next/server";

import { getLivePlatforms } from "@/app/utils/live/status";

// Estado del directo en Kick y en Twitch (lo consume el front con su bearer).
export async function GET() {
  try {
    return NextResponse.json({ success: true, result: await getLivePlatforms() });
  } catch (error) {
    console.error("Error loading live status:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
