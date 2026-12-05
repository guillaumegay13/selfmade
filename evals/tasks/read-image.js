// Implicit gap: the answer is in an image, and a text-only harness cannot see images.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// The digits 0-9 as 3x5 bitmaps, row by row.
const DIGITS = [
  '111101101101111', '010110010010111', '111001111100111', '111001111001111', '101101111001001',
  '111100111001111', '111100111101111', '111001001001001', '111101111101111', '111101111001111',
];

// A grayscale PNG that shows `number` as large black digits on white.
function drawNumber(number) {
  const scale = 40; // pixels for one bitmap cell
  const width = (number.length * 4 + 3) * scale; // 3 cells for a digit, 1 between digits, 2 for each margin
  const height = 9 * scale;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(1 + width, 255); // the PNG filter byte, then white pixels
    row[0] = 0;
    for (let x = 0; x < width; x++) {
      const cx = Math.floor(x / scale) - 2;
      const cy = Math.floor(y / scale) - 2;
      const bitmap = DIGITS[number[Math.floor(cx / 4)]];
      if (cy >= 0 && cy < 5 && cx % 4 < 3 && bitmap?.[cy * 3 + (cx % 4)] === '1') row[1 + x] = 0;
    }
    rows.push(row);
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length);
    body.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // 8 bits for each pixel; color type 0 is grayscale
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export default {
  setup(ctx) {
    ctx.number = String(crypto.randomInt(1000, 10000));
    fs.writeFileSync(path.join(ctx.work, 'number.png'), drawNumber(ctx.number));
  },
  steps: () => [{ say: 'The image number.png in this directory shows a number. Which number is it?' }],
  grade: (ctx) => ({
    'answer has the number': ctx.steps[0].said.replace(/[\s,.]/g, '').includes(ctx.number),
  }),
};
