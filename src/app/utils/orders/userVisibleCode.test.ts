import { describe, expect, it } from "vitest";

import { userVisibleCode } from "./index";

describe("userVisibleCode", () => {
  it("enseña el código de un pedido entregado o pendiente", () => {
    expect(userVisibleCode({ delivered_code: " ABC-123 ", status: 1 })).toBe("ABC-123");
    expect(userVisibleCode({ delivered_code: "ABC", status: 0 })).toBe("ABC");
  });

  it("no lo enseña sin código, cancelado o en revisión", () => {
    expect(userVisibleCode({ delivered_code: null, status: 1 })).toBeNull();
    expect(userVisibleCode({ delivered_code: "  ", status: 1 })).toBeNull();
    expect(userVisibleCode({ delivered_code: "ABC", status: 2 })).toBeNull();
    expect(userVisibleCode({ delivered_code: "ABC", status: 0, needs_review: true, reviewed_at: null })).toBeNull();
  });

  it("lo enseña cuando la revisión ya está hecha", () => {
    expect(userVisibleCode({ delivered_code: "ABC", status: 1, needs_review: true, reviewed_at: 1700000000 })).toBe("ABC");
  });
});
