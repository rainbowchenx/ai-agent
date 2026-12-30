import { useLayoutEffect, useState } from "react";
import { useUiStore } from "./ui-store";

// Only section names leave the form. In particular, do not persist credential drafts.
export function useUnsavedSection(section: string, dirty: boolean) {
  useLayoutEffect(() => {
    if (!dirty) return;
    useUiStore.setState(({ unsaved }) => ({ unsaved: [...unsaved, section] }));
    return () => useUiStore.setState(({ unsaved }) => ({
      unsaved: unsaved.filter((name) => name !== section),
    }));
  }, [section, dirty]);
}

// Overlay local edits on the most recent saved configuration. An unrelated
// save can replace the config object without overwriting another section.
export function useSettingsFields<T extends Record<string, string | number | boolean>>(
  section: string, saved: T,
) {
  const [changes, setChanges] = useState<Partial<T>>({});
  const values = { ...saved, ...changes };
  const dirty = Object.keys(changes).some((key) => changes[key] !== saved[key]);
  useUnsavedSection(section, dirty);
  function edit<K extends keyof T>(key: K, value: T[K]) {
    setChanges((current) => {
      const next = { ...current };
      if (value === saved[key]) delete next[key];
      else next[key] = value;
      return next;
    });
  }
  function savedRevision() {
    // Preserve edits typed while a save request was in flight.
    setChanges((current) => {
      const next = { ...current };
      for (const key of Object.keys(changes)) {
        if (current[key] === changes[key]) delete next[key];
      }
      return next;
    });
  }
  return { values, edit, savedRevision };
}
