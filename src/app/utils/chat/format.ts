/** Números como se escriben en español. Módulo puro. */

/** 12350 → «12.350». */
export const fmtInt = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");

/** 287.5 → «287,5»; 1250 → «1.250». Dos decimales como mucho. */
export function fmtNum(value: number): string {
  const [whole, decimals] = (Math.round(value * 100) / 100).toFixed(2).split(".");
  const trimmed = decimals.replace(/0+$/, "");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + (trimmed ? `,${trimmed}` : "");
}

/** Segundos → «4:05» o «1:02:03». */
export function fmtClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const two = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}
