function jpeg(bytes: Buffer): boolean {
  if (bytes.length < 32 || bytes.readUInt16BE(0) !== 0xffd8) return false;
  let offset = 2;
  let hasFrame = false;
  let hasScan = false;
  while (offset < bytes.length) {
    if (bytes[offset++] !== 0xff) return false;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined) return false;
    if (marker === 0xd9) return hasFrame && hasScan && offset === bytes.length;
    if (marker === 0xd8 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) return false;
    if (offset + 2 > bytes.length) return false;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.length) return false;
    if ([0xc0, 0xc1, 0xc2, 0xc3].includes(marker)) {
      if (segmentLength < 8) return false;
      const height = bytes.readUInt16BE(offset + 3);
      const width = bytes.readUInt16BE(offset + 5);
      if (height === 0 || width === 0 || height * width > 25_000_000) return false;
      hasFrame = true;
    }
    if (marker === 0xda) {
      if (!hasFrame) return false;
      hasScan = true;
      offset += segmentLength;
      while (offset < bytes.length) {
        if (bytes[offset] !== 0xff) { offset++; continue; }
        const next = bytes[offset + 1];
        if (next === 0x00 || (next !== undefined && next >= 0xd0 && next <= 0xd7)) { offset += 2; continue; }
        if (next === 0xff) { offset++; continue; }
        break;
      }
      continue;
    }
    offset += segmentLength;
  }
  return false;
}

function crc32(bytes: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function png(bytes: Buffer): boolean {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false;
  let offset = 8;
  let hasHeader = false;
  let hasData = false;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    if (length > 5_000_000 || offset + length + 12 > bytes.length) return false;
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const expectedCrc = bytes.readUInt32BE(offset + length + 8);
    if (crc32(bytes.subarray(offset + 4, offset + length + 8)) !== expectedCrc) return false;
    if (type === 'IHDR') {
      if (hasHeader || offset !== 8 || length !== 13) return false;
      const width = bytes.readUInt32BE(offset + 8);
      const height = bytes.readUInt32BE(offset + 12);
      if (width === 0 || height === 0 || width * height > 25_000_000) return false;
      hasHeader = true;
    } else if (type === 'IDAT') {
      if (!hasHeader) return false;
      hasData = true;
    } else if (type === 'IEND') {
      return length === 0 && hasHeader && hasData && offset + 12 === bytes.length;
    }
    offset += length + 12;
  }
  return false;
}

export function validImage(bytes: Buffer, contentType: string): boolean {
  return contentType === 'image/jpeg' ? jpeg(bytes) : contentType === 'image/png' ? png(bytes) : false;
}
