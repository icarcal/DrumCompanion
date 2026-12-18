import { DeviceSelector } from '../device-selector';
import { MappingEditor } from '../mapping-editor';
import { SettingsPanel } from '../settings-panel';
import type { MIDIDeviceInfo } from '../../midi/midi-types';
import type { DrumMap, DrumPieceId } from '../../drums/drum-types';
import { GM_DRUM_MAP, YAMAHA_DTX_MAP, DRUM_PIECES } from '../../drums/drum-map';

// --- Mock electronAPI ---
beforeEach(() => {
  (window as any).electronAPI = {
    saveSettings: jest.fn().mockResolvedValue(undefined),
    loadSettings: jest.fn().mockResolvedValue(null),
  };
});

afterEach(() => {
  delete (window as any).electronAPI;
});

// --- DeviceSelector Tests ---

describe('DeviceSelector', () => {
  let container: HTMLElement;
  let selector: DeviceSelector;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    selector = new DeviceSelector(container);
  });

  afterEach(() => {
    selector.destroy();
    document.body.removeChild(container);
  });

  it('renders a select element inside the container', () => {
    const selectEl = container.querySelector('select');
    expect(selectEl).not.toBeNull();
  });

  it('has a default "Select MIDI Device..." option', () => {
    const selectEl = container.querySelector('select')!;
    const defaultOption = selectEl.options[0];
    expect(defaultOption).toBeDefined();
    expect(defaultOption.textContent).toBe('Select MIDI Device...');
    expect(defaultOption.value).toBe('');
    expect(defaultOption.disabled).toBe(true);
  });

  it('updates with a list of devices', () => {
    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
      { id: 'dev-2', name: 'Alesis Nitro', manufacturer: 'Alesis', state: 'connected' },
    ];

    selector.updateDevices(devices);

    const selectEl = container.querySelector('select')!;
    // Default option + 2 device options
    expect(selectEl.options.length).toBe(3);
    expect(selectEl.options[1].value).toBe('dev-1');
    expect(selectEl.options[1].textContent).toBe('Roland TD-17');
    expect(selectEl.options[2].value).toBe('dev-2');
    expect(selectEl.options[2].textContent).toBe('Alesis Nitro');
  });

  it('fires callback on device selection', () => {
    const callback = jest.fn();
    selector.onDeviceSelect(callback);

    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
    ];
    selector.updateDevices(devices);

    const selectEl = container.querySelector('select')!;
    selectEl.value = 'dev-1';
    selectEl.dispatchEvent(new Event('change'));

    expect(callback).toHaveBeenCalledWith('dev-1');
  });

  it('saves last used device on selection', () => {
    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
    ];
    selector.updateDevices(devices);

    const selectEl = container.querySelector('select')!;
    selectEl.value = 'dev-1';
    selectEl.dispatchEvent(new Event('change'));

    expect((window as any).electronAPI.saveSettings).toHaveBeenCalledWith(
      'lastDeviceId',
      'dev-1',
    );
  });

  it('handles empty device list', () => {
    selector.updateDevices([]);

    const selectEl = container.querySelector('select')!;
    // Only the default option should remain
    expect(selectEl.options.length).toBe(1);
  });

  it('returns null when no device is selected', () => {
    expect(selector.getSelectedDeviceId()).toBeNull();
  });

  it('returns the selected device id', () => {
    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
    ];
    selector.updateDevices(devices);
    selector.setSelectedDeviceId('dev-1');

    expect(selector.getSelectedDeviceId()).toBe('dev-1');
  });

  it('setSelectedDeviceId sets the select value', () => {
    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
      { id: 'dev-2', name: 'Alesis Nitro', manufacturer: 'Alesis', state: 'connected' },
    ];
    selector.updateDevices(devices);
    selector.setSelectedDeviceId('dev-2');

    const selectEl = container.querySelector('select')!;
    expect(selectEl.value).toBe('dev-2');
  });

  it('restores last used device on initialization', async () => {
    (window as any).electronAPI.loadSettings.mockResolvedValue('dev-1');

    const container2 = document.createElement('div');
    document.body.appendChild(container2);
    const selector2 = new DeviceSelector(container2);

    // Need to update devices so the option exists
    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
    ];

    // Wait for the async loadSettings to complete
    await new Promise((resolve) => setTimeout(resolve, 10));

    selector2.updateDevices(devices);

    const selectEl = container2.querySelector('select')!;
    expect(selectEl.value).toBe('dev-1');

    selector2.destroy();
    document.body.removeChild(container2);
  });

  it('auto-selects the first connected device when nothing was used before', () => {
    selector.updateDevices([
      { id: 'dev-off', name: 'Old Pad', manufacturer: 'X', state: 'disconnected' },
      { id: 'dtx', name: 'DTX Drums', manufacturer: 'Yamaha', state: 'connected' },
    ]);

    expect(selector.getSelectedDeviceId()).toBe('dtx');
  });

  it('prefers the last used device over the first one', async () => {
    (window as any).electronAPI.loadSettings.mockResolvedValue('dev-2');
    const container2 = document.createElement('div');
    document.body.appendChild(container2);
    const selector2 = new DeviceSelector(container2);
    await new Promise((resolve) => setTimeout(resolve, 10));

    selector2.updateDevices([
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
      { id: 'dev-2', name: 'DTX Drums', manufacturer: 'Yamaha', state: 'connected' },
    ]);

    expect(selector2.getSelectedDeviceId()).toBe('dev-2');
    selector2.destroy();
    document.body.removeChild(container2);
  });

  it('keeps the current device when the list refreshes', () => {
    const devices: MIDIDeviceInfo[] = [
      { id: 'dev-1', name: 'Roland TD-17', manufacturer: 'Roland', state: 'connected' },
      { id: 'dev-2', name: 'DTX Drums', manufacturer: 'Yamaha', state: 'connected' },
    ];
    selector.updateDevices(devices);
    selector.setSelectedDeviceId('dev-2');

    selector.updateDevices(devices);

    expect(selector.getSelectedDeviceId()).toBe('dev-2');
  });

  it('selects a newly plugged device after the previous one disappears', () => {
    selector.updateDevices([]);
    expect(selector.getSelectedDeviceId()).toBeNull();

    selector.updateDevices([
      { id: 'dtx', name: 'DTX Drums', manufacturer: 'Yamaha', state: 'connected' },
    ]);

    expect(selector.getSelectedDeviceId()).toBe('dtx');
  });

  it('destroy removes the select element from container', () => {
    selector.destroy();
    const selectEl = container.querySelector('select');
    expect(selectEl).toBeNull();
  });
});

// --- MappingEditor Tests ---

describe('MappingEditor', () => {
  let container: HTMLElement;
  let editor: MappingEditor;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    editor = new MappingEditor(container, GM_DRUM_MAP);
  });

  afterEach(() => {
    editor.destroy();
    document.body.removeChild(container);
  });

  it('setMap replaces the map and refreshes notes without notifying', () => {
    editor.render();
    const cb = jest.fn();
    editor.onMapChange(cb);
    editor.setMap({ name: 'Custom', noteToPiece: new Map<number, DrumPieceId>([[60, 'kick'], [61, 'kick']]) });
    const kickRow = container.querySelector('tr[data-piece-id="kick"] .note-cell');
    expect(kickRow!.textContent).toBe('60, 61');
    expect(editor.getCurrentMap().noteToPiece.get(36)).toBeUndefined();
    expect(cb).not.toHaveBeenCalled();
  });

  it('renders a table with all drum pieces', () => {
    editor.render();
    const rows = container.querySelectorAll('table tbody tr');
    expect(rows.length).toBe(DRUM_PIECES.length);
  });

  it('renders table with correct column headers', () => {
    editor.render();
    const headers = container.querySelectorAll('table thead th');
    expect(headers.length).toBe(3);
    expect(headers[0].textContent).toBe('Drum Piece');
    expect(headers[1].textContent).toBe('MIDI Note(s)');
    expect(headers[2].textContent).toBe('Actions');
  });

  it('displays drum piece names in the table', () => {
    editor.render();
    const firstRowCells = container.querySelectorAll('table tbody tr:first-child td');
    // First cell should be the drum piece name
    expect(firstRowCells[0].textContent).toBe('Kick');
  });

  it('displays MIDI note numbers mapped to each piece', () => {
    editor.render();
    // Kick is mapped to note 36 in GM
    const rows = container.querySelectorAll('table tbody tr');
    const kickRow = rows[0];
    const noteCell = kickRow.querySelectorAll('td')[1];
    expect(noteCell.textContent).toContain('36');
  });

  it('has a Learn button for each drum piece', () => {
    editor.render();
    const learnButtons = container.querySelectorAll('table tbody tr button');
    expect(learnButtons.length).toBeGreaterThanOrEqual(DRUM_PIECES.length);
  });

  it('renders a preset selector dropdown', () => {
    editor.render();
    const presetSelect = container.querySelector('.preset-selector') as HTMLSelectElement;
    expect(presetSelect).not.toBeNull();
    expect(presetSelect.tagName).toBe('SELECT');
  });

  it('preset selector has GM, Yamaha DTX, and Custom options', () => {
    editor.render();
    const presetSelect = container.querySelector('.preset-selector') as HTMLSelectElement;
    const options = Array.from(presetSelect.options);
    const values = options.map((opt) => opt.value);
    expect(values).toContain('gm');
    expect(values).toContain('yamaha-dtx');
    expect(values).toContain('custom');
  });

  it('preset selector reflects the initial map preset', () => {
    const container2 = document.createElement('div');
    document.body.appendChild(container2);
    const editor2 = new MappingEditor(container2, YAMAHA_DTX_MAP);

    editor2.render();
    const presetSelect = container2.querySelector('.preset-selector') as HTMLSelectElement;
    expect(presetSelect.value).toBe('yamaha-dtx');

    editor2.destroy();
    document.body.removeChild(container2);
  });

  it('preset selector shows custom when map name is Custom', () => {
    const container2 = document.createElement('div');
    document.body.appendChild(container2);
    const customMap: DrumMap = {
      name: 'Custom',
      noteToPiece: new Map(GM_DRUM_MAP.noteToPiece),
    };
    const editor2 = new MappingEditor(container2, customMap);

    editor2.render();
    const presetSelect = container2.querySelector('.preset-selector') as HTMLSelectElement;
    expect(presetSelect.value).toBe('custom');

    editor2.destroy();
    document.body.removeChild(container2);
  });

  it('switching preset updates the current map', () => {
    editor.render();
    editor.setPreset('yamaha-dtx');
    const map = editor.getCurrentMap();
    expect(map.name).toBe('Yamaha DTX');
  });

  it('getCurrentMap returns the current drum map', () => {
    const map = editor.getCurrentMap();
    expect(map.name).toBe('General MIDI');
    expect(map.noteToPiece.get(36)).toBe('kick');
  });

  it('startMidiLearn activates MIDI Learn for a piece', () => {
    editor.render();
    editor.startMidiLearn('snare');

    // The snare row should have a visual indication of learn mode
    const rows = container.querySelectorAll('table tbody tr');
    const snareRow = rows[1]; // snare is second in DRUM_PIECES
    expect(snareRow.classList.contains('midi-learn-active')).toBe(true);
  });

  it('handleMidiNote during MIDI Learn maps the note to the target piece', () => {
    editor.render();
    editor.startMidiLearn('kick');
    editor.handleMidiNote(99);

    const map = editor.getCurrentMap();
    expect(map.noteToPiece.get(99)).toBe('kick');
  });

  it('handleMidiNote deactivates MIDI Learn after receiving a note', () => {
    editor.render();
    editor.startMidiLearn('kick');
    editor.handleMidiNote(99);

    // MIDI Learn should be deactivated, no active rows
    const activeRows = container.querySelectorAll('.midi-learn-active');
    expect(activeRows.length).toBe(0);
  });

  it('handleMidiNote does nothing if MIDI Learn is not active', () => {
    editor.render();
    const mapBefore = new Map(editor.getCurrentMap().noteToPiece);
    editor.handleMidiNote(99);
    const mapAfter = editor.getCurrentMap().noteToPiece;

    // Map should be unchanged
    expect(mapAfter.size).toBe(mapBefore.size);
    expect(mapAfter.get(99)).toBeUndefined();
  });

  it('onMapChange fires callback when map changes via MIDI Learn', () => {
    editor.render();
    const callback = jest.fn();
    editor.onMapChange(callback);

    editor.startMidiLearn('kick');
    editor.handleMidiNote(99);

    expect(callback).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledWith(
      expect.objectContaining({ name: expect.any(String) }),
    );
  });

  it('onMapChange fires callback when preset is switched', () => {
    editor.render();
    const callback = jest.fn();
    editor.onMapChange(callback);

    editor.setPreset('yamaha-dtx');

    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('destroy cleans up the DOM', () => {
    editor.render();
    editor.destroy();
    const table = container.querySelector('table');
    expect(table).toBeNull();
  });
});

// --- SettingsPanel Tests ---

describe('SettingsPanel', () => {
  let container: HTMLElement;
  let deviceSelector: DeviceSelector;
  let mappingEditor: MappingEditor;
  let soundContainer: HTMLElement;
  let panel: SettingsPanel;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);

    const selectorContainer = document.createElement('div');
    const editorContainer = document.createElement('div');
    deviceSelector = new DeviceSelector(selectorContainer);
    mappingEditor = new MappingEditor(editorContainer, GM_DRUM_MAP);

    soundContainer = document.createElement('div');
    soundContainer.innerHTML = '<div class="sound-settings">sound</div>';

    panel = new SettingsPanel(container, deviceSelector, soundContainer, mappingEditor);
  });

  afterEach(() => {
    panel.destroy();
    document.body.removeChild(container);
  });

  it('starts closed', () => {
    expect(panel.isVisible()).toBe(false);
  });

  it('renders a toggle button with gear icon', () => {
    const toggleBtn = container.querySelector('.settings-toggle');
    expect(toggleBtn).not.toBeNull();
    expect(toggleBtn!.textContent).toContain('\u2699'); // gear icon ⚙
  });

  it('toggle opens the panel', () => {
    panel.toggle();
    expect(panel.isVisible()).toBe(true);
  });

  it('closes when clicking outside the panel', () => {
    panel.open();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(panel.isVisible()).toBe(false);
  });

  it('stays open when clicking inside the panel', () => {
    panel.open();
    const inside = container.querySelector('.settings-panel .sound-settings') as HTMLElement;
    inside.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(panel.isVisible()).toBe(true);
  });

  it('mounts the mapping profiles section between Sound and Advanced and stays open on clicks inside it', () => {
    panel.destroy();
    const profiles = document.createElement('div');
    profiles.innerHTML = '<button class="inside-profiles">x</button>';
    panel = new SettingsPanel(
      container,
      new DeviceSelector(document.createElement('div')),
      soundContainer,
      new MappingEditor(document.createElement('div'), GM_DRUM_MAP),
      profiles,
    );
    const headings = Array.from(container.querySelectorAll('.settings-section > h3')).map((h) => h.textContent);
    expect(headings).toEqual(['MIDI Device', 'Sound', 'Mapping profiles', 'Advanced: MIDI Mapping']);
    panel.open();
    container.querySelector('.inside-profiles')!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(panel.isVisible()).toBe(true);
  });

  it('the gear button still toggles closed (no reopen from the outside-click handler)', () => {
    panel.open();
    const gear = container.querySelector('.settings-toggle') as HTMLButtonElement;
    gear.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    gear.click();
    expect(panel.isVisible()).toBe(false);
  });

  it('stops listening for outside clicks after destroy', () => {
    panel.open();
    const spy = jest.spyOn(panel, 'close');
    panel.destroy();
    spy.mockClear();
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(spy).not.toHaveBeenCalled();
    panel = new SettingsPanel(container, new DeviceSelector(document.createElement('div')), document.createElement('div'), new MappingEditor(document.createElement('div'), GM_DRUM_MAP));
  });

  it('toggle closes an open panel', () => {
    panel.toggle(); // open
    panel.toggle(); // close
    expect(panel.isVisible()).toBe(false);
  });

  it('open() opens the panel', () => {
    panel.open();
    expect(panel.isVisible()).toBe(true);
  });

  it('close() closes the panel', () => {
    panel.open();
    panel.close();
    expect(panel.isVisible()).toBe(false);
  });

  it('contains the device selector', () => {
    panel.open();
    const panelEl = container.querySelector('.settings-panel');
    expect(panelEl).not.toBeNull();
    // The device selector should be within the panel
    const selectEl = panelEl!.querySelector('select');
    expect(selectEl).not.toBeNull();
  });

  it('contains the mapping editor', () => {
    panel.open();
    mappingEditor.render();
    const panelEl = container.querySelector('.settings-panel');
    expect(panelEl).not.toBeNull();
    // The mapping editor renders a table
    const tableEl = panelEl!.querySelector('table');
    expect(tableEl).not.toBeNull();
  });

  it('contains the sound section above the advanced mapping section', () => {
    mappingEditor.render();
    const headings = Array.from(container.querySelectorAll('.settings-panel h3')).map((h) => h.textContent);
    expect(headings).toEqual(['MIDI Device', 'Sound', 'Advanced: MIDI Mapping']);
    const sections = Array.from(container.querySelectorAll('.settings-panel .settings-section'));
    expect(sections[1].contains(soundContainer)).toBe(true);
    expect(sections[1].querySelector('.sound-settings')).not.toBeNull();
    expect(sections[2].querySelector('table')).not.toBeNull();
  });

  it('clicking toggle button opens the panel', () => {
    const toggleBtn = container.querySelector('.settings-toggle') as HTMLButtonElement;
    toggleBtn.click();
    expect(panel.isVisible()).toBe(true);
  });

  it('panel has open class when visible', () => {
    panel.open();
    const panelEl = container.querySelector('.settings-panel');
    expect(panelEl!.classList.contains('open')).toBe(true);
  });

  it('panel does not have open class when closed', () => {
    panel.open();
    panel.close();
    const panelEl = container.querySelector('.settings-panel');
    expect(panelEl!.classList.contains('open')).toBe(false);
  });

  it('destroy cleans up the DOM', () => {
    panel.destroy();
    const panelEl = container.querySelector('.settings-panel');
    const toggleBtn = container.querySelector('.settings-toggle');
    expect(panelEl).toBeNull();
    expect(toggleBtn).toBeNull();
  });
});
