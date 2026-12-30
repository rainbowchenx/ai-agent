import { beforeEach, describe, expect, it } from "vitest";
import {
  changeDraft,
  clearDraft,
  deleteDraft,
  getDraft,
  moveNewDraft,
  recoverDraft,
  restoreNext,
  useDrafts,
} from "./drafts";

describe("in-memory composer drafts", () => {
  beforeEach(() => useDrafts.setState({ entries: new Map() }));

  it("migrates a draft exactly once and isolates images, text and cursor", () => {
    changeDraft(null, "value", "查阅 @说明");
    changeDraft(null, "cursor", 3);
    changeDraft(null, "images", [{ data: "abc", name: "a.png", mimeType: "image/png", size: 3 }]);
    moveNewDraft("a");
    moveNewDraft("b");
    expect(getDraft("a")).toMatchObject({ value: "查阅 @说明", cursor: 3 });
    expect(getDraft("a").images).toHaveLength(1);
    expect(getDraft(null).value).toEqual("");
    expect(getDraft("b").images).toEqual([]);
    deleteDraft("a");
    expect(useDrafts.getState().entries.size).toEqual(0);
  });

  it("does not replace typing that began before a rejection arrived", () => {
    changeDraft("a", "value", "排队");
    const sent = getDraft("a");
    clearDraft("a");
    changeDraft("a", "value", "新输入");
    recoverDraft("a", sent);
    expect(getDraft("a").value).toBe("新输入");
    restoreNext("a");
    expect(getDraft("a").value).toBe("排队");
    clearDraft("a");
    restoreNext("a");
    expect(getDraft("a").value).toBe("新输入");
  });
});
