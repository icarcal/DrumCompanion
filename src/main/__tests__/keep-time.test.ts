/**
 * @jest-environment node
 */
import { registerKeepTimeIpc } from '../keep-time';
import { IPC } from '../../shared/ipc';

function setup() {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => void>();
  const ipcMain = { on: jest.fn((channel: string, h: (event: unknown, ...args: unknown[]) => void) => handlers.set(channel, h)) };
  registerKeepTimeIpc(ipcMain as never);
  const sender = { setBackgroundThrottling: jest.fn() };
  const send = (on: unknown) => handlers.get(IPC.keepTime)!({ sender }, on);
  return { send, sender };
}

describe('keep-time IPC', () => {
  it('keeps the window at full speed while the metronome plays, and lets it slow down again after', () => {
    const { send, sender } = setup();
    send(true);
    expect(sender.setBackgroundThrottling).toHaveBeenLastCalledWith(false);
    send(false);
    expect(sender.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
  });

  it('anything but true lets the window slow down', () => {
    const { send, sender } = setup();
    send('yes');
    expect(sender.setBackgroundThrottling).toHaveBeenLastCalledWith(true);
  });
});
