/** Reading and writing saved settings through preload. Persistence errors never reach the UI code. */
import type {} from '../../shared/ipc'; // window.electronAPI

const SAVE_DEBOUNCE_MS = 300;

/** A read that tells a failure apart from a missing value. */
export interface StoredRead {
  failed: boolean;
  value?: unknown;
}

export async function save(key: string, value: unknown): Promise<void> {
  try {
    await window.electronAPI.saveSettings(key, value);
  } catch {
    // Ignore persistence errors in the renderer
  }
}

export async function read(key: string): Promise<StoredRead> {
  try {
    return { failed: false, value: await window.electronAPI.loadSettings(key) };
  } catch {
    return { failed: true };
  }
}

/** The stored value; undefined when it is missing or unreadable. */
export const load = async (key: string): Promise<unknown> => (await read(key)).value;

/** Saves under `key`, first keeping what was on disk (if any of it was unreadable) in `<key>Backup`, once. */
export function saverWithBackup(key: string, backup: unknown): (value: unknown) => void {
  let pending = backup;
  return (value) => {
    if (pending !== undefined) void save(`${key}Backup`, pending);
    pending = undefined;
    void save(key, value);
  };
}

/** Writes only the last value after a pause in changes; `flush` writes a waiting value now. */
export function debounced<T>(write: (value: T) => void): { save(value: T): void; flush(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | null = null;
  const flush = (): void => {
    clearTimeout(timer);
    const p = pending;
    pending = null;
    if (p) write(p.value);
  };
  return {
    save(value) {
      pending = { value };
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DEBOUNCE_MS);
    },
    flush,
  };
}
