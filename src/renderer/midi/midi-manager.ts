import {
  ControlCallback,
  MIDIControlEvent,
  MIDIDeviceInfo,
  MIDINoteEvent,
  MIDIStateChangeEvent,
  NoteCallback,
  StateChangeCallback,
} from './midi-types';

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const CONTROL_CHANGE = 0xb0;

export class MIDIManager {
  private access: MIDIAccess | null = null;
  private selectedInput: MIDIInput | null = null;
  private noteCallbacks: NoteCallback[] = [];
  private controlCallbacks: ControlCallback[] = [];
  private stateChangeCallbacks: StateChangeCallback[] = [];
  private boundOnMessage: ((e: MIDIMessageEvent) => void) | null = null;
  private boundOnStateChange: ((e: MIDIConnectionEvent) => void) | null = null;

  async initialize(): Promise<void> {
    this.access = await navigator.requestMIDIAccess({ sysex: true });
    this.boundOnStateChange = this.handleStateChange.bind(this);
    this.access.addEventListener('statechange', this.boundOnStateChange as EventListener);
  }

  getDevices(): MIDIDeviceInfo[] {
    if (!this.access) return [];

    const devices: MIDIDeviceInfo[] = [];
    this.access.inputs.forEach((input) => {
      devices.push({
        id: input.id,
        name: input.name ?? '',
        manufacturer: input.manufacturer ?? '',
        state: input.state as 'connected' | 'disconnected',
      });
    });
    return devices;
  }

  selectDevice(deviceId: string): void {
    if (!this.access) {
      throw new Error('MIDIManager not initialized. Call initialize() first.');
    }

    const input = this.access.inputs.get(deviceId);
    if (!input) {
      throw new Error(`MIDI device not found: ${deviceId}`);
    }

    // Disconnect from previous device
    this.disconnectCurrentDevice();

    this.selectedInput = input;
    this.boundOnMessage = this.handleMessage.bind(this);
    this.selectedInput.addEventListener('midimessage', this.boundOnMessage as EventListener);
  }

  onNote(callback: NoteCallback): void {
    this.noteCallbacks.push(callback);
  }

  onControlChange(callback: ControlCallback): void {
    this.controlCallbacks.push(callback);
  }

  onStateChange(callback: StateChangeCallback): void {
    this.stateChangeCallbacks.push(callback);
  }

  destroy(): void {
    this.disconnectCurrentDevice();

    if (this.access && this.boundOnStateChange) {
      this.access.removeEventListener('statechange', this.boundOnStateChange as EventListener);
    }

    this.noteCallbacks = [];
    this.controlCallbacks = [];
    this.stateChangeCallbacks = [];
    this.access = null;
    this.boundOnStateChange = null;
  }

  private disconnectCurrentDevice(): void {
    if (this.selectedInput && this.boundOnMessage) {
      this.selectedInput.removeEventListener('midimessage', this.boundOnMessage as EventListener);
      this.selectedInput = null;
      this.boundOnMessage = null;
    }
  }

  private handleMessage(e: MIDIMessageEvent): void {
    const data = e.data;
    if (!data || data.length < 3) return;

    const statusByte = data[0];
    const highNibble = statusByte & 0xf0;
    const channel = statusByte & 0x0f;
    const note = data[1];
    const velocity = data[2];

    if (highNibble === CONTROL_CHANGE) {
      const controlEvent: MIDIControlEvent = {
        controller: data[1],
        value: data[2],
        channel,
        timestamp: e.timeStamp,
      };
      for (const cb of this.controlCallbacks) {
        cb(controlEvent);
      }
      return;
    }

    let type: 'noteon' | 'noteoff';

    if (highNibble === NOTE_ON) {
      type = velocity === 0 ? 'noteoff' : 'noteon';
    } else if (highNibble === NOTE_OFF) {
      type = 'noteoff';
    } else {
      // Not a note message; ignore
      return;
    }

    const event: MIDINoteEvent = {
      note,
      velocity,
      channel,
      type,
      timestamp: e.timeStamp,
    };

    for (const cb of this.noteCallbacks) {
      cb(event);
    }
  }

  private handleStateChange(e: MIDIConnectionEvent): void {
    const port = e.port;
    if (!port) return;

    const device: MIDIDeviceInfo = {
      id: port.id,
      name: port.name ?? '',
      manufacturer: port.manufacturer ?? '',
      state: port.state as 'connected' | 'disconnected',
    };

    const event: MIDIStateChangeEvent = {
      device,
      type: port.state as 'connected' | 'disconnected',
    };

    for (const cb of this.stateChangeCallbacks) {
      cb(event);
    }
  }
}
