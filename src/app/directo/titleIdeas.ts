/**
 * Emojis y títulos sugeridos para el bloque «Título del directo» de /directo.
 * Módulo puro (lo usa la página y se prueba aparte). Sin IA: plantillas en el
 * código, con el humor de MateoZ. Nunca hablan de dinero real, bonos de casino
 * ni de nada «gratis»: solo slots, hype y comandos de la tienda.
 */

/** Largo máximo (el de Twitch). Se cuenta en unidades de JS: un emoji suele contar 2. */
export const TITLE_IDEAS_MAX = 140;

export const TITLE_EMOJIS = [
  "🔥", "💰", "🎰", "🍀", "💎", "🚀", "⚡️", "🤑", "😱", "🤯", "👑", "🏆", "💥", "🎁",
  "🎉", "🐡", "🪙", "💵", "📈", "📉", "☠️", "😈", "🥶", "🤡", "😂", "🙏", "❗️", "‼️",
  "🔴", "🟢", "⭐️", "✨", "🎯", "🃏", "🎲", "🍒", "🍭", "🍬", "🐉", "⚔️", "🧨",
] as const;

/** Frases con su humor, para cuando el campo está vacío. */
export const TITLE_PHRASES = [
  "🔴 HOY CAE EL MAX WIN O ME RAPO 💈",
  "BONUS HUNT DE 21 BONOS 🎰 ¿CUÁNTO SACAMOS?",
  "MODO ROBAR AL CASINO 🦹‍♂️💰 !tienda",
  "SI NO PAGA GATES ME VOY A DORMIR 😴",
  "LLUVIAS DE PUNTOS CADA RATO 🪙 !tienda",
  "HOY TOCA REMONTADA 📈🔥",
  "APOSTAD CUÁNTO PAGA EL BONO 👀 !paga",
  "LONG STREAM 🔥 EL REY DE LA DOPAMINA ESTÁ DE VUELTA",
  "EL REY DE LA DOPAMINA HA VUELTO 👑🔥",
  "HOY O NUNCA ☠️ A POR EL MAX WIN",
  "SIN DORMIR HASTA QUE PAGUE ALGO 🥶🎰",
  "MODO DOPAMINA ACTIVADO 🧨 !bet",
  "¿PAGA O NO PAGA? EL CHAT DECIDE 🃏 !paga",
  "O ME HAGO VIRAL O ME HAGO VIRAL 🤡🔥",
  "LA RACHA MÁS LARGA DE ESPAÑA 📉😂",
  "HOY LAS SLOTS ME DEBEN UNA 😈🎰",
  "SI SALE EL MULTI x500 INVITO A PUNTOS 🪙 !tienda",
  "BONUS HUNT CON EL CHAT DE COPILOTO 🚀 !bet",
  "SE VIENE REMONTADA HISTÓRICA 📈‼️",
  "DIRECTO LARGO, CAFÉ Y FE 🙏🎰",
  "HOY NO ME LEVANTO SIN UN BUEN BONO 💎",
  "LA DOPAMINA NO SE TOMA VACACIONES 🔥",
  "EL CHAT APUESTA, YO SUFRO 😱 !bet",
  "TODO O NADA EN SUGAR RUSH 🍭🍬",
  "ZEUS, HOY TE TOCA PORTARTE 🐉⚡️",
  "ME HE LEVANTADO CON SUERTE 🍀 O ESO CREO",
  "HOY SÍ, HOY CAE 🎯🔥",
  "QUE NADIE ME HABLE HASTA QUE PAGUE 🤐🎰",
  "EL MULTI MÁS GORDO DEL MES ESTÁ CERCA 👀",
  "BONUS HUNT DE MADRUGADA 🌙🎰",
  "PUNTOS PARA TODOS EN EL DIRECTO 🎁 !tienda",
  "ENTRA Y GANA PUNTOS VIENDO 🪙 !extension",
  "¿CUÁNTO PAGA ESTE BONO? VOTAD 👀 !paga",
  "PREDICCIONES ABIERTAS TODO EL DIRECTO 🃏 !bet",
  "SLOTS, RISAS Y SUFRIMIENTO 😂☠️",
  "EL STREAMER MÁS GAFE DE ESPAÑA 🤡📉",
  "HOY ROMPEMOS RÉCORD O ROMPO EL TECLADO 🧨",
  "A POR LA CORONA 👑 BONUS HUNT",
  "MODO LEYENDA ACTIVADO ⚔️🔥",
  "SI PAGA BIEN, LLUVIA PARA EL CHAT 🪙 !tienda",
  "CERO MIEDO, CIEN DOPAMINA 💥",
  "VOLVEMOS A LAS ANDADAS 🎲🔥",
  "EL BONO QUE LO CAMBIA TODO ✨🎰",
  "HOY HAY MAX WIN, LO SIENTO EN LOS HUESOS 🦴🔥",
] as const;

const PREFIXES = ["🔴 DIRECTO:", "HOY:", "⚠️"] as const;
const SUFFIXES = ["¿CAE O NO? 👀", "O ME RAPO 💈", "🔥 !tienda", "!bet 🃏", "¿CUÁNTO PAGA? !paga"] as const;
const LOOSE_EMOJIS = ["🔥", "🎰", "👑", "🚀", "💥", "😈", "🍀"] as const;

/** Frases hechas de slots conocidos: la clave se busca en lo escrito (sin mayúsculas ni tildes). */
const SLOT_PHRASES: Array<{ match: RegExp; phrase: string }> = [
  { match: /gates|olympus|zeus/, phrase: "ZEUS, HOY TE TOCA PORTARTE ⚡️🐉" },
  { match: /sweet\s*bonanza|bonanza/, phrase: "LLUEVEN CARAMELOS EN SWEET BONANZA 🍭🍬" },
  { match: /starlight/, phrase: "LA PRINCESA DE STARLIGHT ME DEBE UNA ✨👑" },
  { match: /sugar\s*rush/, phrase: "SUGAR RUSH, DAME AZÚCAR 🍭🔥" },
  { match: /wanted/, phrase: "WANTED: SE BUSCA MAX WIN 🤠💥" },
  { match: /dog\s*house/, phrase: "LOS PERRETES DE DOG HOUSE VAN A PAGAR 🐶🎰" },
  { match: /big\s*bass/, phrase: "HOY PESCAMOS EL PEZ GORDO 🎣 BIG BASS" },
];

/** Palabras que no puede llevar ninguna sugerencia. */
export const FORBIDDEN_IDEA_WORDS = /gratis|free|sin dep[oó]sito|bono de bienvenida|dinero real|€/i;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();

function fit(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= TITLE_IDEAS_MAX) return clean;
  // Se corta por caracteres completos, para no partir un emoji.
  let out = "";
  for (const char of clean) {
    if (out.length + char.length > TITLE_IDEAS_MAX) break;
    out += char;
  }
  return out.trimEnd();
}

const hasEmoji = (text: string) => /\p{Extended_Pictographic}/u.test(text);

/** Baraja con una semilla (la misma semilla da el mismo orden). */
function shuffled<T>(list: readonly T[], seed: number): T[] {
  const out = [...list];
  let state = (Math.abs(Math.floor(seed)) % 2147483646) + 1;
  for (let i = out.length - 1; i > 0; i--) {
    state = (state * 48271) % 2147483647;
    const j = state % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Seis títulos sugeridos. Con el campo vacío, frases suyas al azar (la
 * semilla cambia con el botón 🔄). Si ha escrito algo, variaciones de su texto.
 */
export function suggestTitles(typed: string, seed = 0, count = 6): string[] {
  const text = typed.replace(/\s+/g, " ").trim();
  const ideas: string[] = [];
  const add = (idea: string) => {
    const value = fit(idea);
    if (!value || FORBIDDEN_IDEA_WORDS.test(value)) return;
    if (value.toLowerCase() === text.toLowerCase()) return;
    if (!ideas.some((other) => other.toLowerCase() === value.toLowerCase())) ideas.push(value);
  };

  if (!text) {
    for (const phrase of shuffled(TITLE_PHRASES, seed)) {
      if (ideas.length >= count) break;
      add(phrase);
    }
    return ideas;
  }

  const up = text.toUpperCase();
  const emoji = shuffled(LOOSE_EMOJIS, seed)[0];
  const prefixes = shuffled(PREFIXES, seed + 1);
  const suffixes = shuffled(SUFFIXES, seed + 2);
  const slot = SLOT_PHRASES.find((item) => item.match.test(plain(text)));

  add(hasEmoji(up) ? up : `${up} ${emoji}`);
  add(`${prefixes[0]} ${up}`);
  add(`${up} ${suffixes[0]}`);
  if (slot) add(slot.phrase);
  add(`${prefixes[1]} ${up} ${hasEmoji(up) ? "" : emoji}`);
  add(`${up} ${suffixes[1]}`);
  add(`${prefixes[2]} ${up} ${suffixes[2]}`);
  // Si con lo escrito no salen seis, se completan con frases suyas.
  for (const phrase of shuffled(TITLE_PHRASES, seed)) {
    if (ideas.length >= count) break;
    add(phrase);
  }
  return ideas.slice(0, count);
}

/** Mete `emoji` en `text` donde está el cursor (o al final). null si no cabe en 140. */
export function insertEmoji(
  text: string,
  emoji: string,
  start: number | null,
  end: number | null
): { text: string; cursor: number } | null {
  const from = start ?? text.length;
  const to = end ?? from;
  const next = text.slice(0, from) + emoji + text.slice(to);
  if (next.replace(/\s+/g, " ").trim().length > TITLE_IDEAS_MAX) return null;
  return { text: next, cursor: from + emoji.length };
}
