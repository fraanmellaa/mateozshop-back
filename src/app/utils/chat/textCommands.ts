import { getActiveBonuses } from "@/app/utils/bonuses";

import type { ChatPlatform } from "./bot";

/**
 * Comandos de texto del bot (!bonos, !barcelona, !tienda, !discord…): cada uno
 * contesta siempre lo mismo, igual en Kick y en Twitch. Los mismos textos salen
 * en los timers (`timers.ts`).
 *
 * Los enlaces de los casinos pasan por la web (mateoz.com/bonos), donde se
 * cuentan los clics. La oferta de cada casino se lee de la tabla de bonos de la
 * web, para que no se desincronice; si no se puede leer, vale la de aquí. Si el
 * casino está desactivado en la web, se manda a la lista de bonos.
 *
 * En Twitch salen igual que en Kick, con sus enlaces: son webs propias
 * (mateoz.com, el Discord, juegoseguro.es) y casinos con licencia española.
 * `send.ts` deja pasar solo esas (`enlacesPropios`); cualquier otra web se
 * sigue quitando en Twitch. Con `CASINOS_EN_TWITCH` en false, en Twitch se
 * vuelve a lo de antes: sin enlaces y sin los comandos de casinos.
 */

/** ¿En Twitch salen los casinos y los enlaces propios, igual que en Kick? */
export const CASINOS_EN_TWITCH = true;

const SITE = "mateoz.com";
const BONOS = `${SITE}/bonos`;

type TextCommand = {
  /** Texto sin enlace (lo que sale en Twitch si `CASINOS_EN_TWITCH` es false). */
  text: string;
  /** Enlace que se añade en Kick con «→». */
  link?: string;
  /** Texto entero para Kick, cuando el enlace va en medio de la frase. */
  kick?: string;
  /** Casino de la tabla de bonos: la oferta se lee de ahí. */
  casino?: { name: string; offer: string };
  /** Habla de casinos (ver `CASINOS_EN_TWITCH`). */
  casinos?: boolean;
};

// El comando dice solo la oferta (quien lo escribe ya sabe de qué casino es);
// el timer le pone el nombre delante (`withName`).
const casino = (name: string, offer: string): TextCommand => ({
  text: `🎰 ${offer}`,
  link: `${BONOS}#${bonusAnchor(name)}`,
  casino: { name, offer },
  casinos: true,
});

export const TEXT_COMMANDS = {
  bonos: {
    text: "🎰 Las mejores ofertas de casinos con licencia en España, todas en un sitio",
    link: BONOS,
    casinos: true,
  },
  barcelona: casino("Casino Barcelona", "30€ sin depósito + bono hasta 200€"),
  granmadrid: casino("Casino Gran Madrid", "30€ sin depósito + bono hasta 200€"),
  betfair: casino("Betfair", "200 tiradas jugando 30€"),
  dazn: casino("DAZNBet", "hasta 150€ + 200€"),
  yocasino: casino("YoCasino", "200€ + 50 tiradas"),
  marathon: casino("Marathonbet", "200€ + 50 giros"),
  betway: casino("Betway", "hasta 150€"),
  tienda: { text: "🛒 Gana puntos viendo el directo y canjéalos por premios", link: SITE },
  extension: {
    text: "🧩 Con la extensión de MateoZ sumas puntos con los que puedes jugar mientras ves el directo y no te pierdes ninguna lluvia",
    link: SITE,
  },
  vip: {
    text: "⭐ Regístrate en un casino desde la web, verifícate y desbloquea los premios VIP",
    kick: `⭐ Regístrate en un casino desde ${BONOS}, verifícate en ${SITE}/verificate y desbloquea los premios VIP`,
    casinos: true,
  },
  discord: { text: "💬 Entra al Discord para no perderte nada", link: "discord.gg/mateoz" },
  horario: { text: "🔴 Directo todos los días a las 15:00" },
  jr: {
    text: "+18. El juego puede crear adicción. Juega con cabeza y pon tus límites",
    kick: "+18. El juego puede crear adicción. Juega con cabeza y pon tus límites · juegoseguro.es",
  },
} satisfies Record<string, TextCommand>;

export type TextCommandKey = keyof typeof TEXT_COMMANDS;

/** Cada palabra del chat y el comando que contesta. */
export const TEXT_COMMAND_ALIASES: Record<string, TextCommandKey> = {
  casino: "bonos",
  casinos: "bonos",
  ofertas: "bonos",
  bonos: "bonos",
  barcelona: "barcelona",
  granmadrid: "granmadrid",
  madrid: "granmadrid",
  betfair: "betfair",
  dazn: "dazn",
  yocasino: "yocasino",
  marathon: "marathon",
  betway: "betway",
  tienda: "tienda",
  shop: "tienda",
  extension: "extension",
  "extensión": "extension",
  vip: "vip",
  discord: "discord",
  horario: "horario",
  jr: "jr",
};

/** ¿Ese comando se puede decir en esa plataforma? */
export function textCommandAllowed(key: TextCommandKey, platform: ChatPlatform): boolean {
  const command: TextCommand = TEXT_COMMANDS[key];
  return platform !== "twitch" || CASINOS_EN_TWITCH || !command.casinos;
}

const HELP_ORDER: TextCommandKey[] = [
  "bonos", "barcelona", "granmadrid", "betfair", "dazn", "yocasino", "marathon", "betway",
  "tienda", "extension", "vip", "discord", "horario", "jr",
];

/** Lo que sale en !comandos de los comandos de texto, en esa plataforma. */
export function textCommandsHelp(platform: ChatPlatform): string {
  return HELP_ORDER.filter((key) => textCommandAllowed(key, platform)).map((key) => `!${key}`).join(" · ");
}

/** Igual que `bonusAnchor` de la web: «Casino Barcelona» → «casino-barcelona». */
export function bonusAnchor(casinoName: string): string {
  return casinoName
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Oferta de cada casino activo en España, por nombre en minúsculas. null si
 * no se ha podido leer (entonces valen los textos de aquí).
 */
export type Offers = Record<string, string> | null;

export type TextOptions = {
  /** Oferta de la tabla de bonos (null: la de aquí). */
  offers?: Offers;
  /** En los casinos, el nombre delante («Casino Barcelona: …»): para los timers. */
  withName?: boolean;
};

/** Texto de un comando para esa plataforma (puro, para probarlo). */
export function textCommandText(key: TextCommandKey, platform: ChatPlatform, options: TextOptions = {}): string {
  const command: TextCommand = TEXT_COMMANDS[key];
  let text = command.text;
  if (command.casino) {
    let offer = command.casino.offer;
    if (options.offers) {
      const stored = options.offers[command.casino.name.toLowerCase()]?.trim();
      // Desactivado en la web: no se anuncia; se manda a la lista de bonos.
      if (!stored) return textCommandText("bonos", platform, options);
      offer = stored;
    }
    text = `🎰 ${options.withName ? `${command.casino.name}: ` : ""}${offer}`;
  }
  if (platform === "twitch" && !CASINOS_EN_TWITCH) return text;
  if (command.kick) return command.kick;
  return command.link ? `${text} → ${command.link}` : text;
}

const OFFERS_TTL_MS = 60_000;
let offersCache: { value: Offers; expiresAt: number } | null = null;

async function loadOffers(): Promise<Offers> {
  if (offersCache && Date.now() < offersCache.expiresAt) return offersCache.value;
  let value: Offers = null;
  try {
    value = {};
    for (const bonus of await getActiveBonuses("ES")) {
      if (bonus.offer?.trim()) value[bonus.casino_name.trim().toLowerCase()] = bonus.offer;
    }
  } catch (error) {
    console.error("[CHAT] no se pudieron leer las ofertas de los bonos:", error);
    value = null;
  }
  offersCache = { value, expiresAt: Date.now() + OFFERS_TTL_MS };
  return value;
}

/**
 * Texto de un comando, con la oferta al día de la tabla de bonos. null si en
 * esa plataforma no se dice. Nunca lanza.
 */
export async function textCommandReply(
  key: TextCommandKey,
  platform: ChatPlatform,
  options: { withName?: boolean } = {}
): Promise<string | null> {
  if (!textCommandAllowed(key, platform)) return null;
  const offers = "casino" in TEXT_COMMANDS[key] ? await loadOffers() : null;
  return textCommandText(key, platform, { ...options, offers });
}
