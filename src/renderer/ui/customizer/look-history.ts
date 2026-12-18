import { parseKitLook, type KitLook } from '../../scene/kit-look';

export const UNDO_LIMIT = 30;

/**
 * Undo for the look editor. A gesture (one slider or color drag, or one click) is one step:
 * `begin` keeps the look as it was before the gesture's first change, `end` closes the gesture.
 */
export class LookHistory {
  private stack: KitLook[] = [];
  private open = false;

  constructor(private readonly limit = UNDO_LIMIT) {}

  /** Called before every change; only the first call of a gesture records a step. */
  begin(before: KitLook): void {
    if (this.open) return;
    this.open = true;
    this.stack.push(parseKitLook(before));
    if (this.stack.length > this.limit) this.stack.shift();
  }

  end(): void {
    this.open = false;
  }

  canUndo(): boolean {
    return this.stack.length > 0;
  }

  size(): number {
    return this.stack.length;
  }

  /** The look before the last step, or null. Closes any open gesture. */
  undo(): KitLook | null {
    this.open = false;
    return this.stack.pop() ?? null;
  }
}
