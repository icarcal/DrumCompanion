import { debounced, load, read, save, saverWithBackup } from '../settings-store';

const saveSettings = jest.fn(async (_key: string, _value: unknown) => {});
const loadSettings = jest.fn(async (_key: string): Promise<unknown> => 'stored');

beforeEach(() => {
  jest.clearAllMocks();
  window.electronAPI = { saveSettings, loadSettings, listKits: async () => [] };
});

it('tells a failed read apart from a value, and load gives undefined for it', async () => {
  await expect(read('a')).resolves.toEqual({ failed: false, value: 'stored' });
  loadSettings.mockRejectedValueOnce(new Error('ipc'));
  await expect(read('a')).resolves.toEqual({ failed: true });
  loadSettings.mockRejectedValueOnce(new Error('ipc'));
  await expect(load('a')).resolves.toBeUndefined();
});

it('save never rejects', async () => {
  saveSettings.mockRejectedValueOnce(new Error('disk'));
  await expect(save('a', 1)).resolves.toBeUndefined();
});

it('writes the backup once, before the first save', () => {
  const write = saverWithBackup('looks', { old: true });
  write(1);
  write(2);
  expect(saveSettings.mock.calls).toEqual([['looksBackup', { old: true }], ['looks', 1], ['looks', 2]]);
});

it('writes no backup when there is nothing to keep', () => {
  saverWithBackup('looks', undefined)(1);
  expect(saveSettings.mock.calls).toEqual([['looks', 1]]);
});

describe('debounced', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('writes only the last value after a pause', () => {
    const write = jest.fn();
    const saver = debounced<number>(write);
    saver.save(1);
    jest.advanceTimersByTime(299);
    saver.save(2);
    jest.advanceTimersByTime(299);
    expect(write).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(write.mock.calls).toEqual([[2]]);
  });

  it('flush writes a waiting value once, and nothing when idle', () => {
    const write = jest.fn();
    const saver = debounced<number>(write);
    saver.flush();
    expect(write).not.toHaveBeenCalled();
    saver.save(5);
    saver.flush();
    jest.runAllTimers();
    expect(write.mock.calls).toEqual([[5]]);
  });
});
