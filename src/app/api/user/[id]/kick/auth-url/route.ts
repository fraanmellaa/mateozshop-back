import { NextRequest, NextResponse } from "next/server";

import { createKickAuthUrl } from "@/app/utils/kick/oauth";
import { getUserByDiscordId } from "@/app/utils/users";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: discordId } = await params;

  try {
    return await buildAuthUrl(discordId);
  } catch (error) {
    console.error("Error creating Kick auth URL:", error);
    return NextResponse.json(
      { success: false, error: "INTERNAL_SERVER_ERROR" },
      { status: 500 }
    );
  }
}

async function buildAuthUrl(discordId: string) {
  const user = await getUserByDiscordId(discordId);
  if (!user) {
    return NextResponse.json(
      { success: false, error: "USER_NOT_FOUND" },
      { status: 404 }
    );
  }

  if (user.kick_id) {
    return NextResponse.json(
      { success: false, error: "KICK_ALREADY_LINKED" },
      { status: 409 }
    );
  }

  return NextResponse.json({
    success: true,
    data: { auth_url: await createKickAuthUrl(discordId) },
  });
}
