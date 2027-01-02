import { describe, expect, it } from "vitest";
import { PackageConfirmBroker } from "./confirm-broker.js";

describe("PackageConfirmBroker", () => {
  it("returns false immediately when there is no session", async () => {
    const broker = new PackageConfirmBroker();
    await expect(broker.wait(undefined, "继续？")).resolves.toBe(false);
    expect(broker.list("s1")).toEqual([]);
  });

  it("waits for an allow answer", async () => {
    const broker = new PackageConfirmBroker();
    const pending = broker.wait("s1", "继续？", "要继续吗");
    const listed = broker.list("s1");
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      sessionId: "s1",
      title: "继续？",
      message: "要继续吗",
    });
    expect(broker.respond({ requestId: listed[0]!.requestId, allow: true })).toBe(
      true,
    );
    await expect(pending).resolves.toBe(true);
    expect(broker.list("s1")).toEqual([]);
  });

  it("returns false when the user denies or the wait times out", async () => {
    const broker = new PackageConfirmBroker(20);
    const denied = broker.wait("s1", "继续？");
    const requestId = broker.list("s1")[0]!.requestId;
    broker.respond({ requestId, allow: false });
    await expect(denied).resolves.toBe(false);

    await expect(broker.wait("s1", "继续？")).resolves.toBe(false);
  });
});
