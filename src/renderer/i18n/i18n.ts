import type {} from '../../shared/ipc';
import { type Language, isLanguage } from '../../shared/language';
import { es } from './es';
import { type Message, ptBR } from './pt-br';

export type { Message };
type Params = Record<string, string | number>;

const CATALOGS: Record<Exclude<Language, 'en'>, Record<Message, string>> = { 'pt-BR': ptBR, es };

const requested = window.electronAPI?.language;
export const language: Language = isLanguage(requested) ? requested : 'en';

export function translate(lang: Language, message: Message, params: Params = {}): string {
  const text = lang === 'en' ? message : CATALOGS[lang][message];
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

export const t = (message: Message, params?: Params): string => translate(language, message, params);

export function translatePage(root: Document, lang: Language = language): void {
  root.documentElement.lang = lang;
  root.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = translate(lang, node.textContent!.trim().replace(/\s+/g, ' ') as Message);
  });
}
