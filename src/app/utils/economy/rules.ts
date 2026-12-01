import { PRESENCE_MESSAGE_MINUTES, STREAM_BIGWIN_FROM, STREAM_MAXWIN_FROM } from "./schema";
import { getEconomySettings } from "./settings";

/** Reglas públicas de la economía para las bases legales (sin secretos). */
export async function getPublicEconomyRules(): Promise<Record<string, unknown>> {
  const s = await getEconomySettings();

  return {
    pointsPerMinute: s.watch.pointsPerMinute,
    // Regla de antes (haber escrito en los últimos minutos): la sigue leyendo la web publicada.
    chatWindowMinutes: s.watch.chatWindowMinutes,
    // Regla nueva (migración 0054): un mensaje activa los puntos del directo y
    // se cobra mientras se detecte que se sigue en él.
    presence: {
      activatesWithOneMessage: true,
      /** Sin la extensión (y en Twitch, si no se puede leer la lista de conectados), cada mensaje vale estos minutos. */
      messageMinutes: PRESENCE_MESSAGE_MINUTES,
      extensionHeartbeatSeconds: 60,
    },
    pointValueEur: s.pointValueEur ?? null,
    antiFarm: {
      minLength: s.antiFarm.minLength,
      minDistinctChars: s.antiFarm.minDistinctChars,
      repeatWindowSeconds: s.antiFarm.repeatWindowSeconds,
      minGapSeconds: s.antiFarm.minGapSeconds,
    },
    streak: {
      minutesPerDay: s.minutes.streak,
      dailyPoints: { first: s.streak.dailyFirst, step: s.streak.dailyStep, max: s.streak.dailyMax },
      weekly: { everyDays: s.streak.weeklyEveryDays, points: s.streak.weeklyPoints },
      resetsMonthly: false,
    },
    // Solo cuándo se consigue: los premios y sus probabilidades no se publican.
    dailyBox: {
      minutesNeeded: s.minutes.dailyBox,
      perLiveDay: 1,
    },
    // Puntos que se reparten en directo: cantidad libre con tope diario.
    streamPoints: {
      dailyCap: s.streamPoints.dailyCap,
      windowMinutes: s.streamPoints.windowMinutes,
      bigwinFrom: STREAM_BIGWIN_FROM,
      maxwinFrom: STREAM_MAXWIN_FROM,
    },
    leaderboard: {
      countsOnly: ["watch"],
      tieBreak: "streak",
      scale: s.leaderboard.scale.map((x) => ({ ...x })),
      bonusDoesNotStack: true,
    },
    monthlyReset: {
      enabled: s.monthlyReset.enabled,
      timezone: "Europe/Andorra",
      balancesToZero: true,
      closesAuctionsAndGiveaways: true,
    },
  };
}
