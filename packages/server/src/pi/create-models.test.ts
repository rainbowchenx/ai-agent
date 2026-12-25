import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
} from "@earendil-works/pi-ai";
import { describe, expect, it } from "vitest";
import { completeText } from "./complete-text.js";

describe("completeText", () => {
  it("returns assistant text from a scripted faux provider", async () => {
    const faux = fauxProvider();
    const models = createModels();
    models.setProvider(faux.provider);

    const fauxModel = faux.getModel();
    faux.setResponses([fauxAssistantMessage("distilled")]);

    const text = await completeText({
      models,
      modelRef: `${fauxModel.provider}/${fauxModel.id}`,
      system: "You are a memory distiller.",
      user: "Summarize the session.",
    });

    expect(text).toBe("distilled");
  });
});