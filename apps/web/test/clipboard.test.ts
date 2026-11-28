import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../src/api/clipboard.ts';

afterEach(() => vi.unstubAllGlobals());

describe('copyText', () => {
  it('nimmt die Zwischenablage-API, wenn es sie gibt', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText('192.168.1.20:25565')).toBe(true);
    expect(writeText).toHaveBeenCalledWith('192.168.1.20:25565');
  });

  it('kopiert über http ohne Zwischenablage-API mit dem alten Weg', async () => {
    vi.stubGlobal('navigator', {});
    let copied = '';
    const exec = vi.fn(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });
    document.execCommand = exec;
    expect(await copyText('192.168.1.20:25565')).toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
    expect(copied).toBe('192.168.1.20:25565');
    expect(document.querySelector('textarea')).toBeNull();
  });

  it('meldet false, wenn beides nicht geht', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('nein'); } } });
    document.execCommand = () => false;
    expect(await copyText('x')).toBe(false);
  });
});
