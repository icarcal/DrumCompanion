import * as fs from 'fs';
import * as path from 'path';
import { es } from '../es';
import { t, translate, translatePage } from '../i18n';
import { ptBR } from '../pt-br';
import { languageSelect } from '../../ui/language-select';

const placeholders = (s: string): string[] => (s.match(/\{\w+\}/g) ?? []).sort();
const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');

describe('translations', () => {
  it.each([['pt-BR', ptBR], ['es', es]] as const)('%s keeps every placeholder and leaves nothing empty', (_name, catalog) => {
    for (const [message, text] of Object.entries(catalog)) {
      expect(text.trim()).not.toBe('');
      expect({ message, p: placeholders(text) }).toEqual({ message, p: placeholders(message) });
    }
  });

  it('fills in values and shows English by default', () => {
    expect(t('Got note {note}', { note: 38 })).toBe('Got note 38');
    expect(translate('pt-BR', 'Got note {note}', { note: 38 })).toBe('Nota 38 recebida');
    expect(translate('es', 'Snare')).toBe('Caja');
  });

  it('translates every marked text of the page', () => {
    const page = new DOMParser().parseFromString(html, 'text/html');
    const marked = [...page.querySelectorAll('[data-i18n]')];
    expect(marked.length).toBeGreaterThan(15);
    for (const node of marked) expect(Object.keys(ptBR)).toContain(node.textContent!.trim().replace(/\s+/g, ' '));
    translatePage(page, 'es');
    expect(page.documentElement.lang).toBe('es');
    expect(page.getElementById('device-status')!.textContent).toBe('Sin dispositivo');
  });
});

describe('languageSelect', () => {
  it('shows the current language and reports the picked one', () => {
    const picked: string[] = [];
    const select = languageSelect('es', (l) => picked.push(l));
    expect(select.value).toBe('es');
    expect([...select.options].map((o) => o.textContent)).toEqual(['English', 'Português (Brasil)', 'Español']);
    select.value = 'pt-BR';
    select.dispatchEvent(new Event('change'));
    expect(picked).toEqual(['pt-BR']);
  });
});
