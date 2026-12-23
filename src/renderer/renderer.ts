import '@fontsource/barlow/latin-400.css';
import '@fontsource/barlow/latin-500.css';
import '@fontsource/barlow/latin-600.css';
import '@fontsource/barlow-condensed/latin-600.css';
import './styles/main.css';
import './styles/settings.css';
import './styles/mapping-profiles.css';
import './styles/kit-customizer.css';
import './styles/lessons.css';

import { MIDIManager } from './midi/midi-manager';
import { WebAudioEngine } from './audio/audio-engine';
import { NativeAudioEngine, createIpcBridge } from './audio/native-audio-engine';
import { engineModesFor, supportedMode } from './audio/engine-switch';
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
import { languageSelect } from './ui/language-select';
import type { Language } from '../shared/language';
import { language, t, translatePage } from './i18n/i18n';
import { hideSplash, nextFrames } from './ui/splash';
import { HitNumbers } from './ui/hit-numbers';
import { timelinePicker } from './ui/timeline-picker';
import { TimelineStrip } from './ui/timeline-strip';
import { HitLog, type TimelineMode, parseTimelineMode } from './timeline/timeline';
import { visualFor } from './scene/visual-piece';
import { LatencyReadout } from './ui/latency-readout';
import { lookPresets } from './looks/look-presets-store';
import { type StoredRead, debounced, load, read, save, saverWithBackup } from './storage/settings-store';
import { MetronomeBar, metronomeKey } from './ui/metronome-bar';
import { MetronomeController, keepingTime } from './metronome/metronome-controller';
import { MetronomeSettings, parseMetronomeSettings } from './metronome/metronome-settings';
import { TapTempo } from './metronome/tap-tempo';
import { LessonSession } from './lessons/lesson-session';
import { LessonProgress, parseLessonProgress } from './lessons/lesson-progress';
import { LessonLane } from './ui/lesson-lane';
import { LessonsList } from './ui/lessons-list';

translatePage(document);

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
const quickSound = document.getElementById('quick-sound');
const actions = document.getElementById('actions');
const stripHost = document.getElementById('strip');
const laneHost = document.getElementById('lesson-lane');
const settingsRoot = document.getElementById('settings-root');
const kitFrame = kitContainer?.parentElement;
const toolbar = document.getElementById('toolbar');

if (!app || !kitContainer || !kitFrame || !deviceOverlay || !statusPill || !statusNote || !settingsRoot || !toolbar || !quickSound || !actions || !stripHost || !laneHost) {
	throw new Error('Missing required DOM elements for DrumCompanion.');
}

const pieceNameById = new Map(DRUM_PIECES.map((piece) => [piece.id, piece.name]));

const midiManager = new MIDIManager();
const webAudio = new WebAudioEngine();
const nativeAudio = window.nativeAudio ? new NativeAudioEngine(createIpcBridge(window.nativeAudio)) : null;
let nativeStatus: NativeStatus = 'missing';

const latency = new LatencyReadout(toolbar);
const hitLog = new HitLog();
const scene = new StageScene(kitContainer, hitLog);
const strip = new TimelineStrip(stripHost, hitLog);
const hitNumbers = new HitNumbers(kitContainer);
new TipsButton(actions, t('Mapping tips'), [
	t('Your kit connects by itself when it is plugged in.'),
	t('Settings → Sound → Run pad setup again: hit each pad when asked, then press and release the hi-hat pedal.'),
	t('Save your mapping as a profile in Settings → Mapping profiles, and switch between profiles any time.'),
	t('Settings → Advanced: use Learn and hit a pad to fix a single note.'),
	t('Turn the drum module volume down and listen through the computer.'),
	t('No kit plugged in? Play with the keyboard: A kick, S snare, D hi-hat, J high tom, K mid tom, L low tom, Space crash, R ride.'),
]);

const setupOverlay = new PadSetupOverlay(kitFrame, (piece) => scene.highlight(piece));

const deviceSelectorContainer = document.createElement('div');
const mappingEditorContainer = document.createElement('div');
const soundContainer = document.createElement('div');
const profilesContainer = document.createElement('div');
const deviceSelector = new DeviceSelector(deviceSelectorContainer);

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

const showDevice = (connected: boolean, label: string, state: 'ok' | 'warn' | 'error', note: string): void => {
	setStatus(label, state, note);
	setOverlayVisible(!connected);
	setupOverlay.setDisconnected(!connected);
};

const pieceLabel = (hit: PadHit): string => {
	const name = pieceNameById.get(hit.piece) ?? hit.piece;
	return hit.zone === 'head' ? name : `${name} ${t(hit.zone)}`;
};

let timelineMode: TimelineMode = 'ring';
let session: LessonSession | null = null;
let lessonsList: LessonsList | null = null;

// While a lesson is open its note lane takes the timeline's place; the chosen timeline comes back when it closes.
const setTimeline = (mode: TimelineMode): void => {
	timelineMode = mode;
	if (session?.isOpen) return;
	app.dataset.timeline = mode;
	scene.setTimeline(mode);
	strip.setVisible(mode === 'strip');
};

const changeLanguage = async (next: Language): Promise<void> => {
	soundSaver.flush();
	await save('language', next);
	window.location.reload();
};

const setPadMap = (map: PadMap, persist: boolean): void => {
	padMap = map;
	hihat = initialHihatState(padMap);
	scene.setHihatOpenness(hihatOpenness(padMap, hihat));
	if (persist) void save('padMap', serializePadMap(padMap));
};

const loadPadMap = async (): Promise<PadMap | null> => {
	const stored = deserializePadMap(await load('padMap'));
	if (stored) return stored;
	const old = await load('drumMap');
	if (old && typeof old === 'object') {
		try {
			return padMapFromDrumMap(deserializeMap(old));
		} catch {
		}
	}
	return null;
};

const soundSaver = debounced<SoundSettingsValues>((values) => void save('soundSettings', values));
const metronomeSaver = debounced<MetronomeSettings>((values) => void save('metronome', values));
let metronome: MetronomeController | null = null;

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
engines.onAudioBusy(() => {
	session?.audioBusy();
	metronome?.audioBusy();
});
engines.onOutputChange(() => session?.audioBusy());
engines.onAudioReady(() => metronome?.audioReady());
engines.onAudioFailed(() => metronome?.audioFailed());

const setupMetronome = (stored: unknown): void => {
	const host = document.getElementById('metronome');
	if (!host) return;
	const tapper = new TapTempo();
	const bar = new MetronomeBar(host, {
		toggle: () => toggleMetronome(),
		update: (patch) => metronome?.update(patch),
		tap: () => {
			const bpm = tapper.tap(performance.now());
			if (bpm !== null) metronome?.update({ bpm });
		},
	});
	metronome = new MetronomeController({
		engine: () => engines.audio,
		view: keepingTime(bar, (on) => window.electronAPI.keepTime?.(on)),
		save: (values) => metronomeSaver.save(values),
		initial: parseMetronomeSettings(stored),
	});
	window.addEventListener('beforeunload', () => metronomeSaver.flush());
};

// M and the bar's start button run a lesson try while a lesson is open, and the plain metronome otherwise.
const toggleMetronome = (): void => {
	if (session?.isOpen) session.toggle();
	else metronome?.toggle();
};

const lessonSaver = debounced<LessonProgress>((values) => void save('lessons', values));

const setupLessons = (stored: unknown): void => {
	const host = document.getElementById('metronome');
	if (!host || !metronome) return;
	let progress = parseLessonProgress(stored);
	let shown: { id: string; step: number } | null = null;
	const remember = (p: LessonProgress): void => {
		progress = p;
		lessonSaver.save(p);
		lessonsList?.render(p);
	};
	const lane = new LessonLane(laneHost, {
		toggle: () => session?.toggle(),
		again: () => session?.toggle(),
		next: () => shown && session?.open(shown.id, shown.step + 1),
		back: () => {
			session?.close();
			lessonsList?.open();
		},
		close: () => session?.close(),
	});
	session = new LessonSession({
		metronome,
		view: {
			show: (state) => {
				shown = { id: state.rudiment.id, step: state.step };
				lane.show(state);
			},
			hide: () => lane.hide(),
			highlight: (hand) => {
				if (hand === null) scene.highlight(null);
				else scene.highlight(hand === 'L' && progress.handCheck ? visualFor(progress.leftPad) : 'snare');
			},
		},
		position: () => engines.audio.metronomePosition(),
		progress: () => progress,
		saveProgress: remember,
		onOpen: (open) => {
			if (open) {
				app.dataset.timeline = 'off';
				app.dataset.lesson = 'on';
				scene.setTimeline('off');
				strip.setVisible(false);
			} else {
				delete app.dataset.lesson;
				scene.highlight(null);
				setTimeline(timelineMode);
			}
		},
	});
	lessonsList = new LessonsList(settingsRoot, host, {
		pick: (id, step) => session?.open(id, step),
		setHandCheck: (on) => remember({ ...progress, handCheck: on }),
		setLeftPad: (pad) => remember({ ...progress, leftPad: pad }),
	});
	lessonsList.render(progress);
	window.addEventListener('beforeunload', () => lessonSaver.flush());
};

const setupSound = async (): Promise<void> => {
	let kits: KitInfo[] = [];
	let listError: string | null = null;
	try {
		kits = await window.electronAPI.listKits();
	} catch (error) {
		listError = error instanceof Error ? error.message : t('Unable to list kits.');
	}

	const initialKit = kits.find((k) => k.id === soundValues.kitId) ?? kits[0];
	if (initialKit) soundValues.kitId = initialKit.id;

	if (nativeAudio) nativeStatus = await nativeAudio.status();
	const engineModes = engineModesFor(window.electronAPI.platform);
	soundValues.audioEngine = supportedMode(soundValues.audioEngine, engineModes);
	soundSettings = new SoundSettings(soundContainer, kits, soundValues, () => engines.audio.listOutputDevices(), quickSound, engineModes);
	soundSettings.render();
	soundSettings.setNativeStatus(nativeStatus);
	soundSettings.setError(listError);
	soundSettings.onRunSetup(() => openSetup());
	soundSettings.onEngineSelect((mode) => void engines.switchEngine(mode));
	soundSettings.onChange((values) => {
		const kitChanged = values.kitId !== soundValues.kitId;
		const deviceChanged = values.outputDeviceId !== soundValues.outputDeviceId;
		soundValues = values;
		engines.applyVolumes();
		soundSaver.save(soundValues);
		if (deviceChanged) void engines.setOutputDevice(values.outputDeviceId);
		if (kitChanged && values.kitId) void engines.changeKit(values.kitId);
	});

	await engines.switchEngine(soundValues.audioEngine);
};

const setupLook = (storedLook: StoredRead, storedPresets: StoredRead): KitCustomizer => {
	const { look, canSave, backup } = assessStoredLook(storedLook);
	scene.applyLook(look);

	const presets = lookPresets.assess(storedPresets);
	const customizer = new KitCustomizer({
		root: settingsRoot,
		toggleHost: actions,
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
	if (presets.status === 'load-failed') customizer.setPresetsLocked(t('Saved looks could not be loaded.'));
	else if (presets.status === 'partial') customizer.setPresetsNotice(t('Some saved looks could not be read; a backup was kept.'));
	return customizer;
};

const playHit = (hit: PadHit, velocity: number, time = performance.now(), keyboard = false): void => {
	engines.audio.play(hit, velocity);
	session?.hit(hit.piece, velocity, time, keyboard);
	const piece = visualFor(hit.piece);
	hitLog.add(piece, velocity, time);
	scene.hit(hit.piece, velocity);
	strip.hit(pieceLabel(hit), piece, velocity);
	hitNumbers.show(piece, velocity, scene.screenPoint(piece));
};

const openSetup = (): void => {
	session?.close();
	lessonsList?.close();
	setupOverlay.open();
	setupOverlay.setDisconnected(selectedDeviceId === null);
};

const updateDevices = (): void => {
	const devices = midiManager.getDevices();
	devicesCache = devices.map((device) => ({ id: device.id, name: device.name || t('Unknown device') }));
	deviceSelector.updateDevices(devices);

	const stillSelected = selectedDeviceId && devices.some((d) => d.id === selectedDeviceId);
	if (!stillSelected) selectedDeviceId = null;

	const autoId = deviceSelector.getSelectedDeviceId();
	if (autoId && autoId !== selectedDeviceId) {
		selectDevice(autoId);
		return;
	}

	if (!selectedDeviceId) {
		showDevice(false, t('No device'), 'warn', t('Connect a MIDI device to begin.'));
	}
};

const selectDevice = (deviceId: string): void => {
	try {
		midiManager.selectDevice(deviceId);
		selectedDeviceId = deviceId;
		const deviceName = devicesCache.find((device) => device.id === deviceId)?.name ?? t('MIDI device');
		showDevice(true, t('Connected'), 'ok', t('Listening to {device}.', { device: deviceName }));
	} catch (error) {
		selectedDeviceId = null;
		const message = error instanceof Error ? error.message : t('Unable to select device.');
		showDevice(false, t('Device error'), 'error', message);
	}
};

const attachKeyboardFallback = (): void => {
	window.addEventListener('keydown', (event) => {
		if (metronomeKey(event)) {
			toggleMetronome();
			return;
		}
		if (event.repeat) return;
		const target = event.target as HTMLElement | null;
		if (target && ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON'].includes(target.tagName)) return;

		const piece = KEYBOARD_MAP[event.key.toLowerCase()];
		if (!piece) return;
		playHit({ piece, zone: 'head' }, DEFAULT_VELOCITY, performance.now(), true);
		setOverlayVisible(false);
	});
};

const setupMidi = async (): Promise<void> => {
	setStatus(t('Initializing'), 'warn', t('Requesting MIDI access.'));
	try {
		await midiManager.initialize();
	} catch (error) {
		const message = error instanceof Error ? error.message : t('MIDI access denied.');
		showDevice(false, t('MIDI blocked'), 'error', message);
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
			playHit(hit, event.velocity, event.timestamp);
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

const init = async (): Promise<void> => {
	attachKeyboardFallback();

	const painted = nextFrames(2);
	const [storedPadMap, storedSound, storedProfiles, storedActiveProfile, storedLook, storedLookPresets, storedTimeline, storedMetronome, storedLessons] = await Promise.all([
		loadPadMap(),
		load('soundSettings'),
		read('mappingProfiles'),
		load('activeMappingProfile'),
		read('kitLook'),
		read('kitLookPresets'),
		load('timeline'),
		load('metronome'),
		load('lessons'),
	]);
	setupMetronome(storedMetronome);
	setupLessons(storedLessons);
	const customizer = setupLook(storedLook, storedLookPresets);
	const timeline = parseTimelineMode(storedTimeline);
	setTimeline(timeline);
	await painted;
	scene.render();
	void nextFrames(2).then(hideSplash);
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
	if (profiles.status === 'load-failed') profilesPanel.setLocked(t('Profiles could not be loaded'));
	else if (profiles.status === 'partial') profilesPanel.setNotice(t('Some saved profiles could not be read; a backup was kept.'));
	if (activeProfile && JSON.stringify(activeProfile.padMap) !== JSON.stringify(serializePadMap(padMap))) {
		profilesPanel.setModified(true);
	}
	const settings = new SettingsPanel(settingsRoot, deviceSelector, soundContainer, mappingEditor, profilesContainer, actions, [
		[t('Language'), languageSelect(language, changeLanguage)],
		[t('Timeline'), timelinePicker(timeline, (mode) => {
			setTimeline(mode);
			void save('timeline', mode);
		})],
	]);
	customizer.onOpen(() => {
		settings.close();
		lessonsList?.close();
	});
	settings.onOpen(() => {
		customizer.close();
		lessonsList?.close();
	});
	lessonsList?.onOpen(() => {
		settings.close();
		customizer.close();
	});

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

void init().catch((error) => {
	hideSplash();
	throw error;
});
