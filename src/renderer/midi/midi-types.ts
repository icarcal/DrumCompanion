export interface MIDIDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  state: 'connected' | 'disconnected';
}

export interface MIDINoteEvent {
  note: number;
  velocity: number;
  channel: number;
  type: 'noteon' | 'noteoff';
  timestamp: number;
}

export interface MIDIControlEvent {
  controller: number;
  value: number;
  channel: number;
  timestamp: number;
}

export interface MIDIStateChangeEvent {
  device: MIDIDeviceInfo;
  type: 'connected' | 'disconnected';
}

export type NoteCallback = (event: MIDINoteEvent) => void;

export type ControlCallback = (event: MIDIControlEvent) => void;

export type StateChangeCallback = (event: MIDIStateChangeEvent) => void;
