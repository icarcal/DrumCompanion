import type { DrumMap, DrumPieceId, DrumMapPreset } from '../drums/drum-types';
import { DRUM_PIECES, getPresetMap } from '../drums/drum-map';

export class MappingEditor {
  private container: HTMLElement;
  private currentMap: DrumMap;
  private midiLearnActive: boolean = false;
  private midiLearnTarget: DrumPieceId | null = null;
  private editorRoot: HTMLElement | null = null;
  private presetSelect: HTMLSelectElement | null = null;
  private onChangeCallback: ((map: DrumMap) => void) | null = null;

  constructor(container: HTMLElement, initialMap: DrumMap) {
    this.container = container;
    this.currentMap = this.cloneMap(initialMap);
  }

  private cloneMap(map: DrumMap): DrumMap {
    return {
      name: map.name,
      noteToPiece: new Map(map.noteToPiece),
    };
  }

  render(): void {
    // Clean up previous render
    this.cleanupDOM();

    this.editorRoot = document.createElement('div');
    this.editorRoot.classList.add('mapping-editor');

    // Preset selector
    const presetRow = document.createElement('div');
    presetRow.classList.add('preset-row');

    const presetLabel = document.createElement('label');
    presetLabel.textContent = 'Preset: ';
    presetLabel.classList.add('preset-label');

    const presetSelect = document.createElement('select');
    presetSelect.classList.add('preset-selector');

    const presets: { value: DrumMapPreset; label: string }[] = [
      { value: 'gm', label: 'General MIDI' },
      { value: 'yamaha-dtx', label: 'Yamaha DTX' },
      { value: 'custom', label: 'Custom' },
    ];

    for (const preset of presets) {
      const option = document.createElement('option');
      option.value = preset.value;
      option.textContent = preset.label;
      presetSelect.appendChild(option);
    }

    this.presetSelect = presetSelect;
    this.syncPresetSelection();

    presetSelect.addEventListener('change', () => {
      this.setPreset(presetSelect.value as DrumMapPreset);
    });

    presetRow.appendChild(presetLabel);
    presetRow.appendChild(presetSelect);
    this.editorRoot.appendChild(presetRow);

    // Table
    const table = document.createElement('table');
    table.classList.add('mapping-table');

    // Header
    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    const headers = ['Drum Piece', 'MIDI Note(s)', 'Actions'];
    for (const headerText of headers) {
      const th = document.createElement('th');
      th.textContent = headerText;
      headerRow.appendChild(th);
    }
    thead.appendChild(headerRow);
    table.appendChild(thead);

    // Body
    const tbody = document.createElement('tbody');

    for (const piece of DRUM_PIECES) {
      const row = document.createElement('tr');
      row.dataset.pieceId = piece.id;

      // Drum Piece column
      const nameCell = document.createElement('td');
      nameCell.textContent = piece.name;
      row.appendChild(nameCell);

      // MIDI Note(s) column
      const noteCell = document.createElement('td');
      noteCell.classList.add('note-cell');
      noteCell.textContent = this.getNotesForPiece(piece.id);
      row.appendChild(noteCell);

      // Actions column
      const actionsCell = document.createElement('td');
      const learnBtn = document.createElement('button');
      learnBtn.textContent = 'Learn';
      learnBtn.classList.add('learn-btn');
      learnBtn.addEventListener('click', () => {
        this.startMidiLearn(piece.id);
      });
      actionsCell.appendChild(learnBtn);
      row.appendChild(actionsCell);

      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    this.editorRoot.appendChild(table);
    this.container.appendChild(this.editorRoot);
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

  /** Replaces the shown map (e.g. after pad setup) without notifying listeners. */
  setMap(map: DrumMap): void {
    this.currentMap = this.cloneMap(map);
    this.updateTableNotes();
    this.syncPresetSelection();
  }

  getCurrentMap(): DrumMap {
    return this.currentMap;
  }

  startMidiLearn(pieceId: DrumPieceId): void {
    // Clear any previous learn state
    this.clearLearnHighlight();

    this.midiLearnActive = true;
    this.midiLearnTarget = pieceId;

    // Highlight the target row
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
    if (!this.midiLearnActive || !this.midiLearnTarget) {
      return;
    }

    // Map the note to the target piece
    this.currentMap.noteToPiece.set(note, this.midiLearnTarget);
    this.currentMap.name = 'Custom';

    // Deactivate MIDI Learn
    this.midiLearnActive = false;
    this.midiLearnTarget = null;
    this.clearLearnHighlight();

    // Update the table display
    this.updateTableNotes();
    this.syncPresetSelection();

    // Notify listeners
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
    this.midiLearnActive = false;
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
    if (name.includes('custom')) {
      return 'custom';
    }
    return 'custom';
  }

  private syncPresetSelection(): void {
    if (!this.presetSelect) return;
    this.presetSelect.value = this.resolvePresetFromMap();
  }
}
