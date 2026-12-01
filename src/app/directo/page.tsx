import { requirePanelPage } from "@/app/utils/panel/session";

import DirectoPanel from "./DirectoPanel";

export const dynamic = "force-dynamic";

// Panel del directo: lo que MateoZ y sus mods tocan en directo. Entra el admin
// o un mod activo; cualquier otro acaba en /login. La página no lleva datos ni
// claves dentro: todo lo pide a /api/directo/* con la cookie de sesión.
export default async function DirectoPage() {
  const user = await requirePanelPage();
  return <DirectoPanel yo={{ usuario: user.username, rol: user.role }} />;
}
