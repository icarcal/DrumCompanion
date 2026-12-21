import { DEFAULT_LOOK, LAYOUT_LIMITS, LAYOUT_PIECES, SHELL_DRUMS, type KitLook, type LayoutPiece, type ShellDrum } from '../../scene/kit-look';
import { section, slider, toggle, type Ctx } from './controls';
import { button, el } from '../dom';
import { PIECE_NAMES, setCustomShell } from './look-tabs';
import { t } from '../../i18n/i18n';

const signed = (v: number, unit: string, k = 100): string => {
  const n = Math.round(v * k);
  return `${n > 0 ? '+' : ''}${n} ${unit}`;
};
const isShellDrum = (p: LayoutPiece): p is ShellDrum => (SHELL_DRUMS as readonly string[]).includes(p);

export function resetPiece(look: KitLook, piece: LayoutPiece): void {
  look.layout[piece] = { ...DEFAULT_LOOK.layout[piece] };
  if (isShellDrum(piece)) setCustomShell(look, piece, false);
}

export function layoutTab(ctx: Ctx, selected: LayoutPiece, onSelect: (piece: LayoutPiece) => void): HTMLElement {
  const root = el('div', 'kc-tab-body');

  const pick = section(t('Piece'), t('Pick one here, or click it in the 3D view.'));
  const chips = el('div', 'kc-chips');
  chips.dataset.field = 'piece';
  const chipEls = LAYOUT_PIECES.map((p) => {
    const c = button('kc-chip', PIECE_NAMES[p], () => onSelect(p));
    c.dataset.value = p;
    c.classList.toggle('on', p === selected);
    chips.appendChild(c);
    return c;
  });
  ctx.sync((l) => chipEls.forEach((c) => c.classList.toggle('hidden-piece', !l.layout[c.dataset.value as LayoutPiece].visible)));
  pick.appendChild(chips);

  const p = selected;
  const L = LAYOUT_LIMITS;
  const piece = section(PIECE_NAMES[p]);
  piece.classList.add('kc-piece-section');
  piece.append(
    toggle(ctx, t('Visible'), 'layout.visible', (l) => l.layout[p].visible, (l, v) => (l.layout[p].visible = v)),
    slider(ctx, t('Left / right'), 'layout.x', { min: L.x.min, max: L.x.max, step: 0.01, format: (v) => signed(v, 'cm') }, (l) => l.layout[p].x, (l, v) => (l.layout[p].x = v)),
    slider(ctx, t('Height'), 'layout.y', { min: L.y.min, max: L.y.max, step: 0.01, format: (v) => signed(v, 'cm') }, (l) => l.layout[p].y, (l, v) => (l.layout[p].y = v)),
    slider(ctx, t('Back / front'), 'layout.z', { min: L.z.min, max: L.z.max, step: 0.01, format: (v) => signed(v, 'cm') }, (l) => l.layout[p].z, (l, v) => (l.layout[p].z = v)),
    slider(ctx, t('Size'), 'layout.scale', { min: L.scale.min, max: L.scale.max, step: 0.01, format: (v) => `${Math.round(v * 100)}%` }, (l) => l.layout[p].scale, (l, v) => (l.layout[p].scale = v)),
    slider(
      ctx,
      t('Spin'),
      'layout.rotY',
      { min: L.rotY.min, max: L.rotY.max, step: Math.PI / 180, format: (v) => signed(v, '°', 180 / Math.PI).replace(' °', '°') },
      (l) => l.layout[p].rotY,
      (l, v) => (l.layout[p].rotY = v),
    ),
  );
  const actions = el('div', 'kc-actions');
  actions.append(
    button('kc-btn kc-reset-piece', t('Reset this piece'), () => ctx.edit((l) => resetPiece(l, p), true)),
    button('kc-btn kc-btn-quiet kc-reset-layout', t('Reset all positions'), () =>
      ctx.edit((l) => {
        for (const q of LAYOUT_PIECES) l.layout[q] = { ...DEFAULT_LOOK.layout[q] };
      }, true),
    ),
  );
  piece.appendChild(actions);

  root.append(pick, piece);
  return root;
}
