export type WindowMaterial = "mica" | "vibrancy" | "none";

export type WindowChromeOptions = {
  backgroundColor?: string;
  backgroundMaterial?: "mica";
  vibrancy?: "under-window";
  visualEffectState?: "followWindow";
};

const WINDOWS_MICA_MIN_BUILD = 22621;

export function parseWindowsBuild(release: string): number {
  const build = Number(release.split(".")[2] ?? "0");
  return Number.isFinite(build) ? build : 0;
}

export function resolveWindowMaterial(input: {
  platform: NodeJS.Platform;
  release: string;
}): WindowMaterial {
  if (input.platform === "darwin") {
    return "vibrancy";
  }
  if (
    input.platform === "win32" &&
    parseWindowsBuild(input.release) >= WINDOWS_MICA_MIN_BUILD
  ) {
    return "mica";
  }
  return "none";
}

export function windowChromeOptions(
  material: WindowMaterial,
): WindowChromeOptions {
  if (material === "mica") {
    return {
      backgroundMaterial: "mica",
      backgroundColor: "#00000000",
    };
  }
  if (material === "vibrancy") {
    return {
      vibrancy: "under-window",
      visualEffectState: "followWindow",
      backgroundColor: "#00000000",
    };
  }
  return {};
}
