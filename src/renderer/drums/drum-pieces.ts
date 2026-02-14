import type { DrumPieceId } from './drum-types';

export interface DrumPieceVisual {
  id: DrumPieceId;
  cx: number;  // center X in viewBox coordinates (0-1000)
  cy: number;  // center Y in viewBox coordinates (0-800)
  rx: number;  // ellipse X radius
  ry: number;  // ellipse Y radius
  color: string;  // fill color (hex)
  label: string;  // display name
}

/**
 * Visual layout for a front-facing (audience perspective) drum kit.
 *
 * Audience perspective means:
 * - Hi-hat is on the RIGHT (player's left)
 * - Ride is on the LEFT (player's right)
 * - Toms descend left-to-right from audience view
 * - Kick is at bottom center
 * - Cymbals are at the top
 */
export const DRUM_PIECE_VISUALS: DrumPieceVisual[] = [
  // Cymbals (top row)
  {
    id: 'crash',
    cx: 280,
    cy: 120,
    rx: 85,
    ry: 30,
    color: '#D4AF37',
    label: 'Crash',
  },
  {
    id: 'ride',
    cx: 200,
    cy: 250,
    rx: 90,
    ry: 32,
    color: '#C5A028',
    label: 'Ride',
  },
  {
    id: 'hihat-closed',
    cx: 780,
    cy: 200,
    rx: 70,
    ry: 25,
    color: '#BFA22E',
    label: 'HH Closed',
  },
  {
    id: 'hihat-open',
    cx: 780,
    cy: 130,
    rx: 75,
    ry: 27,
    color: '#CCAD2A',
    label: 'HH Open',
  },

  // Toms (middle row, descending left to right from audience view)
  {
    id: 'tom-high',
    cx: 400,
    cy: 280,
    rx: 60,
    ry: 40,
    color: '#4A90D9',
    label: 'High Tom',
  },
  {
    id: 'tom-mid',
    cx: 550,
    cy: 290,
    rx: 65,
    ry: 43,
    color: '#3A7BC8',
    label: 'Mid Tom',
  },
  {
    id: 'tom-low',
    cx: 720,
    cy: 420,
    rx: 75,
    ry: 50,
    color: '#2B66B7',
    label: 'Low Tom',
  },

  // Snare (center-right, above kick)
  {
    id: 'snare',
    cx: 620,
    cy: 450,
    rx: 70,
    ry: 45,
    color: '#E85D5D',
    label: 'Snare',
  },

  // Kick (bottom center)
  {
    id: 'kick',
    cx: 500,
    cy: 600,
    rx: 100,
    ry: 80,
    color: '#5B5B5B',
    label: 'Kick',
  },

  // Hi-hat pedal (near hi-hat, bottom right)
  {
    id: 'hihat-pedal',
    cx: 820,
    cy: 650,
    rx: 40,
    ry: 20,
    color: '#A09030',
    label: 'HH Pedal',
  },
];
