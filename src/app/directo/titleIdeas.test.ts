import { describe, expect, it } from "vitest";

import { FORBIDDEN_IDEA_WORDS, TITLE_EMOJIS, TITLE_IDEAS_MAX, TITLE_PHRASES, insertEmoji, suggestTitles } from "./titleIdeas";

describe("títulos sugeridos", () => {
  it("hay al menos 40 frases y ninguna pasa de 140 ni habla de gratis o dinero", () => {
    expect(TITLE_PHRASES.length).toBeGreaterThanOrEqual(40);
    expect(TITLE_EMOJIS.length).toBeGreaterThanOrEqual(40);
    for (const phrase of TITLE_PHRASES) {
      expect(phrase.length, phrase).toBeLessThanOrEqual(TITLE_IDEAS_MAX);
      expect(phrase, phrase).not.toMatch(FORBIDDEN_IDEA_WORDS);
    }
  });

  it("con el campo vacío salen 6 frases suyas, y 🔄 cambia la mezcla", () => {
    const a = suggestTitles("", 1);
    const b = suggestTitles("", 2);
    expect(a).toHaveLength(6);
    expect(new Set(a).size).toBe(6);
    for (const idea of a) expect(TITLE_PHRASES).toContain(idea);
    expect(a).not.toEqual(b);
    expect(suggestTitles("", 1)).toEqual(a);
  });

  it("con texto, variaciones de lo escrito y la frase del slot si lo nombra", () => {
    const ideas = suggestTitles("bonus hunt en gates", 3);
    expect(ideas).toHaveLength(6);
    expect(ideas.some((idea) => idea.startsWith("BONUS HUNT EN GATES"))).toBe(true);
    expect(ideas.some((idea) => /^(🔴 DIRECTO:|HOY:|⚠️) BONUS HUNT EN GATES/.test(idea))).toBe(true);
    expect(ideas).toContain("ZEUS, HOY TE TOCA PORTARTE ⚡️🐉");
    expect(suggestTitles("sweet bonanza", 0)).toContain("LLUEVEN CARAMELOS EN SWEET BONANZA 🍭🍬");
  });

  it("nunca pasan de 140 ni sugieren nada con «gratis»", () => {
    const long = "a".repeat(200);
    for (const typed of ["", long, "hoy gratis para todos", "x".repeat(135)]) {
      for (let seed = 0; seed < 20; seed++) {
        for (const idea of suggestTitles(typed, seed)) {
          expect(idea.length, idea).toBeLessThanOrEqual(TITLE_IDEAS_MAX);
          expect(idea, idea).not.toMatch(/gratis/i);
        }
      }
    }
  });

  it("el emoji va donde está el cursor y no deja pasar de 140", () => {
    expect(insertEmoji("HOY CAE", "🔥", 3, 3)).toEqual({ text: "HOY🔥 CAE", cursor: 5 });
    expect(insertEmoji("HOY", "🔥", null, null)).toEqual({ text: "HOY🔥", cursor: 5 });
    expect(insertEmoji("x".repeat(139), "🔥", null, null)).toBeNull();
  });
});
