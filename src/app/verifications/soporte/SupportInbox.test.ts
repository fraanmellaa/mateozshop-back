import { describe, expect, it } from "vitest";

import { mergeMessages } from "./SupportInbox";

const m = (id: number) => ({ id, author: "user" as const, authorName: null, body: `m${id}`, requestId: null, createdAt: id });

describe("bandeja de soporte · mensajes", () => {
  it("si una lectura completa y una de «lo nuevo» se cruzan, no se repite ningún mensaje", () => {
    expect(mergeMessages([m(1), m(2), m(3)], [m(1), m(2), m(3), m(4)]).map((x) => x.id)).toEqual([1, 2, 3, 4]);
    expect(mergeMessages([m(3), m(1)], [m(2)]).map((x) => x.id)).toEqual([1, 2, 3]);
  });
});
