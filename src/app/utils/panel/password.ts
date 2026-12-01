import { randomBytes, scrypt, timingSafeEqual } from "crypto";

/**
 * Contraseñas de los mods. Nunca se guardan en claro: se guarda un hash scrypt
 * con sal propia de cada contraseña (scrypt es de la misma familia que bcrypt y
 * argon2: lento a propósito y caro en memoria, y viene con Node, sin
 * dependencias). Formato: `scrypt$N$r$p$sal$hash` (sal y hash en base64url).
 */
const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 64;

export { MOD_PASSWORD_MAX, MOD_PASSWORD_MIN } from "./password-rules";

function derive(password: string, salt: Buffer, n: number, r: number, p: number, length: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, length, { N: n, r, p, maxmem: 64 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key)
    );
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, N, R, P, KEY_LENGTH);
  return ["scrypt", N, R, P, salt.toString("base64url"), key.toString("base64url")].join("$");
}

/** true si la contraseña es la del hash. Un hash con otro formato nunca vale. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const parts = String(stored ?? "").split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [n, r, p] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  if (![n, r, p].every((value) => Number.isInteger(value) && value > 0) || n > 1 << 20) return false;
  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (salt.length < 8 || expected.length < 16) return false;
    const key = await derive(password, salt, n, r, p, expected.length);
    return timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

/**
 * Hash de relleno: cuando el usuario no existe se verifica contra este, para
 * que el login tarde lo mismo exista o no el mod.
 */
let dummy: Promise<string> | null = null;
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(randomBytes(24).toString("base64url"));
  return dummy;
}
