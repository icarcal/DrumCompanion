import type { DrumMap, DrumPieceId, DrumMapPreset } from '../drums/drum-types';
import { DRUM_PIECES, getPresetMap } from '../drums/drum-map';
import { option } from './dom';
import { t } from '../i18n/i18n';

export class MappingEditor {
  private currentMap: DrumMap;
  private midiLearnTarget: DrumPieceId | null = null;
  private editorRoot: HTMLElement | null = null;
  private presetSelect: HTMLSelectElement | null = null;
  private onChangeCallback: ((map: DrumMap) => void) | null = null;

  constructor(readonly element: HTMLElement, initialMap: DrumMap) {
    this.currentMap = this.cloneMap(initialMap);
  }

  private cloneMap(map: DrumMap): DrumMap {
    return {
      name: map.name,
      noteToPiece: new Map(map.noteToPiece),
    };
  }

  render(): void {
    this.cleanupDOM();

    this.editorRoot = document.createElement('div');
    this.editorRoot.classList.add('mapping-editor');

    const presetRow = document.createElement('div');
    presetRow.classList.add('preset-row');

    const presetLabel = document.createElement('label');
    presetLabel.textContent = `${t('Preset')}: `;
    presetLabel.classList.add('preset-label');

    const presetSelect = document.createElement('select');
    presetSelect.classList.add('preset-selector');

    const presets: { value: DrumMapPreset; label: string }[] = [
      { value: 'gm', label: 'General MIDI' },
      { value: 'yamaha-dtx', label: 'Yamaha DTX' },
      { value: 'custom', label: t('Custom') },
    ];

    for (const preset of presets) {
      presetSelect.appendChild(option(preset.value, preset.label));
    }

    this.presetSelect = presetSelect;
    this.syncPresetSelection();

    presetSelect.addEventListener('change', () => {
      this.setPreset(presetSelect.value as DrumMapPreset);
    });

    presetRow.appendChild(presetLabel);
    presetRow.appendChild(presetSelect);
    this.editorRoot.appendChild(presetRow);

    const table = document.createElement('table');
    table.classList.add('mapping-table');

    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    const headers = [t('Drum Piece'), t('MIDI Note(s)'), t('Actions')];
    for (const headerText of headers) {
      const th = document.createElement('th');
      th.textContent = headerText;
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');

    for (const piece of DRUM_PIECES) {
      const row = document.createElement('tr');
      row.dataset.pieceId = piece.id;

      const nameCell = document.createElement('td');
      nameCell.textContent = piece.name;
      row.appendChild(nameCell);

      const noteCell = document.createElement('td');
      noteCell.classList.add('note-cell');
      noteCell.textContent = this.getNotesForPiece(piece.id);
      row.appendChild(noteCell);

      const actionsCell = document.createElement('td');
      const learnBtn = document.createElement('button');
      learnBtn.textContent = t('Learn');
      learnBtn.classList.add('kc-btn', 'learn-btn');
      learnBtn.addEventListener('click', () => {
        this.startMidiLearn(piece.id);
      });
      actionsCell.appendChild(learnBtn);
      row.appendChild(actionsCell);

      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    this.editorRoot.appendChild(table);
    this.element.appendChild(this.editorRoot);
  }

  private getNotesForPiece(pieceId: DrumPieceId): string {
    const notes: number[] = [];
    for (const [note, piece] of this.currentMap.noteToPiece) {
      if (piece === pieceId) {
        notes.push(note);
      }
    }
    return notes.length > 0 ? notes.sort((a, b) => a - b).join(', ') : '-';
  }

  setPreset(preset: DrumMapPreset): void {
    const presetMap = getPresetMap(preset);
    this.currentMap = this.cloneMap(presetMap);
    this.updateTableNotes();
    this.syncPresetSelection();
    this.notifyChange();
  }

  setMap(map: DrumMap): void {
    this.currentMap = this.cloneMap(map);
    this.updateTableNotes();
    this.syncPresetSelection();
  }

  getCurrentMap(): DrumMap {
    return this.currentMap;
  }

  startMidiLearn(pieceId: DrumPieceId): void {
    this.clearLearnHighlight();

    this.midiLearnTarget = pieceId;

    if (this.editorRoot) {
      const rows = this.editorRoot.querySelectorAll('table tbody tr');
      for (const row of rows) {
        if ((row as HTMLElement).dataset.pieceId === pieceId) {
          row.classList.add('midi-learn-active');
          break;
        }
      }
    }
  }

  handleMidiNote(note: number): void {
    if (!this.midiLearnTarget) {
      return;
    }

    this.currentMap.noteToPiece.set(note, this.midiLearnTarget);
    this.currentMap.name = 'Custom';

    this.midiLearnTarget = null;
    this.clearLearnHighlight();

    this.updateTableNotes();
    this.syncPresetSelection();

    this.notifyChange();
  }

  onMapChange(callback: (map: DrumMap) => void): void {
    this.onChangeCallback = callback;
  }

  private notifyChange(): void {
    this.onChangeCallback?.(this.currentMap);
  }

  private clearLearnHighlight(): void {
    if (this.editorRoot) {
      const activeRows = this.editorRoot.querySelectorAll('.midi-learn-active');
      for (const row of activeRows) {
        row.classList.remove('midi-learn-active');
      }
    }
  }

  private updateTableNotes(): void {
    if (!this.editorRoot) return;

    const rows = this.editorRoot.querySelectorAll('table tbody tr');
    for (const row of rows) {
      const pieceId = (row as HTMLElement).dataset.pieceId as DrumPieceId;
      const noteCell = row.querySelector('.note-cell');
      if (noteCell && pieceId) {
        noteCell.textContent = this.getNotesForPiece(pieceId);
      }
    }
  }

  private cleanupDOM(): void {
    if (this.editorRoot && this.editorRoot.parentNode) {
      this.editorRoot.parentNode.removeChild(this.editorRoot);
    }
    this.editorRoot = null;
    this.presetSelect = null;
  }

  destroy(): void {
    this.cleanupDOM();
    this.onChangeCallback = null;
    this.midiLearnTarget = null;
  }

  private resolvePresetFromMap(): DrumMapPreset {
    const name = this.currentMap.name.toLowerCase();
    if (name.includes('yamaha')) {
      return 'yamaha-dtx';
    }
    if (name.includes('general')) {
      return 'gm';
    }
    return 'custom';
  }

  private syncPresetSelection(): void {
    if (!this.presetSelect) return;
    this.presetSelect.value = this.resolvePresetFromMap();
  }
}
