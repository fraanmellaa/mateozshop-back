/**
 * PostgREST responde 416 / PGRST103 («Requested range not satisfiable») cuando
 * se pide una página más allá del final. Para una lista paginada eso es una
 * página vacía, no un error.
 */
export function isPastLastPage(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "PGRST103";
}
