import { clientIpFromHeaders, recordUserIp } from "@/app/utils/orders/duplicates";
import { createUser, toPublicUser } from "@/app/utils/users";
import { defaultDiscordAvatar, storedEmail } from "@/app/utils/users/register";

import { after, NextRequest, NextResponse } from "next/server";

import { z } from "zod";

// Lo que manda el login con Discord del front. Discord no siempre da email
// (cuentas sin email verificado) ni avatar, y el nombre visible puede venir
// vacío: nada de eso debe impedir entrar.
const bodySchema = z.object({
  name: z.string().trim().max(100).nullish(),
  discord_id: z.string().regex(/^\d{5,25}$/),
  email: z.string().trim().max(320).nullish(),
  avatar: z.string().trim().max(2000).nullish(),
  adult_confirmed: z.boolean().optional(),
  terms_accepted: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    // Qué campos fallan, sin sus valores (son datos personales).
    console.warn("[REGISTER] petición no válida:", parsed.error.issues.map((i) => `${i.path.join(".")}:${i.code}`).join(", "));
    return NextResponse.json(
      {
        success: false,
        error: "INVALID_REQUEST_BODY",
        details: z.flattenError(parsed.error),
      },
      { status: 400 }
    );
  }

  const body = parsed.data;

  try {
    const user = await createUser({
      name: body.name || `user_${body.discord_id.slice(-6)}`,
      user_id: body.discord_id,
      profile_picture: body.avatar || defaultDiscordAvatar(body.discord_id),
      email: storedEmail(body.email, body.discord_id),
      adult_confirmed: body.adult_confirmed,
      terms_accepted: body.terms_accepted,
    });

    if (!user) {
      return NextResponse.json(
        { success: false, error: "INTERNAL_SERVER_ERROR" },
        { status: 500 }
      );
    }

    // IP con la que entra (la reenvía la web): solo para avisar en el panel de
    // posibles cuentas repetidas. En segundo plano; nunca frena el login.
    const clientIp = clientIpFromHeaders(request.headers);
    if (clientIp) after(() => recordUserIp(Number(user.id), clientIp));

    return NextResponse.json({ success: true, data: toPublicUser(user) });
  } catch (error) {
    if (error instanceof Error && error.message === "ADULT_CONFIRMATION_REQUIRED") {
      return NextResponse.json(
        { success: false, error: "ADULT_CONFIRMATION_REQUIRED" },
        { status: 400 }
      );
    }

    if (error instanceof Error && error.message === "EMAIL_ALREADY_REGISTERED") {
      return NextResponse.json(
        { success: false, error: "EMAIL_ALREADY_REGISTERED" },
        { status: 409 }
      );
    }

    console.error("Error registering user:", error);
    return NextResponse.json(
      { success: false, error: "INTERNAL_SERVER_ERROR" },
      { status: 500 }
    );
  }
}
