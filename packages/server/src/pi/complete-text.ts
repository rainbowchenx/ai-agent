import {
  contentText,
  type Models,
} from "@earendil-works/pi-ai";

export function parseModelRef(modelRef: string): {
  provider: string;
  id: string;
} {
  const slash = modelRef.indexOf("/");
  if (slash === -1) {
    throw new Error(`Invalid model ref: ${modelRef}`);
  }
  return {
    provider: modelRef.slice(0, slash),
    id: modelRef.slice(slash + 1),
  };
}

export async function completeText(input: {
  models: Models;
  modelRef: string;
  system: string;
  user: string;
  signal?: AbortSignal;
}): Promise<string> {
  const { provider, id } = parseModelRef(input.modelRef);
  const model = input.models.getModel(provider, id);
  if (!model) {
    throw new Error(`Unknown model: ${input.modelRef}`);
  }

  const message = await input.models.completeSimple(
    model,
    {
      systemPrompt: input.system,
      messages: [
        {
          role: "user",
          content: input.user,
          timestamp: Date.now(),
        },
      ],
    },
    { signal: input.signal },
  );

  return contentText(message.content);
}