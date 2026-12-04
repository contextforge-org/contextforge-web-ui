import { describe, expect, it } from "vitest";

import { a2aHeaderKind, a2aHeaderTone } from "./a2aHeader";

describe("a2aHeaderKind", () => {
  it("is null without counts or without agents", () => {
    expect(a2aHeaderKind(null)).toBeNull();
    expect(a2aHeaderKind({ active: 0, total: 0 })).toBeNull();
  });

  it("is active with at least one enabled agent", () => {
    expect(a2aHeaderKind({ active: 23, total: 23 })).toBe("active");
    expect(a2aHeaderKind({ active: 1, total: 23 })).toBe("active");
  });

  it("is disabled when every agent is disabled", () => {
    expect(a2aHeaderKind({ active: 0, total: 3 })).toBe("disabled");
  });
});

describe("a2aHeaderTone", () => {
  it("is green only for active", () => {
    expect(a2aHeaderTone("active")).toBe("success");
    expect(a2aHeaderTone("disabled")).toBe("muted");
  });
});
