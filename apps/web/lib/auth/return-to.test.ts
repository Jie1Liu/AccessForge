import { describe, expect, it } from "vitest";
import { safeReturnTo } from "@/lib/auth/return-to";

describe("post-login return target", () => {
  it("keeps normalized local paths", () => {
    expect(safeReturnTo("/missions/m-1?panel=evidence#issue-2")).toBe("/missions/m-1?panel=evidence#issue-2");
  });

  it("rejects absolute, scheme-relative, backslash, control-character, and login-loop targets", () => {
    expect(safeReturnTo("https://evil.example/path")).toBe("/");
    expect(safeReturnTo("//evil.example/path")).toBe("/");
    expect(safeReturnTo("/\\evil.example/path")).toBe("/");
    expect(safeReturnTo("/%5cevil.example/path")).toBe("/");
    expect(safeReturnTo("/missions\n/secret")).toBe("/");
    expect(safeReturnTo("/login?returnTo=/missions")).toBe("/");
  });
});
