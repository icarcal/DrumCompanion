import type { DeviceSelector } from './device-selector';
import type { MappingEditor } from './mapping-editor';
import { button, el } from './dom';
import { t } from '../i18n/i18n';

export class SettingsPanel {
  private readonly panel = el('div', 'settings-panel');
  private readonly toggleBtn: HTMLButtonElement;
  private isOpen = false;
  private readonly openCbs: (() => void)[] = [];

  constructor(
    container: HTMLElement,
    private readonly deviceSelector: DeviceSelector,
    soundContainer: HTMLElement,
    private readonly mappingEditor: MappingEditor,
    profilesContainer?: HTMLElement,
    toggleHost: HTMLElement = container,
    general: [title: string, content: HTMLElement][] = [],
  ) {
    this.toggleBtn = button('settings-toggle', t('Settings'), () => this.toggle(), t('Settings'));
    toggleHost.appendChild(this.toggleBtn);

    this.panel.appendChild(el('h2', 'settings-heading', t('Settings')));
    for (const [title, content] of general) this.section(title, content);
    this.section(t('MIDI Device'), deviceSelector.element, 'device-selector-wrapper');
    this.section(t('Sound'), soundContainer);
    if (profilesContainer) this.section(t('Mapping profiles'), profilesContainer);
    this.section(t('Advanced: MIDI Mapping'), mappingEditor.element, 'mapping-editor-wrapper');
    container.appendChild(this.panel);

    document.addEventListener('pointerdown', this.handleOutsidePointer);
  }

  private section(title: string, content: HTMLElement, className?: string): void {
    if (className) content.classList.add(className);
    const section = el('div', 'settings-section');
    section.append(el('h3', '', title), content);
    this.panel.appendChild(section);
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open(): void {
    this.isOpen = true;
    this.panel.classList.add('open');
    for (const cb of this.openCbs) cb();
  }

  onOpen(cb: () => void): void {
    this.openCbs.push(cb);
  }

  close(): void {
    this.isOpen = false;
    this.panel.classList.remove('open');
  }

  isVisible(): boolean {
    return this.isOpen;
  }

  private handleOutsidePointer = (event: Event): void => {
    if (!this.isOpen) return;
    const target = event.target as Node | null;
    if (target && (this.panel.contains(target) || this.toggleBtn.contains(target))) return;
    this.close();
  };

  destroy(): void {
    document.removeEventListener('pointerdown', this.handleOutsidePointer);
    this.panel.remove();
    this.toggleBtn.remove();
    this.deviceSelector.destroy();
    this.mappingEditor.destroy();
  }
}
