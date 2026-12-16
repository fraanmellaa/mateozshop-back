import { expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

it("0067: los pedidos que ya había quedan avisados y los nuevos no", async () => {
  const db = memoryDb();
  await db.exec(`
    CREATE TABLE orders (id integer PRIMARY KEY, status integer);
    INSERT INTO orders VALUES (1, 0), (2, 1);
  `);
  await db.exec(migration("0067_aviso_telegram_premios.sql"));
  // Se puede aplicar dos veces.
  await db.exec(migration("0067_aviso_telegram_premios.sql"));
  await db.exec(`INSERT INTO orders (id, status) VALUES (3, 0)`);

  const { rows } = await db.query<{ id: number; telegram_avisado: boolean }>(
    `SELECT id, telegram_avisado FROM orders ORDER BY id`
  );
  expect(rows).toEqual([
    { id: 1, telegram_avisado: true },
    { id: 2, telegram_avisado: true },
    { id: 3, telegram_avisado: false },
  ]);
});
