export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export class CancelledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CancelledError';
  }
}
