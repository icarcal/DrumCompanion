export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Work dropped on purpose because something newer replaced it; never shown to the user. */
export class CancelledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CancelledError';
  }
}
