/** País que se asume cuando no se conoce el del visitante. */
export const DEFAULT_COUNTRY = "ES";

/**
 * «Resto del mundo»: se guarda en `countries` como un país más (ZZ es un
 * código que la ISO deja libre, así que nunca será el de un visitante). Un
 * casino con esta marca sale en los países que no tienen ningún casino propio
 * en el panel, salvo España y los de `REST_OF_WORLD_EXCLUDED`.
 */
export const REST_OF_WORLD = "ZZ";

/**
 * Mercados regulados donde las marcas internacionales no tienen licencia: no
 * ven los casinos de «Resto del mundo». Solo ven casinos que tengan puesto su
 * país a mano. España tampoco los ve nunca (va aparte, en el código).
 */
export const REST_OF_WORLD_EXCLUDED: readonly string[] = [
  "AD", "GB", "US", "CA", "FR", "IT", "DE", "NL", "BE", "PT", "BR", "DK", "SE", "AU",
];

/**
 * Zonas rápidas del panel de Bonos: cada una añade sus países de golpe. El
 * casino solo sale en los países que tenga puestos (nada está fijo en código).
 * Sirven también de filtro de la lista.
 */
export const COUNTRY_GROUPS: { label: string; codes: string[] }[] = [
  { label: "España", codes: ["ES"] },
  { label: "Andorra", codes: ["AD"] },
  { label: "Argentina", codes: ["AR"] },
  { label: "Perú", codes: ["PE"] },
  { label: "Chile", codes: ["CL"] },
  { label: "Colombia", codes: ["CO"] },
  { label: "México", codes: ["MX"] },
  {
    label: "Latinoamérica",
    codes: ["AR", "BO", "BR", "CL", "CO", "CR", "CU", "DO", "EC", "SV", "GT", "HN", "MX", "NI", "PA", "PY", "PE", "PR", "UY", "VE"],
  },
  { label: "Resto del mundo", codes: [REST_OF_WORLD] },
];

const COUNTRY_NAMES: Record<string, string> = {
  ES: "España",
  AD: "Andorra",
  PT: "Portugal",
  FR: "Francia",
  MX: "México",
  AR: "Argentina",
  CL: "Chile",
  CO: "Colombia",
  PE: "Perú",
  [REST_OF_WORLD]: "Resto del mundo",
};

/** "ES, AD, MX" -> "España, Andorra, México"; los grupos completos se nombran juntos. */
export function countriesText(codes: string[]): string {
  const rest = new Set(codes);
  const parts: string[] = [];
  for (const group of COUNTRY_GROUPS) {
    if (group.codes.length > 1 && group.codes.every((code) => rest.has(code))) {
      parts.push(group.label);
      group.codes.forEach((code) => rest.delete(code));
    }
  }
  for (const code of codes) if (rest.has(code)) parts.push(COUNTRY_NAMES[code] ?? code);
  return parts.join(", ");
}

type CountryRule = { countries: string[]; blocked_countries: string[] };

/**
 * ¿El casino sale en España? La verificación, su depósito mínimo y el embudo
 * del panel de Verificaciones solo cuentan con estos: los de otros países
 * pueden llamarse igual (Betway, Betinia) y no entran.
 */
export function isSpainBonus(bonus: CountryRule): boolean {
  return bonus.countries.includes(DEFAULT_COUNTRY) && !bonus.blocked_countries.includes(DEFAULT_COUNTRY);
}

/**
 * Función única de visibilidad: qué casinos ve un país, en el orden recibido.
 *
 *  1. Los activos que tienen puesto ese país (y no lo tienen bloqueado).
 *  2. Si no hay ninguno, los de «Resto del mundo», salvo en España y en los
 *     mercados de `REST_OF_WORLD_EXCLUDED`, que entonces no ven nada.
 *
 * Sin país (o con uno que no existe) se trata como España.
 */
export function bonusesForCountry<T extends CountryRule & { is_active: boolean }>(
  bonuses: T[],
  country: string | null | undefined
): T[] {
  const asked = country?.trim().toUpperCase() || DEFAULT_COUNTRY;
  const code = asked === REST_OF_WORLD ? DEFAULT_COUNTRY : asked;

  const allowed = bonuses.filter((bonus) => bonus.is_active && !bonus.blocked_countries.includes(code));
  const own = allowed.filter((bonus) => bonus.countries.includes(code));
  if (own.length > 0 || code === DEFAULT_COUNTRY || REST_OF_WORLD_EXCLUDED.includes(code)) return own;
  return allowed.filter((bonus) => bonus.countries.includes(REST_OF_WORLD));
}
