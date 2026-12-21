import { el } from './dom';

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

export function jsonFileInput(className: string, onText: (text: string | null) => void): HTMLInputElement {
  const input = el('input', className);
  input.type = 'file';
  input.accept = '.json,application/json';
  input.hidden = true;
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) onText(await file.text().catch(() => null));
  });
  return input;
}
