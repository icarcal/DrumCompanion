/**
 * This file will automatically be loaded by webpack and run in the "renderer" context.
 * To learn more about the differences between the "main" and the "renderer" context in
 * Electron, visit:
 *
 * https://electronjs.org/docs/latest/tutorial/process-model
 *
 * By default, Node.js integration in this file is disabled. When enabling Node.js integration
 * in a renderer process, please be aware of potential security implications. You can read
 * more about security risks here:
 *
 * https://electronjs.org/docs/tutorial/security
 *
 * To enable Node.js integration in this file, open up `main.js` and enable the `nodeIntegration`
 * flag:
 *
 * ```
 *  // Create the browser window.
 *  mainWindow = new BrowserWindow({
 *    width: 800,
 *    height: 600,
 *    webPreferences: {
 *      nodeIntegration: true
 *    }
 *  });
 * ```
 */

import './styles/main.css';
import './styles/drum-kit.css';
import './styles/settings.css';

import { MIDIManager } from './midi/midi-manager';
import { DrumKitRenderer } from './drums/drum-kit-renderer';
import { DeviceSelector } from './ui/device-selector';
import { MappingEditor } from './ui/mapping-editor';
import { SettingsPanel } from './ui/settings-panel';
import {
	DRUM_PIECES,
	deserializeMap,
	getPresetMap,
	lookupPiece,
	serializeMap,
} from './drums/drum-map';
import type { DrumMap, DrumPieceId } from './drums/drum-types';

const KEYBOARD_MAP: Record<string, DrumPieceId> = {
	a: 'kick',
	s: 'snare',
	d: 'hihat-closed',
	j: 'tom-high',
	k: 'tom-mid',
	l: 'tom-low',
	' ': 'crash',
	r: 'ride',
};

const DEFAULT_VELOCITY = 96;

const app = document.getElementById('app');
const kitContainer = document.getElementById('kit-container');
const overlay = document.getElementById('device-overlay');
const statusPill = document.getElementById('device-status');
const statusNote = document.getElementById('device-name');
const lastHit = document.getElementById('last-hit');
const settingsRoot = document.getElementById('settings-root');

if (!app || !kitContainer || !overlay || !statusPill || !statusNote || !lastHit || !settingsRoot) {
	throw new Error('Missing required DOM elements for DrumCompanion.');
}

const pieceNameById = new Map(
	DRUM_PIECES.map((piece) => [piece.id, piece.name])
);

const midiManager = new MIDIManager();
const drumRenderer = new DrumKitRenderer(kitContainer);

const deviceSelectorContainer = document.createElement('div');
const mappingEditorContainer = document.createElement('div');

const deviceSelector = new DeviceSelector(deviceSelectorContainer);

let currentMap: DrumMap = getPresetMap('yamaha-dtx');
let selectedDeviceId: string | null = null;
let devicesCache: { id: string; name: string }[] = [];

let mappingEditor: MappingEditor | null = null;
let settingsPanel: SettingsPanel | null = null;

const setOverlayVisible = (visible: boolean): void => {
	overlay.classList.toggle('visible', visible);
};

const setStatus = (
	label: string,
	state: 'idle' | 'ok' | 'warn' | 'error',
	note: string
): void => {
	statusPill.textContent = label;
	statusPill.setAttribute('data-state', state);
	statusNote.textContent = note;
};

const updateLastHit = (pieceId: DrumPieceId, velocity: number): void => {
	const name = pieceNameById.get(pieceId) ?? pieceId;
	lastHit.textContent = `${name} (velocity ${velocity})`;
};

const saveMap = async (map: DrumMap): Promise<void> => {
	try {
		await window.electronAPI.saveSettings('drumMap', serializeMap(map));
	} catch {
		// Ignore persistence errors in the renderer
	}
};

const loadInitialMap = async (): Promise<DrumMap> => {
	try {
		const stored = await window.electronAPI.loadSettings('drumMap');
		if (stored && typeof stored === 'object') {
			return deserializeMap(stored);
		}
	} catch {
		// Ignore invalid stored values
	}
	return getPresetMap('yamaha-dtx');
};

const updateDevices = (): void => {
	const devices = midiManager.getDevices();
	devicesCache = devices.map((device) => ({
		id: device.id,
		name: device.name || 'Unknown device',
	}));
	deviceSelector.updateDevices(devices);

	const stillSelected = selectedDeviceId && devices.some((d) => d.id === selectedDeviceId);
	if (!stillSelected) {
		selectedDeviceId = null;
	}

	const autoId = deviceSelector.getSelectedDeviceId();
	if (autoId && autoId !== selectedDeviceId) {
		selectDevice(autoId);
		return;
	}

	if (!selectedDeviceId) {
		setStatus('No device', 'warn', 'Connect a MIDI device to begin.');
		setOverlayVisible(true);
	}
};

const selectDevice = (deviceId: string): void => {
	try {
		midiManager.selectDevice(deviceId);
		selectedDeviceId = deviceId;
		const deviceName = devicesCache.find((device) => device.id === deviceId)?.name ?? 'MIDI device';
		setStatus('Connected', 'ok', `Listening to ${deviceName}.`);
		setOverlayVisible(false);
	} catch (error) {
		selectedDeviceId = null;
		const message = error instanceof Error ? error.message : 'Unable to select device.';
		setStatus('Device error', 'error', message);
		setOverlayVisible(true);
	}
};

const attachKeyboardFallback = (): void => {
	window.addEventListener('keydown', (event) => {
		if (event.repeat) return;
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) {
			return;
		}

		const key = event.key.toLowerCase();
		const pieceId = KEYBOARD_MAP[key];
		if (!pieceId) return;

		drumRenderer.hit(pieceId, DEFAULT_VELOCITY);
		updateLastHit(pieceId, DEFAULT_VELOCITY);
		setOverlayVisible(false);
	});
};

const init = async (): Promise<void> => {
	drumRenderer.render();
	attachKeyboardFallback();

	currentMap = await loadInitialMap();
	mappingEditor = new MappingEditor(mappingEditorContainer, currentMap);
	mappingEditor.render();
	mappingEditor.onMapChange((map) => {
		currentMap = map;
		void saveMap(map);
	});

	settingsPanel = new SettingsPanel(settingsRoot, deviceSelector, mappingEditor);

	setStatus('Initializing', 'warn', 'Requesting MIDI access.');

	try {
		await midiManager.initialize();
	} catch (error) {
		const message = error instanceof Error ? error.message : 'MIDI access denied.';
		setStatus('MIDI blocked', 'error', message);
		setOverlayVisible(true);
		return;
	}

	updateDevices();

	deviceSelector.onDeviceSelect((deviceId) => {
		selectDevice(deviceId);
	});

	midiManager.onStateChange(() => {
		updateDevices();
	});

	midiManager.onNote((event) => {
		if (event.type !== 'noteon') return;
		mappingEditor?.handleMidiNote(event.note);
		const pieceId = lookupPiece(currentMap, event.note);
		if (!pieceId) return;
		drumRenderer.hit(pieceId, event.velocity);
		updateLastHit(pieceId, event.velocity);
	});
};

void init();
