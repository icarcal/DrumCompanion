import { TipsButton } from '../tips-button';

describe('TipsButton', () => {
  let host: HTMLElement;
  let tips: TipsButton;

  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    tips = new TipsButton(host, 'Mapping tips', ['First tip', 'Second tip']);
  });

  afterEach(() => {
    tips.destroy();
    host.remove();
  });

  const button = () => host.querySelector('.tips-button') as HTMLButtonElement;
  const popover = () => host.querySelector('.tips-popover') as HTMLElement;

  it('renders an "i" button and a hidden popover with the tips', () => {
    expect(button().textContent).toBe('i');
    expect(button().getAttribute('aria-label')).toBe('Mapping tips');
    expect(popover().hidden).toBe(true);
    expect(popover().querySelector('h2')!.textContent).toBe('Mapping tips');
    expect(Array.from(popover().querySelectorAll('li')).map((li) => li.textContent)).toEqual(['First tip', 'Second tip']);
  });

  it('opens and closes when the button is clicked', () => {
    button().click();
    expect(popover().hidden).toBe(false);
    expect(button().getAttribute('aria-expanded')).toBe('true');
    button().click();
    expect(popover().hidden).toBe(true);
    expect(button().getAttribute('aria-expanded')).toBe('false');
  });

  it('closes on a pointerdown outside, but not inside the popover', () => {
    button().click();
    popover().dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(popover().hidden).toBe(false);
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(popover().hidden).toBe(true);
  });

  it('closes on Escape', () => {
    button().click();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(popover().hidden).toBe(true);
  });

  it('destroy removes the elements and listeners', () => {
    tips.destroy();
    expect(host.querySelector('.tips-button')).toBeNull();
    expect(() => document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }))).not.toThrow();
  });
});
