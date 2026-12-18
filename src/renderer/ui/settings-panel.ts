import { DeviceSelector } from './device-selector';
import { MappingEditor } from './mapping-editor';

export class SettingsPanel {
  private container: HTMLElement;
  private panel: HTMLElement;
  private toggleBtn: HTMLButtonElement;
  private isOpen: boolean = false;
  private readonly openCbs: (() => void)[] = [];
  private deviceSelector: DeviceSelector;
  private mappingEditor: MappingEditor;

  constructor(
    container: HTMLElement,
    deviceSelector: DeviceSelector,
    soundContainer: HTMLElement,
    mappingEditor: MappingEditor,
    profilesContainer?: HTMLElement,
  ) {
    this.container = container;
    this.deviceSelector = deviceSelector;
    this.mappingEditor = mappingEditor;

    // Create toggle button
    this.toggleBtn = document.createElement('button');
    this.toggleBtn.classList.add('settings-toggle');
    this.toggleBtn.textContent = '\u2699'; // ⚙ gear icon
    this.toggleBtn.title = 'Settings';
    this.toggleBtn.addEventListener('click', this.handleToggleClick);
    this.container.appendChild(this.toggleBtn);

    // Create panel
    this.panel = document.createElement('div');
    this.panel.classList.add('settings-panel');

    // Add a heading
    const heading = document.createElement('h2');
    heading.textContent = 'Settings';
    heading.classList.add('settings-heading');
    this.panel.appendChild(heading);

    // Device selector section
    const deviceSection = document.createElement('div');
    deviceSection.classList.add('settings-section');
    const deviceLabel = document.createElement('h3');
    deviceLabel.textContent = 'MIDI Device';
    deviceSection.appendChild(deviceLabel);

    // Move the device selector's container content into the panel
    // We re-parent the select element from the device selector's container
    const selectorContainer = document.createElement('div');
    selectorContainer.classList.add('device-selector-wrapper');
    // Transfer children from the device selector's original container
    while (deviceSelector['container'].firstChild) {
      selectorContainer.appendChild(deviceSelector['container'].firstChild);
    }
    deviceSection.appendChild(selectorContainer);
    // Update the device selector's reference to the new container
    deviceSelector['container'] = selectorContainer;

    this.panel.appendChild(deviceSection);

    // Sound section: SoundSettings re-renders into its own container, so mount it as is.
    const soundSection = document.createElement('div');
    soundSection.classList.add('settings-section');
    const soundLabel = document.createElement('h3');
    soundLabel.textContent = 'Sound';
    soundSection.appendChild(soundLabel);
    soundContainer.classList.add('sound-settings-wrapper');
    soundSection.appendChild(soundContainer);
    this.panel.appendChild(soundSection);

    // Mapping profiles section (optional): the panel renders into its own container.
    if (profilesContainer) {
      const profilesSection = document.createElement('div');
      profilesSection.classList.add('settings-section');
      const profilesLabel = document.createElement('h3');
      profilesLabel.textContent = 'Mapping profiles';
      profilesSection.appendChild(profilesLabel);
      profilesContainer.classList.add('mapping-profiles-wrapper');
      profilesSection.appendChild(profilesContainer);
      this.panel.appendChild(profilesSection);
    }

    // Mapping editor section
    const mappingSection = document.createElement('div');
    mappingSection.classList.add('settings-section');
    const mappingLabel = document.createElement('h3');
    mappingLabel.textContent = 'Advanced: MIDI Mapping';
    mappingSection.appendChild(mappingLabel);

    const editorContainer = document.createElement('div');
    editorContainer.classList.add('mapping-editor-wrapper');
    // Transfer children from the mapping editor's original container
    while (mappingEditor['container'].firstChild) {
      editorContainer.appendChild(mappingEditor['container'].firstChild);
    }
    mappingSection.appendChild(editorContainer);
    // Update the mapping editor's reference to the new container
    mappingEditor['container'] = editorContainer;

    this.panel.appendChild(mappingSection);

    this.container.appendChild(this.panel);

    // Start closed; clicking anywhere outside the panel (and its gear button) closes it.
    this.close();
    document.addEventListener('pointerdown', this.handleOutsidePointer);
  }

  private handleToggleClick = (): void => {
    this.toggle();
  };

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

  /** Called whenever the panel opens (e.g. to close the Customize kit drawer). */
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
    this.toggleBtn.removeEventListener('click', this.handleToggleClick);
    if (this.panel.parentNode) {
      this.panel.parentNode.removeChild(this.panel);
    }
    if (this.toggleBtn.parentNode) {
      this.toggleBtn.parentNode.removeChild(this.toggleBtn);
    }
    this.deviceSelector.destroy();
    this.mappingEditor.destroy();
  }
}
