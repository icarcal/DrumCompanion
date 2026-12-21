import { LANGUAGES, type Language } from '../../shared/language';
import { el, option } from './dom';

export function languageSelect(current: Language, onPick: (language: Language) => void): HTMLSelectElement {
  const select = el('select', 'language-select');
  for (const [code, name] of Object.entries(LANGUAGES)) select.appendChild(option(code, name));
  select.value = current;
  select.addEventListener('change', () => onPick(select.value as Language));
  return select;
}
