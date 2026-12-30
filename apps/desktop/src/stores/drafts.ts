import { create } from "zustand";
import type { ComposerImage } from "@/lib/composer-images";

export type Draft = { value: string; cursor: number; images: ComposerImage[] };
const empty: Draft = { value: "", cursor: 0, images: [] };
type Entry = { draft: Draft; recover: Draft[] };
const blank: Entry = { draft: empty, recover: [] };

// A draft never goes to disk or into the session transcript before submission.
export const useDrafts = create<{ entries: Map<string | null, Entry> }>(() => ({
  entries: new Map(),
}));

export function useDraft(id: string | null) {
  return useDrafts((state) => state.entries.get(id) ?? blank);
}

function update(id: string | null, fn: (entry: Entry) => Entry | null) {
  useDrafts.setState((state) => {
    const entries = new Map(state.entries);
    const next = fn(entries.get(id) ?? blank);
    if (next) entries.set(id, next);
    else entries.delete(id);
    return { entries };
  });
}

export function changeDraft<K extends keyof Draft>(
  id: string | null,
  key: K,
  next: Draft[K] | ((old: Draft[K]) => Draft[K]),
) {
  update(id, (entry) => ({
    ...entry,
    draft: {
      ...entry.draft,
      [key]: typeof next === "function" ? next(entry.draft[key]) : next,
    },
  }));
}

export function getDraft(id: string | null): Draft {
  return useDrafts.getState().entries.get(id)?.draft ?? empty;
}

export function clearDraft(id: string | null) {
  update(id, (entry) => (entry.recover.length ? { ...entry, draft: empty } : null));
}

export function moveNewDraft(id: string) {
  const entry = useDrafts.getState().entries.get(null);
  if (!entry) return;
  update(id, () => entry);
  update(null, () => null);
}

export function recoverDraft(id: string, draft: Draft) {
  if (!draft.value && !draft.images.length) return;
  update(id, (entry) =>
    entry.draft.value || entry.draft.images.length
      ? { ...entry, recover: [...entry.recover, draft] }
      : { ...entry, draft },
  );
}

export function restoreNext(id: string | null) {
  update(id, (entry) => {
    const [draft, ...recover] = entry.recover;
    if (!draft) return entry;
    if (entry.draft.value || entry.draft.images.length) recover.push(entry.draft);
    return { draft, recover };
  });
}

export function deleteDraft(id: string) {
  update(id, () => null);
}
