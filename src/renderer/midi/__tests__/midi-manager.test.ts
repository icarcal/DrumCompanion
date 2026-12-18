import { MIDIManager } from '../midi-manager';
import { MIDINoteEvent, MIDIDeviceInfo } from '../midi-types';

// --- Web MIDI API Mocks ---

class MockMIDIInput {
  id: string;
  name: string;
  manufacturer: string;
  state: string;
  type = 'input' as const;
  connection = 'closed' as string;
  private listeners: Map<string, Set<(e: unknown) => void>> = new Map();

  constructor(id: string, name: string, manufacturer = 'TestCorp', state = 'connected') {
    this.id = id;
    this.name = name;
    this.manufacturer = manufacturer;
    this.state = state;
  }

  addEventListener(type: string, listener: (e: unknown) => void): void {
    if (!this.listeners.has(type)) {
      this.listeners.set(type, new Set());
    }
    this.listeners.get(type)!.add(listener);
  }

  removeEventListener(type: string, listener: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  // Helper to simulate a MIDI message
  simulateMessage(data: number[], timestamp = performance.now()): void {
    const event = { data: new Uint8Array(data), timeStamp: timestamp };
    this.listeners.get('midimessage')?.forEach(fn => fn(event));
  }
}

function createMockMIDIAccess(inputs: MockMIDIInput[]) {
  const inputMap = new Map<string, MockMIDIInput>();
  inputs.forEach(inp => inputMap.set(inp.id, inp));

  const stateChangeListeners = new Set<(e: unknown) => void>();

  const access = {
    inputs: inputMap,
    outputs: new Map(),
    addEventListener(type: string, listener: (e: unknown) => void) {
      if (type === 'statechange') {
        stateChangeListeners.add(listener);
      }
    },
    removeEventListener(type: string, listener: (e: unknown) => void) {
      if (type === 'statechange') {
        stateChangeListeners.delete(listener);
      }
    },
    // Helper for tests
    simulateStateChange(port: MockMIDIInput) {
      stateChangeListeners.forEach(fn => fn({ port }));
    },
  };

  return access;
}

// --- Tests ---

describe('MIDIManager', () => {
  let manager: MIDIManager;
  let mockInput1: MockMIDIInput;
  let mockInput2: MockMIDIInput;
  let mockAccess: ReturnType<typeof createMockMIDIAccess>;

  beforeEach(() => {
    mockInput1 = new MockMIDIInput('input-1', 'Roland TD-17', 'Roland');
    mockInput2 = new MockMIDIInput('input-2', 'Alesis Nitro', 'Alesis');
    mockAccess = createMockMIDIAccess([mockInput1, mockInput2]);

    Object.defineProperty(navigator, 'requestMIDIAccess', {
      value: jest.fn().mockResolvedValue(mockAccess),
      writable: true,
      configurable: true,
    });

    manager = new MIDIManager();
  });

  afterEach(() => {
    manager.destroy();
  });

  describe('initialize', () => {
    it('should request MIDI access with sysex enabled', async () => {
      await manager.initialize();
      expect(navigator.requestMIDIAccess).toHaveBeenCalledWith({ sysex: true });
    });
  });

  describe('getDevices', () => {
    it('should detect and list all MIDI input devices', async () => {
      await manager.initialize();
      const devices = manager.getDevices();

      expect(devices).toHaveLength(2);
      expect(devices).toEqual<MIDIDeviceInfo[]>([
        { id: 'input-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
        { id: 'input-2', name: 'Alesis Nitro', manufacturer: 'Alesis', state: 'connected' },
      ]);
    });

    it('should return empty array before initialization', () => {
      const devices = manager.getDevices();
      expect(devices).toEqual([]);
    });
  });

  describe('selectDevice', () => {
    it('should connect to the specified device by id', async () => {
      await manager.initialize();
      manager.selectDevice('input-1');

      const noteCallback = jest.fn();
      manager.onNote(noteCallback);

      // Simulate note on from device 1
      mockInput1.simulateMessage([0x90, 60, 100], 1000);
      expect(noteCallback).toHaveBeenCalledTimes(1);
    });

    it('should not receive messages from unselected devices', async () => {
      await manager.initialize();
      manager.selectDevice('input-1');

      const noteCallback = jest.fn();
      manager.onNote(noteCallback);

      // Simulate note on from device 2 (not selected)
      mockInput2.simulateMessage([0x90, 60, 100], 1000);
      expect(noteCallback).not.toHaveBeenCalled();
    });

    it('should disconnect from previous device when selecting a new one', async () => {
      await manager.initialize();

      const noteCallback = jest.fn();
      manager.onNote(noteCallback);

      manager.selectDevice('input-1');
      manager.selectDevice('input-2');

      // Messages from old device should be ignored
      mockInput1.simulateMessage([0x90, 60, 100], 1000);
      expect(noteCallback).not.toHaveBeenCalled();

      // Messages from new device should arrive
      mockInput2.simulateMessage([0x90, 62, 80], 2000);
      expect(noteCallback).toHaveBeenCalledTimes(1);
    });

    it('should throw when selecting a non-existent device', async () => {
      await manager.initialize();
      expect(() => manager.selectDevice('no-such-device')).toThrow();
    });
  });

  describe('note parsing', () => {
    beforeEach(async () => {
      await manager.initialize();
      manager.selectDevice('input-1');
    });

    it('should parse note on events correctly (status 0x90)', () => {
      const callback = jest.fn();
      manager.onNote(callback);

      mockInput1.simulateMessage([0x90, 60, 100], 5000);

      expect(callback).toHaveBeenCalledWith<[MIDINoteEvent]>({
        note: 60,
        velocity: 100,
        channel: 0,
        type: 'noteon',
        timestamp: 5000,
      });
    });

    it('should parse note off events correctly (status 0x80)', () => {
      const callback = jest.fn();
      manager.onNote(callback);

      mockInput1.simulateMessage([0x80, 60, 64], 6000);

      expect(callback).toHaveBeenCalledWith<[MIDINoteEvent]>({
        note: 60,
        velocity: 64,
        channel: 0,
        type: 'noteoff',
        timestamp: 6000,
      });
    });

    it('should treat note on with velocity 0 as note off', () => {
      const callback = jest.fn();
      manager.onNote(callback);

      mockInput1.simulateMessage([0x90, 48, 0], 7000);

      expect(callback).toHaveBeenCalledWith<[MIDINoteEvent]>({
        note: 48,
        velocity: 0,
        channel: 0,
        type: 'noteoff',
        timestamp: 7000,
      });
    });

    it('should extract channel correctly from status byte lower nibble', () => {
      const callback = jest.fn();
      manager.onNote(callback);

      // Channel 9 (0x99 = note on, channel 9)
      mockInput1.simulateMessage([0x99, 36, 127], 8000);

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 9, type: 'noteon' }),
      );
    });

    it('should extract channel from note off status byte', () => {
      const callback = jest.fn();
      manager.onNote(callback);

      // Channel 5 (0x85 = note off, channel 5)
      mockInput1.simulateMessage([0x85, 42, 0], 9000);

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ channel: 5, type: 'noteoff' }),
      );
    });

    it('should ignore non-note MIDI messages', () => {
      const callback = jest.fn();
      manager.onNote(callback);

      // Control change (0xB0) should be ignored
      mockInput1.simulateMessage([0xB0, 1, 64], 10000);
      // Program change (0xC0) should be ignored
      mockInput1.simulateMessage([0xC0, 5], 10001);

      expect(callback).not.toHaveBeenCalled();
    });
  });

  describe('control change', () => {
    beforeEach(async () => {
      await manager.initialize();
      manager.selectDevice('input-1');
    });

    it('emits control change for 0xB0 messages', () => {
      const callback = jest.fn();
      manager.onControlChange(callback);

      mockInput1.simulateMessage([0xB0, 4, 90], 1000);

      expect(callback).toHaveBeenCalledWith(
        expect.objectContaining({ controller: 4, value: 90, channel: 0 }),
      );
    });

    it('reports channel for control change', () => {
      const callback = jest.fn();
      manager.onControlChange(callback);

      mockInput1.simulateMessage([0xB9, 4, 10], 1000);

      expect(callback).toHaveBeenCalledWith(expect.objectContaining({ channel: 9 }));
    });

    it('does not emit notes for control change', () => {
      const noteCallback = jest.fn();
      manager.onNote(noteCallback);

      mockInput1.simulateMessage([0xB0, 4, 90], 1000);

      expect(noteCallback).not.toHaveBeenCalled();
    });
  });

  describe('multiple callbacks', () => {
    it('should support multiple note callbacks', async () => {
      await manager.initialize();
      manager.selectDevice('input-1');

      const callback1 = jest.fn();
      const callback2 = jest.fn();
      manager.onNote(callback1);
      manager.onNote(callback2);

      mockInput1.simulateMessage([0x90, 60, 100], 1000);

      expect(callback1).toHaveBeenCalledTimes(1);
      expect(callback2).toHaveBeenCalledTimes(1);
    });
  });

  describe('state change', () => {
    it('should fire state change callback on device connect', async () => {
      await manager.initialize();

      const stateCallback = jest.fn();
      manager.onStateChange(stateCallback);

      const newInput = new MockMIDIInput('input-3', 'New Device', 'NewCorp', 'connected');
      mockAccess.inputs.set('input-3', newInput);
      mockAccess.simulateStateChange(newInput);

      expect(stateCallback).toHaveBeenCalledWith({
        device: {
          id: 'input-3',
          name: 'New Device',
          manufacturer: 'NewCorp',
          state: 'connected',
        },
        type: 'connected',
      });
    });

    it('should fire state change callback on device disconnect', async () => {
      await manager.initialize();

      const stateCallback = jest.fn();
      manager.onStateChange(stateCallback);

      mockInput1.state = 'disconnected';
      mockAccess.simulateStateChange(mockInput1);

      expect(stateCallback).toHaveBeenCalledWith({
        device: {
          id: 'input-1',
          name: 'Roland TD-17',
          manufacturer: 'Roland',
          state: 'disconnected',
        },
        type: 'disconnected',
      });
    });
  });

  describe('destroy', () => {
    it('should clean up so no callbacks fire after destroy', async () => {
      await manager.initialize();
      manager.selectDevice('input-1');

      const noteCallback = jest.fn();
      const stateCallback = jest.fn();
      manager.onNote(noteCallback);
      manager.onStateChange(stateCallback);

      manager.destroy();

      mockInput1.simulateMessage([0x90, 60, 100], 1000);
      mockAccess.simulateStateChange(mockInput1);

      expect(noteCallback).not.toHaveBeenCalled();
      expect(stateCallback).not.toHaveBeenCalled();
    });
  });
});
