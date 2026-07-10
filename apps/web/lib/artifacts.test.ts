import { describe, expect, it } from "vitest";
import {
  artifactDownloadUrl,
  artifactProxyUrl,
  isImageArtifact,
  safeHttpUrl,
} from "@/lib/artifacts";

describe("artifact URL protection", () => {
  it("converts only opaque API artifact paths to the same-origin proxy", () => {
    expect(artifactProxyUrl("/api/v1/artifacts/missions/m-1/before/screenshot.png")).toBe(
      "/api/accessforge/artifacts/missions/m-1/before/screenshot.png",
    );
    expect(artifactProxyUrl("https://api.internal/api/v1/artifacts/reports/result.json?signature=secret")).toBe(
      "/api/accessforge/artifacts/reports/result.json",
    );
    expect(artifactProxyUrl("https://evil.example/screenshot.png")).toBeUndefined();
    expect(artifactProxyUrl("/api/v1/artifacts/../secrets.txt")).toBeUndefined();
  });

  it("creates safe download links and identifies renderable image artifacts", () => {
    const image = "/api/accessforge/artifacts/missions/m-1/after.png";
    expect(artifactDownloadUrl(image)).toBe(`${image}?download=1`);
    expect(isImageArtifact(image)).toBe(true);
    expect(isImageArtifact("/api/accessforge/artifacts/report.json")).toBe(false);
  });
});

describe("external URL safety", () => {
  it("allows only absolute HTTP URLs without credentials", () => {
    expect(safeHttpUrl("https://preview.example.dev/run")).toBe("https://preview.example.dev/run");
    expect(safeHttpUrl("javascript:alert(1)")).toBeUndefined();
    expect(safeHttpUrl("data:text/html,unsafe")).toBeUndefined();
    expect(safeHttpUrl("https://user:password@example.dev/run")).toBeUndefined();
    expect(safeHttpUrl("http://github.example/pull/1", { httpsOnly: true })).toBeUndefined();
  });
});
