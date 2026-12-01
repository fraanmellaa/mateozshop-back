import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

import { ADMIN_COOKIE, type PanelUser, verifyPanelToken } from "@/app/utils/auth";

import { isModActive } from "./mods";

/**
 * Sesión del panel del directo: el admin o un mod activo. El token solo dice
 * quién era al entrar; que un mod siga activo se comprueba aquí, contra la base
 * de datos, en cada petición.
 */
export async function panelUserFromToken(token: string | undefined): Promise<PanelUser | null> {
  const user = await verifyPanelToken(token);
  if (!user) return null;
  if (user.role === "mod" && !(await isModActive(user.modId, user.username))) return null;
  return user;
}

/** Para los handlers de /api/directo: quien hace la petición, o null (→ 401). */
export function getPanelUser(request: NextRequest): Promise<PanelUser | null> {
  return panelUserFromToken(request.cookies.get(ADMIN_COOKIE)?.value);
}

/** Para la página /directo: sin sesión válida (o mod desactivado), a /login. */
export async function requirePanelPage(): Promise<PanelUser> {
  const user = await panelUserFromToken((await cookies()).get(ADMIN_COOKIE)?.value);
  if (!user) redirect("/login");
  return user;
}
