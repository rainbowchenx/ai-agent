import { describe, expect, it } from "vitest";
import { shouldSendOnEnter } from "./composer-enter";

describe("shouldSendOnEnter", () => {
  it("sends on plain Enter", () => {
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: false })).toBe(true);
  });

  it("does not send on Shift+Enter", () => {
    expect(shouldSendOnEnter({ key: "Enter", shiftKey: true })).toBe(false);
  });

  it("does not send while IME is composing", () => {
    expect(
      shouldSendOnEnter({
        key: "Enter",
        shiftKey: false,
        nativeEvent: { isComposing: true },
      }),
    ).toBe(false);
    expect(
      shouldSendOnEnter({ key: "Enter", shiftKey: false, keyCode: 229 }),
    ).toBe(false);
  });
});
