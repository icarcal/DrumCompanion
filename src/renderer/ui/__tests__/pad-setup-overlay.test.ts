import { PadSetupOverlay } from '../pad-setup-overlay';
import { PadMap } from '../../pads/pad-types';
import { SETUP_STEPS } from '../../pads/pad-setup';

function make() {
  const root = document.createElement('div');
  document.body.appendChild(root);
  const onHighlight = jest.fn();
  const overlay = new PadSetupOverlay(root, onHighlight);
  overlay.open();
  return { root, onHighlight, overlay };
}
const btn = (root: HTMLElement, text: string) =>
  Array.from(root.querySelectorAll('button')).find((b) => b.textContent === text);

describe('PadSetupOverlay', () => {
  it('shows label and step count', () => {
    const { root, overlay } = make();
    expect(root.textContent).toContain('Hit your kick');
    expect(root.textContent).toContain('Step 1 of 14');
    overlay.handleNote(38);
    expect(root.textContent).toContain('Got note 38');
    expect(root.textContent).toContain('Step 2 of 14');
  });

  it('Skip hidden on required steps', () => {
    const { root, overlay } = make();
    expect(btn(root, 'Skip')).toBeUndefined();
    overlay.handleNote(36);
    overlay.handleNote(38);
    expect(btn(root, 'Skip')).toBeDefined();
  });

  it('calls onHighlight with hihat-closed for hi-hat steps', () => {
    const { root, onHighlight, overlay } = make();
    expect(onHighlight).toHaveBeenLastCalledWith('kick');
    overlay.handleNote(36);
    overlay.handleNote(38);
    btn(root, 'Skip')!.click();
    expect(onHighlight).toHaveBeenLastCalledWith('hihat-closed');
  });

  it('shows conflict warning and Use anyway', () => {
    const { root, overlay } = make();
    overlay.handleNote(36);
    overlay.handleNote(36);
    expect(root.textContent).toContain('Note 36 is already used for Hit your kick');
    btn(root, 'Use anyway')!.click();
    expect(root.textContent).toContain('Step 3 of 14');
  });

  it('fires onComplete with the map', () => {
    const { overlay, root } = make();
    let result: PadMap | null = null;
    overlay.onComplete((m) => { result = m; });
    SETUP_STEPS.forEach((_, i) => overlay.handleNote(30 + i));
    expect(result).not.toBeNull();
    expect(result!.notes.size).toBe(14);
    expect(overlay.isOpen()).toBe(false);
    expect(root.querySelector('.pad-setup')).toBeNull();
  });

  it('Cancel closes without completing', () => {
    const { overlay, root } = make();
    const cb = jest.fn();
    overlay.onComplete(cb);
    btn(root, 'Cancel')!.click();
    expect(overlay.isOpen()).toBe(false);
    expect(cb).not.toHaveBeenCalled();
  });

  it('shows disconnected message', () => {
    const { root, overlay } = make();
    overlay.handleNote(36);
    overlay.setDisconnected(true);
    expect(root.textContent).toContain('Kit disconnected: plug it back in to continue');
    expect(root.textContent).toContain('Step 2 of 14');
    overlay.setDisconnected(false);
    expect(root.textContent).not.toContain('Kit disconnected');
  });
});
