/**
 * Renderer entry: MIDI → resolveHit → audio first, then the 3D stage.
 * Node integration is disabled; main-process access goes through window.electronAPI (preload).
 */

import './styles/main.css';
import './styles/settings.css';
import './styles/mapping-profiles.css';
import './styles/kit-customizer.css';

import { MIDIManager } from './midi/midi-manager';
import { WebAudioEngine } from './audio/audio-engine';
import { NativeAudioEngine, createIpcBridge } from './audio/native-audio-engine';
import { EngineController } from './audio/engine-controller';
import { StageScene } from './scene/stage-scene';
import { DeviceSelector } from './ui/device-selector';
import { MappingEditor } from './ui/mapping-editor';
import { SettingsPanel } from './ui/settings-panel';
import { PadSetupOverlay } from './ui/pad-setup-overlay';
import { DEFAULT_SOUND_SETTINGS, SoundSettings, SoundSettingsValues, parseSoundSettings } from './ui/sound-settings';
import { MappingProfilesPanel } from './ui/mapping-profiles-panel';
import { mappingProfiles } from './pads/mapping-profiles';
import { DRUM_PIECES, deserializeMap, getPresetMap } from './drums/drum-map';
import type { DrumPieceId } from './drums/drum-types';
import {
	applyDrumMapEdit,
	deserializePadMap,
	drumMapFromPadMap,
	padMapFromDrumMap,
	serializePadMap,
} from './pads/pad-map-store';
import { hihatOpenness, initialHihatState, resolveHit } from './pads/resolve-hit';
import type { HihatState, PadHit, PadMap } from './pads/pad-types';
import type { KitInfo, NativeStatus } from '../shared/ipc';
import { TipsButton } from './ui/tips-button';
import { KitCustomizer } from './ui/kit-customizer';
import type { KitLook } from './scene/kit-look';
import { assessStoredLook } from './looks/stored-look';
import { LatencyReadout } from './ui/latency-readout';
import { lookPresets } from './looks/look-presets-store';
import { type StoredRead, debounced, load, read, save, saverWithBackup } from './storage/settings-store';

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
const deviceOverlay = document.getElementById('device-overlay');
const statusPill = document.getElementById('device-status');
const statusNote = document.getElementById('device-name');
const lastHit = document.getElementById('last-hit');
const settingsRoot = document.getElementById('settings-root');
const kitFrame = kitContainer?.parentElement;
/** Header toolbar: device status, latency, Customize, Settings. */
const toolbar = document.getElementById('toolbar');

if (!app || !kitContainer || !kitFrame || !deviceOverlay || !statusPill || !statusNote || !lastHit || !settingsRoot || !toolbar) {
	throw new Error('Missing required DOM elements for DrumCompanion.');
}

const pieceNameById = new Map(DRUM_PIECES.map((piece) => [piece.id, piece.name]));

const midiManager = new MIDIManager();
// Audio engine switch (Settings → Sound → Audio engine): Standard is Web Audio, Low latency and
// Ultra low are the native sidecar in WASAPI shared / exclusive mode. The controller owns the
// active engine (engines.audio); see engine-controller.ts.
const webAudio = new WebAudioEngine();
const nativeAudio = window.nativeAudio ? new NativeAudioEngine(createIpcBridge(window.nativeAudio)) : null;
let nativeStatus: NativeStatus = 'missing';

const latency = new LatencyReadout(toolbar);
const scene = new StageScene(kitContainer);
new TipsButton(kitFrame, 'Mapping tips', [
	'Your kit connects by itself when it is plugged in.',
	'Settings → Sound → Run pad setup again: hit each pad when asked, then press and release the hi-hat pedal.',
	'Save your mapping as a profile in Settings → Mapping profiles, and switch between profiles any time.',
	'Settings → Advanced: use Learn and hit a pad to fix a single note.',
	'Turn the drum module volume down and listen through the computer.',
	'No kit plugged in? Play with A S D J K L, Space and R.',
]);

const setupOverlay = new PadSetupOverlay(kitFrame, (piece) => scene.highlight(piece));

const deviceSelectorContainer = document.createElement('div');
const mappingEditorContainer = document.createElement('div');
const soundContainer = document.createElement('div');
const profilesContainer = document.createElement('div');
const deviceSelector = new DeviceSelector(deviceSelectorContainer);

/** In-memory fallback until the user runs pad setup; never persisted. */
let padMap: PadMap = padMapFromDrumMap(getPresetMap('yamaha-dtx'));
let hihat: HihatState = initialHihatState(padMap);
let soundValues: SoundSettingsValues = { ...DEFAULT_SOUND_SETTINGS, pieces: {} };
let soundSettings: SoundSettings | null = null;
let mappingEditor: MappingEditor | null = null;
let profilesPanel: MappingProfilesPanel | null = null;
let selectedDeviceId: string | null = null;
let devicesCache: { id: string; name: string }[] = [];

const setOverlayVisible = (visible: boolean): void => {
	deviceOverlay.classList.toggle('visible', visible);
};

const setStatus = (label: string, state: 'idle' | 'ok' | 'warn' | 'error', note: string): void => {
	statusPill.textContent = label;
	statusPill.setAttribute('data-state', state);
	statusNote.textContent = note;
	statusNote.title = note;
};

/** Shows the device state: the toolbar chip, the "connect a device" overlay and the pad setup's warning. */
const showDevice = (connected: boolean, label: string, state: 'ok' | 'warn' | 'error', note: string): void => {
	setStatus(label, state, note);
	setOverlayVisible(!connected);
	setupOverlay.setDisconnected(!connected);
};

const updateLastHit = (hit: PadHit, velocity: number): void => {
	const name = pieceNameById.get(hit.piece) ?? hit.piece;
	const zone = hit.zone === 'head' ? '' : ` ${hit.zone}`;
	lastHit.textContent = `${name}${zone} (velocity ${velocity})`;
};

// --- Pad map ---

const setPadMap = (map: PadMap, persist: boolean): void => {
	padMap = map;
	hihat = initialHihatState(padMap);
	scene.setHihatOpenness(hihatOpenness(padMap, hihat));
	if (persist) void save('padMap', serializePadMap(padMap));
};

/** Stored padMap, else migrated old drumMap, else null (setup needed). */
const loadPadMap = async (): Promise<PadMap | null> => {
	const stored = deserializePadMap(await load('padMap'));
	if (stored) return stored;
	const old = await load('drumMap');
	if (old && typeof old === 'object') {
		try {
			return padMapFromDrumMap(deserializeMap(old));
		} catch {
			// Unreadable legacy map: fall through to setup
		}
	}
	return null;
};

// --- Sound settings ---

const soundSaver = debounced<SoundSettingsValues>((values) => void save('soundSettings', values));

const engines = new EngineController({
	web: webAudio,
	native: nativeAudio,
	nativeStatus: () => nativeStatus,
	ui: () => soundSettings,
	values: () => soundValues,
	updateValues: (patch) => {
		soundValues = { ...soundValues, ...patch };
		soundSaver.save(soundValues);
	},
	resetLatency: () => latency.reset(),
});

const setupSound = async (): Promise<void> => {
	let kits: KitInfo[] = [];
	let listError: string | null = null;
	try {
		kits = await window.electronAPI.listKits();
	} catch (error) {
		listError = error instanceof Error ? error.message : 'Unable to list kits.';
	}

	const initialKit = kits.find((k) => k.id === soundValues.kitId) ?? kits[0];
	if (initialKit) soundValues.kitId = initialKit.id;

	if (nativeAudio) nativeStatus = await nativeAudio.status();
	soundSettings = new SoundSettings(soundContainer, kits, soundValues, () => engines.audio.listOutputDevices());
	soundSettings.render();
	soundSettings.setNativeStatus(nativeStatus);
	soundSettings.setError(listError);
	soundSettings.onRunSetup(() => openSetup());
	soundSettings.onEngineSelect((mode) => void engines.switchEngine(mode));
	soundSettings.onChange((values) => {
		const kitChanged = values.kitId !== soundValues.kitId;
		const deviceChanged = values.outputDeviceId !== soundValues.outputDeviceId;
		// The audio engine itself is switched through onEngineSelect.
		soundValues = values;
		engines.applyVolumes();
		soundSaver.save(soundValues);
		if (deviceChanged) void engines.setOutputDevice(values.outputDeviceId);
		if (kitChanged && values.kitId) void engines.changeKit(values.kitId);
	});

	// Starts the saved engine (falling back if needed), applies volumes and the device, loads the kit.
	// With no kits, SoundSettings shows the fetch-kits message and no kit is loaded.
	await engines.switchEngine(soundValues.audioEngine);
};

// --- Kit look ---

/** Shows the saved look and builds the Customize drawer, which saves its changes. */
const setupLook = (storedLook: StoredRead, storedPresets: StoredRead): KitCustomizer => {
	// A missing or malformed look falls back field by field to the default (parseKitLook never throws).
	const { look, canSave, backup } = assessStoredLook(storedLook);
	scene.applyLook(look);

	const presets = lookPresets.assess(storedPresets);
	const customizer = new KitCustomizer({
		root: settingsRoot,
		toggleHost: toolbar,
		canvasHost: kitContainer,
		scene,
		look,
		presets: presets.list,
	});
	if (canSave) {
		const saver = debounced<KitLook>(saverWithBackup('kitLook', backup));
		customizer.onLookChange((l) => saver.save(l));
		window.addEventListener('beforeunload', () => saver.flush());
	} else {
		console.warn('DrumCompanion: the saved kit look could not be read; look changes will not be saved this session.');
	}
	const savePresets = saverWithBackup('kitLookPresets', presets.backup);
	customizer.onPresetsChange((list) => savePresets(lookPresets.serialize(list)));
	if (presets.status === 'load-failed') customizer.setPresetsLocked('Saved looks could not be loaded.');
	else if (presets.status === 'partial') customizer.setPresetsNotice('Some saved looks could not be read; a backup was kept.');
	return customizer;
};

// --- Hits ---

const playHit = (hit: PadHit, velocity: number): void => {
	engines.audio.play(hit, velocity);
	scene.hit(hit.piece, velocity);
	updateLastHit(hit, velocity);
};

const openSetup = (): void => {
	setupOverlay.open();
	setupOverlay.setDisconnected(selectedDeviceId === null);
};

// --- Devices ---

const updateDevices = (): void => {
	const devices = midiManager.getDevices();
	devicesCache = devices.map((device) => ({ id: device.id, name: device.name || 'Unknown device' }));
	deviceSelector.updateDevices(devices);

	const stillSelected = selectedDeviceId && devices.some((d) => d.id === selectedDeviceId);
	if (!stillSelected) selectedDeviceId = null;

	const autoId = deviceSelector.getSelectedDeviceId();
	if (autoId && autoId !== selectedDeviceId) {
		selectDevice(autoId);
		return;
	}

	if (!selectedDeviceId) {
		showDevice(false, 'No device', 'warn', 'Connect a MIDI device to begin.');
	}
};

const selectDevice = (deviceId: string): void => {
	try {
		midiManager.selectDevice(deviceId);
		selectedDeviceId = deviceId;
		const deviceName = devicesCache.find((device) => device.id === deviceId)?.name ?? 'MIDI device';
		showDevice(true, 'Connected', 'ok', `Listening to ${deviceName}.`);
	} catch (error) {
		selectedDeviceId = null;
		const message = error instanceof Error ? error.message : 'Unable to select device.';
		showDevice(false, 'Device error', 'error', message);
	}
};

const attachKeyboardFallback = (): void => {
	window.addEventListener('keydown', (event) => {
		if (event.repeat) return;
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) return;

		const piece = KEYBOARD_MAP[event.key.toLowerCase()];
		if (!piece) return;
		playHit({ piece, zone: 'head' }, DEFAULT_VELOCITY);
		setOverlayVisible(false);
	});
};

const setupMidi = async (): Promise<void> => {
	setStatus('Initializing', 'warn', 'Requesting MIDI access.');
	try {
		await midiManager.initialize();
	} catch (error) {
		const message = error instanceof Error ? error.message : 'MIDI access denied.';
		showDevice(false, 'MIDI blocked', 'error', message);
		return;
	}

	updateDevices();
	deviceSelector.onDeviceSelect((deviceId) => selectDevice(deviceId));
	midiManager.onStateChange(() => updateDevices());

	midiManager.onNote((event) => {
		if (event.type !== 'noteon') return;
		if (setupOverlay.isOpen()) {
			setupOverlay.handleNote(event.note);
			return;
		}
		const hit = resolveHit(padMap, event.note, hihat, soundValues.hihatThreshold);
		if (hit) {
			playHit(hit, event.velocity);
			latency.record(event.timestamp, engines.audio.outputLatencyMs());
		}
		mappingEditor?.handleMidiNote(event.note);
	});

	midiManager.onControlChange((e) => {
		if (setupOverlay.isOpen()) {
			setupOverlay.handleControl(e.controller, e.value);
			return;
		}
		if (e.controller !== padMap.hihatController) return;
		hihat = { value: e.value };
		scene.setHihatOpenness(hihatOpenness(padMap, hihat));
	});
};

// --- Startup ---

const init = async (): Promise<void> => {
	attachKeyboardFallback();

	const [storedPadMap, storedSound, storedProfiles, storedActiveProfile, storedLook, storedLookPresets] = await Promise.all([
		loadPadMap(),
		load('soundSettings'),
		read('mappingProfiles'),
		load('activeMappingProfile'),
		read('kitLook'),
		read('kitLookPresets'),
	]);
	// A missing or malformed look falls back field by field to the default (parseKitLook never throws).
	const customizer = setupLook(storedLook, storedLookPresets);
	// Started with the saved look, so the default one is never painted first.
	scene.render();
	soundValues = parseSoundSettings(storedSound);
	if (storedPadMap) setPadMap(storedPadMap, false);

	mappingEditor = new MappingEditor(mappingEditorContainer, drumMapFromPadMap(padMap));
	mappingEditor.render();
	mappingEditor.onMapChange((map) => {
		setPadMap(applyDrumMapEdit(padMap, map), true);
		profilesPanel?.setModified(true);
	});

	const profiles = mappingProfiles.assess(storedProfiles);
	const activeProfile = profiles.list.find((p) => p.id === storedActiveProfile);
	profilesPanel = new MappingProfilesPanel(profilesContainer, profiles.list, () => padMap);
	profilesPanel.setActive(activeProfile?.id ?? null);
	const saveProfiles = saverWithBackup('mappingProfiles', profiles.backup);
	profilesPanel.onChange((list) => saveProfiles(mappingProfiles.serialize(list)));
	profilesPanel.onActiveChange((id) => void save('activeMappingProfile', id));
	profilesPanel.onLoad((map) => {
		setPadMap(map, true);
		mappingEditor?.setMap(drumMapFromPadMap(map));
	});
	profilesPanel.render();
	if (profiles.status === 'load-failed') profilesPanel.setLocked('Profiles could not be loaded');
	else if (profiles.status === 'partial') profilesPanel.setNotice('Some saved profiles could not be read; a backup was kept.');
	// The stored map may have been edited after the profile was last loaded or saved.
	if (activeProfile && JSON.stringify(activeProfile.padMap) !== JSON.stringify(serializePadMap(padMap))) {
		profilesPanel.setModified(true);
	}
	const settings = new SettingsPanel(settingsRoot, deviceSelector, soundContainer, mappingEditor, profilesContainer, toolbar);
	customizer.onOpen(() => settings.close());
	settings.onOpen(() => customizer.close());

	setupOverlay.onComplete((map) => {
		setPadMap(map, true);
		mappingEditor?.setMap(drumMapFromPadMap(map));
		profilesPanel?.setModified(true);
	});

	const midiReady = setupMidi().then(() => {
		if (!storedPadMap) openSetup();
	});
	await Promise.all([midiReady, setupSound()]);
};

void init();
