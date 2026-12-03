import { describe, expect, it } from "vitest";

import { a2aHeaderKind, a2aHeaderTone } from "./a2aHeader";

describe("a2aHeaderKind", () => {
  it("is null without counts or without agents", () => {
    expect(a2aHeaderKind(null)).toBeNull();
    expect(a2aHeaderKind({ active: 0, total: 0 })).toBeNull();
  });

  it("is healthy with at least one active agent", () => {
    expect(a2aHeaderKind({ active: 1, total: 23 })).toBe("healthy");
  });

  it("is inactive when every agent is disabled", () => {
    expect(a2aHeaderKind({ active: 0, total: 3 })).toBe("inactive");
  });
});

describe("a2aHeaderTone", () => {
  it("is green only for healthy", () => {
    expect(a2aHeaderTone("healthy")).toBe("success");
    expect(a2aHeaderTone("inactive")).toBe("muted");
  });
});
