export const LANGUAGES = { en: 'English', 'pt-BR': 'Português (Brasil)', es: 'Español' } as const;
export type Language = keyof typeof LANGUAGES;

export const isLanguage = (v: unknown): v is Language => typeof v === 'string' && Object.keys(LANGUAGES).includes(v);

const base = (tag: string): string => tag.toLowerCase().split('-')[0];

export function pickLanguage(saved: unknown, system: string[]): Language {
  if (isLanguage(saved)) return saved;
  const known = Object.keys(LANGUAGES) as Language[];
  for (const tag of system) {
    const match = known.find((l) => base(l) === base(tag));
    if (match) return match;
  }
  return 'en';
}
