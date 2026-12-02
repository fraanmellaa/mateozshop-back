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

// Siempre con https:// delante: así el enlace es clicable en Kick y en Twitch.
const SITE = "https://mateoz.com";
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
  /** Empieza mencionando a quien lo escribe («@ana …»). */
  mention?: boolean;
  /** Solo en esa plataforma (en la otra no contesta). */
  only?: ChatPlatform;
  /** Texto que se calcula al momento (la hora). */
  now?: () => string;
};

/** «En España son las 15:07». */
export function spainTimeText(date = new Date()): string {
  const time = new Intl.DateTimeFormat("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  return `En España son las ${time}`;
}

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
  discord: { text: "💬 Entra al Discord para no perderte nada", link: "https://discord.gg/mateoz" },
  horario: { text: "🔴 Directo todos los días a las 15:00" },
  jr: {
    text: "+18. El juego puede crear adicción. Juega con cabeza y pon tus límites",
    kick: "+18. El juego puede crear adicción. Juega con cabeza y pon tus límites · https://juegoseguro.es",
  },

  // ───── los que había en StreamElements (Twitch), ahora en los dos chats ─────
  ig: { text: "🐡 Principal: https://www.instagram.com/mateozfn/ 🎰 Slots: https://www.instagram.com/mateozslots/" },
  redes: {
    text: "Youtube 🎥 https://m.youtube.com/c/MateoZFN | Twitter 🕊️ https://twitter.com/MateoZFN | Instagram 📷 https://www.instagram.com/mateozfn/ | TikTok 🎶 https://vm.tiktok.com/ZMRR96sTo/",
  },
  youtube: { text: "Este es mi canal de Youtube https://www.youtube.com/c/MateoZfn", mention: true },
  twitter: { text: "https://twitter.com/MateoZFN", mention: true },
  kick: { text: "https://kick.com/mateoz", mention: true },
  sub: {
    text: "Te puedes suscribir gratis con Prime (!prime) o con una suscripción de nivel 1 (4€) https://www.twitch.tv/products/mateoz",
    mention: true,
    only: "twitch",
  },
  prime: { text: "Suscríbete GRATIS con Twitch PRIME a través de este enlace https://twitch.amazon.com/tp ✨", mention: true, only: "twitch" },
  submovil: {
    text: "⭐ Si estás desde el móvil puedes suscribirte a través de este enlace: https://www.twitch.tv/subs/mateoz 🎁",
    mention: true,
    only: "twitch",
  },
  ventajas: {
    text: "No ver anuncios, emoticonos exclusivos, mayor porcentaje de puntos del canal, te leerá antes, poder comentar en el modo solo subs, el dinero de la sub/prime irá destinado a mejorar el set up.",
    only: "twitch",
  },
  pc: {
    text: "Procesador: Intel Core i9-10900K | RAM: 32 GB | Gráfica: GeForce RTX 3080 | Teclado: Razer Huntsman mini | Ratón: Glorious Model O | Cascos: HyperX Cloud Alpha | Alfombrilla: ZOWIE G-SR-SE",
  },
  hora: { text: "En España son las", now: () => spainTimeText() },
  lorena: {
    text: "Seguid a Lorena ✨ Instagram: https://www.instagram.com/lorenamissu/ TikTok: https://www.tiktok.com/@lorenamissu Twitch: https://www.twitch.tv/lorenamissu Twitter: https://twitter.com/lorenamissu",
  },
  edad: { text: "Mateo tiene 23 años" },
  tts: {
    text: "🗣️ ¡Voces nuevas en el TTS! Elige voz y sonidos aquí: https://mateoz.com/tts · copia tu mensaje y canjéalo con los puntos del canal de Twitch 🎙️",
  },
  playlist: { text: "🎧 Playlist DOPAMINA del directo: https://open.spotify.com/playlist/4DMHylmW1jzrNlyAgJLLno" },
  cumple: { text: "El cumpleaños de MateoZ es el 15 de octubre." },
  errordisc: {
    text: "Si no os deja entrar al Discord desde el móvil, solo tenéis que darle a los 3 puntitos de arriba y abrirlo con el navegador; de esa manera ya podréis entrar.",
    mention: true,
  },
  mayus: { text: "No habléis en mayúsculas, si no el bot os baneará durante 60 segundos por el exceso de mayúsculas.", mention: true },
  pedir: {
    text: "Por favor NO pidas predicciones, NO pidas ningún juego, NO pidas que invite a otra persona, NO pidas que te dé mod, NO pidas sub ni que los lea, NO pidas VIP (si de verdad te lo mereces te lo regalarán, no siempre) y NO pidas que mire la tienda de Fortnite. Suele ser molesto pedir, disfruta el directo tal cual es.",
    mention: true,
  },
  predi: { text: "No pidáis predicciones, eso es motivo de timeout.", mention: true },
  predicciones: {
    text: "No pidáis que hagan predicciones, los moderadores las harán cuando quieran. En el caso de molestar mucho, serás expulsado 10 minutos.",
    mention: true,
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
  ig: "ig",
  instagram: "ig",
  redes: "redes",
  youtube: "youtube",
  yt: "youtube",
  twitter: "twitter",
  kick: "kick",
  sub: "sub",
  prime: "prime",
  submovil: "submovil",
  "submóvil": "submovil",
  ventajas: "ventajas",
  pc: "pc",
  hora: "hora",
  lorena: "lorena",
  edad: "edad",
  tts: "tts",
  voces: "tts",
  playlist: "playlist",
  musica: "playlist",
  "música": "playlist",
  spotify: "playlist",
  cumple: "cumple",
  "cumpleaños": "cumple",
  errordisc: "errordisc",
  mayus: "mayus",
  "mayús": "mayus",
  pedir: "pedir",
  predi: "predi",
  predicciones: "predicciones",
};

/** ¿Ese comando se puede decir en esa plataforma? */
export function textCommandAllowed(key: TextCommandKey, platform: ChatPlatform): boolean {
  const command: TextCommand = TEXT_COMMANDS[key];
  if (command.only && command.only !== platform) return false;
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
  /** Quien escribió el comando, para los que le mencionan. */
  who?: string;
};

/** Texto de un comando para esa plataforma (puro, para probarlo). */
export function textCommandText(key: TextCommandKey, platform: ChatPlatform, options: TextOptions = {}): string {
  const command: TextCommand = TEXT_COMMANDS[key];
  let text = command.now ? command.now() : command.text;
  if (command.mention && options.who) text = `@${options.who} ${text}`;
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
  options: { withName?: boolean; who?: string } = {}
): Promise<string | null> {
  if (!textCommandAllowed(key, platform)) return null;
  const offers = "casino" in TEXT_COMMANDS[key] ? await loadOffers() : null;
  return textCommandText(key, platform, { ...options, offers });
}
