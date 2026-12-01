/**
 * Supabase de mentira para los tests: tablas en memoria y funciones (`rpc`) que
 * pone cada test. Solo entiende lo que usan los módulos que se prueban con él
 * (select / eq / order / limit / update / insert). Nunca toca la base de datos real.
 */
type Row = Record<string, unknown>;
type Result = { data: unknown; error: { code?: string; message: string } | null };

export type FakeSupabase = ReturnType<typeof createFakeSupabase>;

export function createFakeSupabase() {
  const tables: Record<string, Row[]> = {};
  const rpcs: Record<string, (args: Row) => unknown> = {};
  const calls: Array<{ fn: string; args: Row }> = [];

  function from(table: string) {
    const filters: Array<[string, unknown]> = [];
    let patch: Row | null = null;
    let inserted: Row | null = null;
    let single = false;
    let max = Infinity;

    const run = (): Result => {
      const rows = tables[table];
      if (!rows) return { data: null, error: { code: "PGRST205", message: `Could not find the table 'public.${table}'` } };
      if (inserted) {
        const row = { id: rows.length + 1, ...inserted };
        rows.push(row);
        return { data: single ? row : [row], error: null };
      }
      const matched = rows.filter((row) => filters.every(([column, value]) => row[column] === value));
      if (patch) matched.forEach((row) => Object.assign(row, patch));
      const out = matched.slice(0, max);
      return { data: single ? (out[0] ?? null) : out, error: null };
    };

    const builder = {
      select: () => builder,
      order: () => builder,
      eq: (column: string, value: unknown) => (filters.push([column, value]), builder),
      limit: (count: number) => ((max = count), builder),
      update: (values: Row) => ((patch = values), builder),
      insert: (values: Row) => ((inserted = values), builder),
      single: () => ((single = true), builder),
      maybeSingle: () => ((single = true), builder),
      then: (resolve: (result: Result) => unknown, reject?: (error: unknown) => unknown) =>
        Promise.resolve().then(run).then(resolve, reject),
    };
    return builder;
  }

  async function rpc(fn: string, args: Row = {}): Promise<Result> {
    calls.push({ fn, args });
    const handler = rpcs[fn];
    if (!handler) return { data: null, error: { code: "PGRST202", message: `Could not find the function public.${fn}` } };
    return { data: handler(args), error: null };
  }

  return { tables, rpcs, calls, client: { from, rpc } };
}
