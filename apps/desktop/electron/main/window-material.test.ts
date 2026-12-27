import { describe, expect, it } from "vitest";
import {
  parseWindowsBuild,
  resolveWindowMaterial,
  windowChromeOptions,
} from "./window-material.js";

describe("parseWindowsBuild", () => {
  it("reads the third os.release segment", () => {
    expect(parseWindowsBuild("10.0.26200")).toBe(26200);
  });

  it("returns 0 when the build segment is missing", () => {
    expect(parseWindowsBuild("10.0")).toBe(0);
  });
});

describe("resolveWindowMaterial", () => {
  it("returns mica on Windows 11 22H2+", () => {
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.22621" }),
    ).toBe("mica");
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.26200" }),
    ).toBe("mica");
  });

  it("returns none on Windows 10 and early Windows 11", () => {
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.19045" }),
    ).toBe("none");
    expect(
      resolveWindowMaterial({ platform: "win32", release: "10.0.22000" }),
    ).toBe("none");
  });

  it("returns vibrancy on macOS", () => {
    expect(
      resolveWindowMaterial({ platform: "darwin", release: "24.0.0" }),
    ).toBe("vibrancy");
  });

  it("returns none on Linux", () => {
    expect(
      resolveWindowMaterial({ platform: "linux", release: "6.8.0" }),
    ).toBe("none");
  });
});

describe("windowChromeOptions", () => {
  it("enables mica without transparent true", () => {
    const options = windowChromeOptions("mica");
    expect(options).toEqual({
      backgroundMaterial: "mica",
      backgroundColor: "#00000000",
    });
    expect("transparent" in options).toBe(false);
  });

  it("enables macOS under-window vibrancy", () => {
    expect(windowChromeOptions("vibrancy")).toEqual({
      vibrancy: "under-window",
      visualEffectState: "followWindow",
      backgroundColor: "#00000000",
    });
  });

  it("returns no chrome overrides when material is none", () => {
    expect(windowChromeOptions("none")).toEqual({});
  });
});
