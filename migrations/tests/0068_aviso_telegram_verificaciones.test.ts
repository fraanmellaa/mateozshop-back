import { expect, it } from "vitest";

import { memoryDb, migration } from "./helpers";

it("0068: las verificaciones que ya había quedan avisadas y las nuevas no", async () => {
  const db = memoryDb();
  await db.exec(`
    CREATE TABLE verification_requests (id integer PRIMARY KEY, status text);
    INSERT INTO verification_requests VALUES (1, 'pending'), (2, 'approved');
  `);
  await db.exec(migration("0068_aviso_telegram_verificaciones.sql"));
  await db.exec(migration("0068_aviso_telegram_verificaciones.sql"));
  await db.exec(`INSERT INTO verification_requests (id, status) VALUES (3, 'pending')`);

  const { rows } = await db.query<{ id: number; telegram_avisado: boolean }>(
    `SELECT id, telegram_avisado FROM verification_requests ORDER BY id`
  );
  expect(rows).toEqual([
    { id: 1, telegram_avisado: true },
    { id: 2, telegram_avisado: true },
    { id: 3, telegram_avisado: false },
  ]);
});
