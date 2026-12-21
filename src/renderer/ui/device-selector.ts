import type { MIDIDeviceInfo } from '../midi/midi-types';
import type {} from '../../shared/ipc';
import { option } from './dom';
import { t } from '../i18n/i18n';

export class DeviceSelector {
  private select: HTMLSelectElement;
  private onSelect: ((deviceId: string) => void) | null = null;
  private lastDeviceId: string | null = null;

  constructor(readonly element: HTMLElement) {
    this.select = document.createElement('select');
    this.select.classList.add('device-selector');

    this.addDefaultOption();
    this.element.appendChild(this.select);

    this.select.addEventListener('change', this.handleChange);

    this.restoreLastDevice();
  }

  private addDefaultOption(): void {
    const defaultOpt = option('', t('Select MIDI Device...'));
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
        this.trySelectLastDevice();
      }
    } catch {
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

    while (this.select.options.length > 1) {
      this.select.remove(1);
    }

    for (const device of devices) {
      this.select.appendChild(option(device.id, device.name));
    }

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

  destroy(): void {
    this.select.removeEventListener('change', this.handleChange);
    this.onSelect = null;
    if (this.select.parentNode) {
      this.select.parentNode.removeChild(this.select);
    }
  }
}
