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

/** Parece una web (stake.com, discord.gg/x…): con eso no se nombra a nadie en el chat. */
const DOMAIN = /[\p{L}\p{N}-]+\.(?:com|net|org|io|gg|es|bet|casino|tv|xyz|me|co|app|link|ly|win|vip|club|site|online|top|eu|uk|info|pro|live|fun)(?![\p{L}\p{N}])/iu;

/**
 * Nombre de usuario para escribirlo en el chat. Es el nombre visible de
 * Discord, que cada uno pone a su gusto: se quitan símbolos raros, se acorta, y
 * si parece una web (publicidad) se cambia por «alguien».
 */
export function chatName(name: string | null | undefined): string {
  const raw = String(name ?? "");
  if (DOMAIN.test(raw)) return "alguien";
  const clean = raw
    .replace(/[^\p{L}\p{N}_ .-]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 25)
    .trim();
  if (!clean || DOMAIN.test(clean)) return "alguien";
  return clean;
}
