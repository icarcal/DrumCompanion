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
import { StageScene } from './scene/stage-scene';
import { DeviceSelector } from './ui/device-selector';
import { MappingEditor } from './ui/mapping-editor';
import { SettingsPanel } from './ui/settings-panel';
import { PadSetupOverlay } from './ui/pad-setup-overlay';
import { DEFAULT_SOUND_SETTINGS, SoundSettings, SoundSettingsValues } from './ui/sound-settings';
import { MappingProfilesPanel } from './ui/mapping-profiles-panel';
import { MappingProfile, assessStoredProfiles, serializeProfiles } from './pads/mapping-profiles';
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
import type { KitInfo } from '../main/kit-protocol';
import { TipsButton } from './ui/tips-button';
import { KitCustomizer } from './ui/kit-customizer';
import type { KitLook } from './scene/kit-look';
import { assessStoredLook } from './looks/stored-look';
import { LatencyMeter } from './audio/latency';
import { LatencyChip } from './ui/latency-chip';
import { assessStoredPresets, serializePresets, type UserLookPreset } from './looks/look-presets-store';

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
const SUPERSEDED = 'Kit load superseded';
const SAVE_DEBOUNCE_MS = 300;

const app = document.getElementById('app');
const kitContainer = document.getElementById('kit-container');
const deviceOverlay = document.getElementById('device-overlay');
const statusPill = document.getElementById('device-status');
const statusNote = document.getElementById('device-name');
const lastHit = document.getElementById('last-hit');
const settingsRoot = document.getElementById('settings-root');
const kitFrame = kitContainer?.parentElement;

if (!app || !kitContainer || !kitFrame || !deviceOverlay || !statusPill || !statusNote || !lastHit || !settingsRoot) {
	throw new Error('Missing required DOM elements for DrumCompanion.');
}

const pieceNameById = new Map(DRUM_PIECES.map((piece) => [piece.id, piece.name]));

const midiManager = new MIDIManager();
const audio = new WebAudioEngine();

// Live pad-to-sound latency readout in the header toolbar (next to the device status).
const latencyMeter = new LatencyMeter();
const toolbarEl = document.getElementById('toolbar');
const latencyChip = toolbarEl ? new LatencyChip(toolbarEl) : null;
let latencyFrame = 0;
const recordLatency = (midiTimestamp: number): void => {
	latencyMeter.record(performance.now() - midiTimestamp, audio.outputLatencyMs());
	if (latencyFrame || !latencyChip) return;
	latencyFrame = requestAnimationFrame(() => {
		latencyFrame = 0;
		latencyChip.show(latencyMeter.estimate());
	});
};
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
let loadToken = 0;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

const setOverlayVisible = (visible: boolean): void => {
	deviceOverlay.classList.toggle('visible', visible);
};

const setStatus = (label: string, state: 'idle' | 'ok' | 'warn' | 'error', note: string): void => {
	statusPill.textContent = label;
	statusPill.setAttribute('data-state', state);
	statusNote.textContent = note;
	statusNote.title = note;
};

const setConnected = (connected: boolean): void => {
	setupOverlay.setDisconnected(!connected);
};

const updateLastHit = (hit: PadHit, velocity: number): void => {
	const name = pieceNameById.get(hit.piece) ?? hit.piece;
	const zone = hit.zone === 'head' ? '' : ` ${hit.zone}`;
	lastHit.textContent = `${name}${zone} (velocity ${velocity})`;
};

const save = async (key: string, value: unknown): Promise<void> => {
	try {
		await window.electronAPI.saveSettings(key, value);
	} catch {
		// Ignore persistence errors in the renderer
	}
};

/** Like `load`, but tells a failed read apart from a missing value. */
const readStrict = async (key: string): Promise<{ failed: boolean; value?: unknown }> => {
	try {
		return { failed: false, value: await window.electronAPI.loadSettings(key) };
	} catch {
		return { failed: true };
	}
};

const load = async (key: string): Promise<unknown> => {
	try {
		return await window.electronAPI.loadSettings(key);
	} catch {
		return null;
	}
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

const clamp01 = (v: unknown, fallback: number): number =>
	typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;

const parseSoundSettings = (data: unknown): SoundSettingsValues => {
	const values: SoundSettingsValues = { ...DEFAULT_SOUND_SETTINGS, pieces: {} };
	if (!data || typeof data !== 'object') return values;
	const d = data as Record<string, unknown>;
	if (typeof d.kitId === 'string') values.kitId = d.kitId;
	if (typeof d.outputDeviceId === 'string' && d.outputDeviceId !== '' && d.outputDeviceId !== 'default') {
		values.outputDeviceId = d.outputDeviceId;
	}
	values.master = clamp01(d.master, values.master);
	if (typeof d.hihatThreshold === 'number' && Number.isFinite(d.hihatThreshold)) {
		values.hihatThreshold = Math.min(127, Math.max(0, Math.round(d.hihatThreshold)));
	}
	if (d.pieces && typeof d.pieces === 'object') {
		const pieces = d.pieces as Record<string, unknown>;
		for (const { id } of DRUM_PIECES) {
			if (typeof pieces[id] === 'number') values.pieces[id] = clamp01(pieces[id], 1);
		}
	}
	return values;
};

const applyVolumes = (values: SoundSettingsValues): void => {
	audio.setMasterVolume(values.master);
	for (const { id } of DRUM_PIECES) audio.setPieceVolume(id, values.pieces[id] ?? 1);
};

const saveSoundSettingsSoon = (): void => {
	if (saveTimer) clearTimeout(saveTimer);
	saveTimer = setTimeout(() => {
		saveTimer = null;
		void save('soundSettings', soundValues);
	}, SAVE_DEBOUNCE_MS);
};

const loadKit = async (kitId: string): Promise<void> => {
	const token = ++loadToken;
	const current = (): boolean => token === loadToken;
	soundSettings?.setError(null);
	soundSettings?.setLoading({ loaded: 0, total: 0 });
	try {
		await audio.loadKit(kitId, (p) => {
			if (current()) soundSettings?.setLoading(p);
		});
		if (!current()) return;
		soundSettings?.setLoading(null);
		soundSettings?.setCredits(audio.currentCredits());
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (message === SUPERSEDED || !current()) return;
		soundSettings?.setLoading(null);
		soundSettings?.setError(message);
	}
};

const applyOutputDevice = async (deviceId: string | null): Promise<void> => {
	try {
		await audio.setOutputDevice(deviceId);
		soundSettings?.setError(null);
	} catch {
		soundSettings?.setError('Could not switch to that output device; using the system default.');
	}
	// The readout must reflect the new device, not the previous one.
	latencyMeter.reset();
	latencyChip?.show(null);
};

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

	soundSettings = new SoundSettings(soundContainer, kits, soundValues, () => audio.listOutputDevices());
	soundSettings.render();
	soundSettings.setError(listError);
	soundSettings.onRunSetup(() => openSetup());
	soundSettings.onChange((values) => {
		const kitChanged = values.kitId !== soundValues.kitId;
		const deviceChanged = values.outputDeviceId !== soundValues.outputDeviceId;
		soundValues = values;
		applyVolumes(values);
		saveSoundSettingsSoon();
		if (deviceChanged) void applyOutputDevice(values.outputDeviceId);
		if (kitChanged && values.kitId) void loadKit(values.kitId);
	});

	applyVolumes(soundValues);
	if (soundValues.outputDeviceId) await applyOutputDevice(soundValues.outputDeviceId);
	if (!initialKit) return; // No kits: SoundSettings shows the fetch-kits message; skip audio.
	await loadKit(initialKit.id);
};

// --- Kit look ---

let lookSaveTimer: ReturnType<typeof setTimeout> | null = null;
let pendingLook: KitLook | null = null;
/** False when the stored look could not be read: never overwrite it this session. */
let lookCanSave = true;
/** The raw stored look when it needed fallbacks; written once before the first save. */
let lookBackup: unknown = undefined;

const flushLook = (): void => {
	if (lookSaveTimer) clearTimeout(lookSaveTimer);
	lookSaveTimer = null;
	const look = pendingLook;
	pendingLook = null;
	if (!look || !lookCanSave) return;
	if (lookBackup !== undefined) {
		void save('kitLookBackup', lookBackup);
		lookBackup = undefined;
	}
	void save('kitLook', look);
};

const saveLookSoon = (look: KitLook): void => {
	if (!lookCanSave) return;
	pendingLook = look;
	if (lookSaveTimer) clearTimeout(lookSaveTimer);
	lookSaveTimer = setTimeout(flushLook, SAVE_DEBOUNCE_MS);
};

window.addEventListener('beforeunload', flushLook);

const setupCustomizer = (
	look: KitLook,
	storedPresets: { failed: boolean; value?: unknown },
	settings: SettingsPanel,
): void => {
	const assessed = assessStoredPresets(storedPresets);
	let pendingBackup: unknown = assessed.backup;
	const customizer = new KitCustomizer({
		root: settingsRoot,
		canvasHost: kitContainer,
		scene,
		look,
		presets: assessed.presets,
	});
	customizer.onLookChange(saveLookSoon);
	customizer.onPresetsChange((list: UserLookPreset[]) => {
		// Keep what was on disk before the first overwrite (once per session).
		if (pendingBackup !== undefined) {
			void save('kitLookPresetsBackup', pendingBackup);
			pendingBackup = undefined;
		}
		void save('kitLookPresets', serializePresets(list));
	});
	if (assessed.status === 'load-failed') customizer.setPresetsLocked('Saved looks could not be loaded.');
	else if (assessed.status === 'partial') customizer.setPresetsNotice('Some saved looks could not be read; a backup was kept.');
	customizer.onOpen(() => settings.close());
	settings.onOpen(() => customizer.close());
};

// --- Hits ---

const playHit = (hit: PadHit, velocity: number): void => {
	audio.play(hit, velocity);
	scene.hit(hit.piece, velocity);
	updateLastHit(hit, velocity);
};

const openSetup = (): void => {
	setupOverlay.open();
	setConnected(selectedDeviceId !== null);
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
		setStatus('No device', 'warn', 'Connect a MIDI device to begin.');
		setOverlayVisible(true);
		setConnected(false);
	}
};

const selectDevice = (deviceId: string): void => {
	try {
		midiManager.selectDevice(deviceId);
		selectedDeviceId = deviceId;
		const deviceName = devicesCache.find((device) => device.id === deviceId)?.name ?? 'MIDI device';
		setStatus('Connected', 'ok', `Listening to ${deviceName}.`);
		setOverlayVisible(false);
		setConnected(true);
	} catch (error) {
		selectedDeviceId = null;
		const message = error instanceof Error ? error.message : 'Unable to select device.';
		setStatus('Device error', 'error', message);
		setOverlayVisible(true);
		setConnected(false);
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
		setStatus('MIDI blocked', 'error', message);
		setOverlayVisible(true);
		setConnected(false);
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
			recordLatency(event.timestamp);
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
	scene.render();
	attachKeyboardFallback();

	const [storedPadMap, storedSound, storedProfiles, storedActiveProfile, storedLook, storedLookPresets] = await Promise.all([
		loadPadMap(),
		load('soundSettings'),
		readStrict('mappingProfiles'),
		load('activeMappingProfile'),
		readStrict('kitLook'),
		readStrict('kitLookPresets'),
	]);
	// A missing or malformed look falls back field by field to the default (parseKitLook never throws).
	const assessedLook = assessStoredLook(storedLook);
	const look = assessedLook.look;
	lookCanSave = assessedLook.canSave;
	lookBackup = assessedLook.backup;
	if (!lookCanSave) console.warn('DrumCompanion: the saved kit look could not be read; look changes will not be saved this session.');
	scene.applyLook(look);
	soundValues = parseSoundSettings(storedSound);
	if (storedPadMap) setPadMap(storedPadMap, false);

	mappingEditor = new MappingEditor(mappingEditorContainer, drumMapFromPadMap(padMap));
	mappingEditor.render();
	mappingEditor.onMapChange((map) => {
		setPadMap(applyDrumMapEdit(padMap, map), true);
		profilesPanel?.setModified(true);
	});

	const assessed = assessStoredProfiles(storedProfiles);
	const profiles = assessed.profiles;
	let pendingBackup: unknown = assessed.backup;
	const activeProfile = profiles.find((p) => p.id === storedActiveProfile);
	profilesPanel = new MappingProfilesPanel(profilesContainer, profiles, () => padMap);
	profilesPanel.setActive(activeProfile?.id ?? null);
	profilesPanel.onChange((list: MappingProfile[]) => {
		// Keep what was on disk before the first overwrite (once per session).
		if (pendingBackup !== undefined) {
			void save('mappingProfilesBackup', pendingBackup);
			pendingBackup = undefined;
		}
		void save('mappingProfiles', serializeProfiles(list));
	});
	profilesPanel.onActiveChange((id) => void save('activeMappingProfile', id));
	profilesPanel.onLoad((map) => {
		setPadMap(map, true);
		mappingEditor?.setMap(drumMapFromPadMap(map));
	});
	profilesPanel.render();
	if (assessed.status === 'load-failed') profilesPanel.setLocked('Profiles could not be loaded');
	else if (assessed.status === 'partial') profilesPanel.setNotice('Some saved profiles could not be read; a backup was kept.');
	// The stored map may have been edited after the profile was last loaded or saved.
	if (activeProfile && JSON.stringify(activeProfile.padMap) !== JSON.stringify(serializePadMap(padMap))) {
		profilesPanel.setModified(true);
	}
	const settings = new SettingsPanel(settingsRoot, deviceSelector, soundContainer, mappingEditor, profilesContainer);
	setupCustomizer(look, storedLookPresets, settings);
	// One header toolbar: device status, Customize, Settings.
	const toolbar = document.getElementById('toolbar');
	const toolbarButtons = [settingsRoot.querySelector('.kc-toggle'), settingsRoot.querySelector('.settings-toggle')];
	for (const button of toolbarButtons) if (toolbar && button) toolbar.appendChild(button);

	setupOverlay.onComplete((map) => {
		setPadMap(map, true);
		mappingEditor?.setMap(drumMapFromPadMap(map));
		profilesPanel?.setModified(true);
	});

	await setupMidi();
	if (!storedPadMap) openSetup();
	await setupSound();
};

void init();
