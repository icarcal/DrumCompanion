import { parseKitLook, type KitLook } from '../../scene/kit-look';

export const UNDO_LIMIT = 30;

export class LookHistory {
  private stack: KitLook[] = [];
  private open = false;

  constructor(private readonly limit = UNDO_LIMIT) {}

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

  undo(): KitLook | null {
    this.open = false;
    return this.stack.pop() ?? null;
  }
}
