import { pickLanguage } from '../language';

describe('pickLanguage', () => {
  it('uses the saved choice first', () => {
    expect(pickLanguage('es', ['pt-BR'])).toBe('es');
  });
  it('follows the first system language the app has', () => {
    expect(pickLanguage(undefined, ['pt-BR', 'en-US'])).toBe('pt-BR');
    expect(pickLanguage(undefined, ['pt-PT'])).toBe('pt-BR');
    expect(pickLanguage(undefined, ['fr-FR', 'es-MX', 'en-US'])).toBe('es');
  });
  it('falls back to English', () => {
    expect(pickLanguage('klingon', ['fr-FR'])).toBe('en');
    expect(pickLanguage(null, [])).toBe('en');
  });
});
