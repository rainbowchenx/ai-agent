import type { FastifyInstance } from "fastify";
import type { AppConfig, PrivacyDestinationsResponse } from "@agent2026/shared";
import { describeDestinations } from "../privacy/destinations.js";

export function registerPrivacyRoutes(
  app: FastifyInstance,
  deps: {
    getConfig: () => AppConfig;
    credentialsPath: string;
  },
): void {
  app.get("/privacy", async (): Promise<PrivacyDestinationsResponse> => {
    return {
      destinations: describeDestinations(deps.getConfig()),
      credentialStore: {
        kind: "file",
        path: deps.credentialsPath,
        recommendation:
          "当前密钥保存在本机文件中。系统凭据库可在后续版本接入，迁移前请限制该目录的访问权限。",
      },
    };
  });
}
