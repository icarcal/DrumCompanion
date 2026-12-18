import type { MIDIDeviceInfo } from '../midi/midi-types';

declare global {
  interface Window {
    electronAPI: {
      saveSettings: (key: string, value: unknown) => Promise<void>;
      loadSettings: (key: string) => Promise<unknown>;
      listKits: () => Promise<{ id: string; name: string; credits: string }[]>;
    };
  }
}

export class DeviceSelector {
  private container: HTMLElement;
  private select: HTMLSelectElement;
  private onSelect: ((deviceId: string) => void) | null = null;
  private lastDeviceId: string | null = null;

  constructor(container: HTMLElement) {
    this.container = container;

    this.select = document.createElement('select');
    this.select.classList.add('device-selector');

    this.addDefaultOption();
    this.container.appendChild(this.select);

    this.select.addEventListener('change', this.handleChange);

    // Restore last used device asynchronously
    this.restoreLastDevice();
  }

  private addDefaultOption(): void {
    const defaultOpt = document.createElement('option');
    defaultOpt.value = '';
    defaultOpt.textContent = 'Select MIDI Device...';
    defaultOpt.disabled = true;
    defaultOpt.selected = true;
    this.select.appendChild(defaultOpt);
  }

  private handleChange = (): void => {
    const deviceId = this.select.value;
    if (deviceId) {
      this.onSelect?.(deviceId);
      window.electronAPI.saveSettings('lastDeviceId', deviceId);
    }
  };

  private async restoreLastDevice(): Promise<void> {
    try {
      const lastId = await window.electronAPI.loadSettings('lastDeviceId');
      if (typeof lastId === 'string' && lastId) {
        this.lastDeviceId = lastId;
        // If the option already exists, select it
        this.trySelectLastDevice();
      }
    } catch {
      // Ignore errors loading settings
    }
  }

  private trySelectLastDevice(): void {
    if (!this.lastDeviceId) return;

    const options = Array.from(this.select.options);
    const match = options.find((opt) => opt.value === this.lastDeviceId);
    if (match) {
      this.select.value = this.lastDeviceId;
    }
  }

  updateDevices(devices: MIDIDeviceInfo[]): void {
    const current = this.select.value;

    // Remove all options except the default
    while (this.select.options.length > 1) {
      this.select.remove(1);
    }

    for (const device of devices) {
      const option = document.createElement('option');
      option.value = device.id;
      option.textContent = device.name;
      this.select.appendChild(option);
    }

    // Pick automatically: keep the current device, else the last used one,
    // else the first connected device.
    const connected = devices.filter((d) => d.state !== 'disconnected');
    const pick =
      connected.find((d) => d.id === current) ??
      connected.find((d) => d.id === this.lastDeviceId) ??
      connected[0];
    this.select.value = pick ? pick.id : '';
  }

  onDeviceSelect(callback: (deviceId: string) => void): void {
    this.onSelect = callback;
  }

  getSelectedDeviceId(): string | null {
    const value = this.select.value;
    return value || null;
  }

  setSelectedDeviceId(deviceId: string): void {
    this.select.value = deviceId;
  }

  destroy(): void {
    this.select.removeEventListener('change', this.handleChange);
    this.onSelect = null;
    if (this.select.parentNode) {
      this.select.parentNode.removeChild(this.select);
    }
  }
}
