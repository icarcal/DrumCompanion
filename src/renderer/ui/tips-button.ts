/** A small "i" button that shows a popover of tips; closes on outside click or Escape. */
export class TipsButton {
  private readonly root: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly popover: HTMLElement;

  constructor(host: HTMLElement, title: string, tips: string[]) {
    this.root = document.createElement('div');
    this.root.className = 'tips';

    this.button = document.createElement('button');
    this.button.type = 'button';
    this.button.className = 'tips-button';
    this.button.textContent = 'i';
    this.button.setAttribute('aria-label', title);
    this.button.setAttribute('aria-expanded', 'false');
    this.button.title = title;
    this.button.addEventListener('click', this.toggle);

    this.popover = document.createElement('div');
    this.popover.className = 'tips-popover';
    this.popover.hidden = true;
    const heading = document.createElement('h2');
    heading.textContent = title;
    const list = document.createElement('ul');
    for (const tip of tips) {
      const li = document.createElement('li');
      li.textContent = tip;
      list.appendChild(li);
    }
    this.popover.append(heading, list);

    this.root.append(this.button, this.popover);
    host.appendChild(this.root);

    document.addEventListener('pointerdown', this.onOutside);
    document.addEventListener('keydown', this.onKey);
  }

  private setOpen(open: boolean): void {
    this.popover.hidden = !open;
    this.button.setAttribute('aria-expanded', String(open));
  }

  private toggle = (): void => this.setOpen(this.popover.hidden);

  private onOutside = (event: Event): void => {
    if (this.popover.hidden) return;
    if (event.target instanceof Node && this.root.contains(event.target)) return;
    this.setOpen(false);
  };

  private onKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') this.setOpen(false);
  };

  destroy(): void {
    document.removeEventListener('pointerdown', this.onOutside);
    document.removeEventListener('keydown', this.onKey);
    this.root.remove();
  }
}
