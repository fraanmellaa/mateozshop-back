import { NextResponse } from "next/server";

import { getLiveStatus } from "@/app/utils/kick/live";

export async function GET() {
  try {
    return NextResponse.json({
      success: true,
      result: await getLiveStatus(),
    });
  } catch (error) {
    console.error("Error loading Kick live status:", error);
    return NextResponse.json({ success: false, error: "INTERNAL_SERVER_ERROR" }, { status: 500 });
  }
}
