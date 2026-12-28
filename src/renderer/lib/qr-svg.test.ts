import { describe, expect, it } from 'vitest';
import { encodeQrSvg } from './qr-svg';

describe('encodeQrSvg', () => {
  it('encodes short and long URLs into valid square QR matrices with finder patterns', () => {
    const shortQr = encodeQrSvg('https://share.motusseed.com/m/abc12345');
    expect(shortQr).not.toBeNull();
    expect(shortQr!.size).toBeGreaterThanOrEqual(21);
    expect(shortQr!.modules.length).toBe(shortQr!.size * shortQr!.size);
    expect(shortQr!.viewBoxSize).toBe(shortQr!.size + shortQr!.quietZone * 2);
    expect(shortQr!.pathData.length).toBeGreaterThan(50);

    // Top-left finder pattern corner (0,0) and inner center (3,3) must be dark, separator (0,7) must be light
    expect(shortQr!.modules[0]).toBe(true);
    expect(shortQr!.modules[3 * shortQr!.size + 3]).toBe(true);
    expect(shortQr!.modules[7]).toBe(false);

    const longQr = encodeQrSvg(
      'https://edge.enterprise.example.com/ms/snapshot_1234567890abcdef?utm_source=seed-desktop&mode=readonly',
    );
    expect(longQr).not.toBeNull();
    expect(longQr!.size).toBeGreaterThan(shortQr!.size);
  });

  it('returns null for empty input', () => {
    expect(encodeQrSvg('')).toBeNull();
    expect(encodeQrSvg('   ')).toBeNull();
  });
});
