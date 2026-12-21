import type { KitLook } from '../../scene/kit-look';
import { button, el } from '../dom';

export type Edit = (mutate: (look: KitLook) => void, final: boolean) => void;

export interface Ctx {
  look: () => KitLook;
  edit: Edit;
  end: () => void;
  sync: (fn: (look: KitLook) => void) => void;
}

export function section(title: string, hint?: string): HTMLElement {
  const s = el('section', 'kc-section');
  s.appendChild(el('h3', 'kc-section-title', title));
  if (hint) s.appendChild(el('p', 'kc-hint', hint));
  return s;
}

function row(label: string, control: HTMLElement, field: string): HTMLElement {
  const r = el('div', 'kc-row');
  r.dataset.field = field;
  const l = el('span', 'kc-label', label);
  r.append(l, control);
  return r;
}

export function colorField(ctx: Ctx, label: string, field: string, get: (l: KitLook) => string, set: (l: KitLook, v: string) => void): HTMLElement {
  const wrap = el('label', 'kc-color');
  const input = el('input');
  input.type = 'color';
  input.dataset.field = field;
  const hex = el('span', 'kc-hex');
  wrap.append(input, hex);
  input.addEventListener('input', () => ctx.edit((l) => set(l, input.value), false));
  input.addEventListener('change', () => ctx.edit((l) => set(l, input.value), true));
  input.addEventListener('blur', ctx.end);
  ctx.sync((l) => {
    const v = get(l);
    if (input.value !== v) input.value = v;
    hex.textContent = v.toUpperCase();
  });
  return row(label, wrap, field);
}

export function segmented<T extends string>(
  ctx: Ctx,
  label: string,
  field: string,
  options: readonly T[],
  names: Record<T, string>,
  get: (l: KitLook) => T,
  set: (l: KitLook, v: T) => void,
): HTMLElement {
  const group = el('div', 'kc-seg');
  group.setAttribute('role', 'radiogroup');
  group.dataset.field = field;
  const buttons = options.map((o) => {
    const b = button('kc-seg-btn', names[o], () => ctx.edit((l) => set(l, o), true));
    b.dataset.value = o;
    b.setAttribute('role', 'radio');
    group.appendChild(b);
    return b;
  });
  ctx.sync((l) => {
    const v = get(l);
    for (const b of buttons) {
      const on = b.dataset.value === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-checked', String(on));
    }
  });
  const r = row(label, group, field);
  if (options.length >= 4) r.classList.add('kc-row-stack');
  return r;
}

export interface SliderSpec {
  min: number;
  max: number;
  step: number;
  format: (v: number) => string;
}

export function slider(ctx: Ctx, label: string, field: string, spec: SliderSpec, get: (l: KitLook) => number, set: (l: KitLook, v: number) => void): HTMLElement {
  const wrap = el('div', 'kc-slider');
  const input = el('input');
  input.type = 'range';
  input.min = String(spec.min);
  input.max = String(spec.max);
  input.step = String(spec.step);
  input.dataset.field = field;
  const out = el('output', 'kc-readout');
  wrap.append(input, out);
  input.addEventListener('input', () => ctx.edit((l) => set(l, Number(input.value)), false));
  input.addEventListener('change', () => ctx.edit((l) => set(l, Number(input.value)), true));
  input.addEventListener('blur', ctx.end);
  ctx.sync((l) => {
    const v = get(l);
    if (Number(input.value) !== v) input.value = String(v);
    const pct = ((v - spec.min) / (spec.max - spec.min)) * 100;
    input.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct))}%`);
    out.textContent = spec.format(v);
  });
  return row(label, wrap, field);
}

export function textField(ctx: Ctx, label: string, field: string, maxLength: number, get: (l: KitLook) => string, set: (l: KitLook, v: string) => void): HTMLElement {
  const input = el('input', 'kc-text');
  input.type = 'text';
  input.maxLength = maxLength;
  input.spellcheck = false;
  input.dataset.field = field;
  input.addEventListener('input', () => ctx.edit((l) => set(l, input.value), false));
  input.addEventListener('change', () => ctx.edit((l) => set(l, input.value), true));
  input.addEventListener('blur', ctx.end);
  ctx.sync((l) => {
    const v = get(l);
    if (input.value !== v && document.activeElement !== input) input.value = v;
  });
  return row(label, input, field);
}

export function toggle(ctx: Ctx, label: string, field: string, get: (l: KitLook) => boolean, set: (l: KitLook, v: boolean) => void): HTMLElement {
  const b = el('button', 'kc-switch');
  b.type = 'button';
  b.setAttribute('role', 'switch');
  b.dataset.field = field;
  b.appendChild(el('span', 'kc-switch-knob'));
  b.addEventListener('click', () => ctx.edit((l) => set(l, !get(l)), true));
  ctx.sync((l) => {
    const on = get(l);
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
  return row(label, b, field);
}
