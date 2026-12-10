import { expect } from 'chai';
import { readFileSync } from 'node:fs';

import { validImage } from '../../src/modules/attendance/image-validation.js';

describe('private image validation', () => {
  const jpeg = readFileSync('tests/fixtures/m06-test-photo.jpg');
  const png = readFileSync('tests/fixtures/m06-test-photo.png');

  it('accepts a structurally valid labelled JPEG fixture', () => {
    expect(validImage(jpeg, 'image/jpeg')).to.equal(true);
  });

  it('rejects misleading headers, truncated data, and a mismatched content type', () => {
    expect(validImage(Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(100, 1), Buffer.from([0xff, 0xd9])]), 'image/jpeg')).to.equal(false);
    expect(validImage(jpeg.subarray(0, jpeg.length - 10), 'image/jpeg')).to.equal(false);
    expect(validImage(jpeg, 'image/png')).to.equal(false);
  });

  it('validates PNG chunks and CRCs', () => {
    expect(validImage(png, 'image/png')).to.equal(true);
    const corrupted = Buffer.from(png);
    corrupted[corrupted.length - 1] = corrupted[corrupted.length - 1]! ^ 1;
    expect(validImage(corrupted, 'image/png')).to.equal(false);
  });
});
