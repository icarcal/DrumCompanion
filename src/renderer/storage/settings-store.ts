import type {} from '../../shared/ipc';

const SAVE_DEBOUNCE_MS = 300;

export interface StoredRead {
  failed: boolean;
  value?: unknown;
}

export async function save(key: string, value: unknown): Promise<void> {
  try {
    await window.electronAPI.saveSettings(key, value);
  } catch {
  }
}

export async function read(key: string): Promise<StoredRead> {
  try {
    return { failed: false, value: await window.electronAPI.loadSettings(key) };
  } catch {
    return { failed: true };
  }
}

export const load = async (key: string): Promise<unknown> => (await read(key)).value;

export function saverWithBackup(key: string, backup: unknown): (value: unknown) => void {
  let pending = backup;
  return (value) => {
    if (pending !== undefined) void save(`${key}Backup`, pending);
    pending = undefined;
    void save(key, value);
  };
}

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
