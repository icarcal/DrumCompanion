import { el } from './dom';

/** Offers `data` as a file download; characters Windows does not allow are replaced in the name. */
export function downloadJson(data: unknown, name: string, extension: string): void {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = el('a');
  a.href = url;
  a.download = `${name.replace(/[\\/:*?"<>|]/g, '_')}.${extension}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** A hidden file input. `onText` gets the picked file's text, or null if it could not be read. */
export function jsonFileInput(className: string, onText: (text: string | null) => void): HTMLInputElement {
  const input = el('input', className);
  input.type = 'file';
  input.accept = '.json,application/json';
  input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = ''; // so picking the same file again fires change
    if (file) onText(await file.text().catch(() => null));
  });
  return input;
}
