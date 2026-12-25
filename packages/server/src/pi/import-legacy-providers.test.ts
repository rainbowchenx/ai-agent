// packages/server/src/pi/import-legacy-providers.test.ts
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify as stringifyYaml } from "yaml";
import { defaultAppConfig, parseAppConfig, type AppConfig } from "@agent2026/shared";
import { afterEach, describe, expect, it } from "vitest";
import { createCredentialStore } from "../credentials/store.js";
import { createFileCredentialStore } from "./file-credential-store.js";
import { importLegacyProviders } from "./import-legacy-providers.js";

describe("importLegacyProviders", () => {
  let dir = "";
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it("imports OpenAI key from credentials.yaml and is re-entrant", async () => {
    dir = await mkdtemp(join(tmpdir(), "pi-legacy-import-"));
    const credentialsPath = join(dir, "credentials.yaml");
    const secret = "sk-test-openai-key";
    await writeFile(
      credentialsPath,
      stringifyYaml({ OPENAI_API_KEY: secret }),
      "utf8",
    );

    const config: AppConfig = parseAppConfig({
      ...defaultAppConfig(),
      providers: {
        default: "openai",
        entries: {
          openai: {
            type: "openai_compatible",
            baseUrl: "https://api.openai.com/v1",
            apiKeyEnv: "OPENAI_API_KEY",
            models: ["gpt-4.1"],
          },
        },
      },
      agents: {
        default: {
          ...defaultAppConfig().agents.default,
          model: "openai/gpt-4.1",
        },
      },
    });

    const credentials = createCredentialStore(credentialsPath);
    const authPath = join(dir, "pi", "auth.json");
    const modelsPath = join(dir, "pi", "models.json");
    const markerPath = join(dir, "pi", ".imported-legacy.json");

    await importLegacyProviders({
      config,
      credentials,
      authPath,
      modelsPath,
      markerPath,
    });

    const authRaw = await readFile(authPath, "utf8");
    const authJson = JSON.parse(authRaw) as Record<
      string,
      { type: string; key?: string }
    >;
    expect(authJson.openai).toEqual({ type: "api_key", key: secret });

    const piStore = createFileCredentialStore(authPath);
    const stored = await piStore.read("openai");
    expect(stored).toEqual({ type: "api_key", key: secret });

    const marker = JSON.parse(await readFile(markerPath, "utf8")) as {
      done?: boolean;
    };
    expect(marker.done).toBe(true);

    await expect(
      importLegacyProviders({
        config,
        credentials,
        authPath,
        modelsPath,
        markerPath,
      }),
    ).resolves.toBeUndefined();
  });
});