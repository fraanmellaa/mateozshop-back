import { beforeEach, describe, expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

const BASE = `
CREATE TABLE users (id integer PRIMARY KEY, username text);
CREATE TABLE verification_requests (id bigint PRIMARY KEY, user_id integer, status text);
INSERT INTO users VALUES (1, 'ana'), (2, 'pepe');
INSERT INTO verification_requests VALUES (10, 1, 'rejected');
`;

describe("0064 chat de verificación", () => {
  let db: ReturnType<typeof memoryDb>;

  beforeEach(async () => {
    db = memoryDb();
    await db.exec(BASE);
    await db.exec(migration("0064_chat_verificacion.sql"));
  });

  const post = (user: number, author: string, body: string, gap = 2) =>
    db.query<{ m: { id: number; body: string } }>(
      `SELECT verification_chat_post($1, $2, $3, $4, NULL, $5) AS m`,
      [user, author, author === "mod" ? "mateoz" : null, body, gap]
    );
  const inbox = async (status: string | null = "open") =>
    (await db.query<{ i: Array<Record<string, unknown>> }>(`SELECT verification_chat_inbox($1) AS i`, [status])).rows[0].i;

  it("crea la conversación con el primer mensaje y la bandeja cuenta los no leídos del usuario", async () => {
    await post(1, "system", "Tu captura de Betfair se ha rechazado: no se lee bien");
    await post(1, "user", "  Ahí va otra vez  ");
    const [chat] = await inbox();
    expect(chat).toMatchObject({ user_id: 1, username: "ana", unread: 1, last_author: "user", last_body: "Ahí va otra vez" });
  });

  it("al contestar el equipo, ya no hay no leídos", async () => {
    await post(1, "user", "Hola");
    await post(1, "mod", "Ahora lo miro");
    expect((await inbox())[0]).toMatchObject({ unread: 0, last_author: "mod" });
  });

  it("anti-spam: el usuario no puede escribir dos veces seguidas en menos de 2 s; el equipo sí", async () => {
    await post(1, "user", "uno");
    await expect(post(1, "user", "dos")).rejects.toThrow(/TOO_FAST/);
    await post(1, "mod", "a");
    await post(1, "mod", "b");
    await post(1, "user", "tres", 0);
  });

  it("cerrada no sale en la bandeja de abiertas; si el usuario vuelve a escribir, se reabre", async () => {
    await post(2, "user", "hola");
    await db.exec(`UPDATE verification_chats SET status = 'closed' WHERE user_id = 2`);
    expect(await inbox()).toEqual([]);
    await post(2, "user", "otra cosa", 0);
    expect((await inbox()).map((c) => c.user_id)).toEqual([2]);
  });

  it("no acepta mensajes vacíos ni de más de 800 caracteres", async () => {
    await expect(post(1, "user", "   ")).rejects.toThrow(/INVALID_REQUEST/);
    await expect(post(1, "user", "x".repeat(801), 0)).rejects.toThrow();
  });
});
