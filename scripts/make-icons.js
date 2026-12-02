// Draws the PNG app icons (house on navy) at build time, so the repository holds text files only.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function icon(size) {
  const s = size / 64, bg = [0x14, 0x21, 0x3d], fg = [0x5e, 0xea, 0xd4];
  const segs = [[14, 30, 32, 16], [32, 16, 50, 30], [50, 30, 50, 50], [50, 50, 38, 50], [38, 50, 38, 38], [38, 38, 26, 38], [26, 38, 26, 50], [26, 50, 14, 50], [14, 50, 14, 30]];
  const dist = (px, py, [ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };
  const rows = [];
  for (let y = 0; y < size; y++) {
    const row = Buffer.alloc(1 + size * 4);
    for (let x = 0; x < size; x++) {
      const gx = (x + 0.5) / s, gy = (y + 0.5) / s, r = 14;
      const cx = Math.min(Math.max(gx, r), 64 - r), cy = Math.min(Math.max(gy, r), 64 - r);
      if (Math.hypot(gx - cx, gy - cy) > r) continue;
      const c = Math.min(...segs.map((sg) => dist(gx, gy, sg))) <= 1.75 ? fg : bg;
      row.set([...c, 255], 1 + x * 4);
    }
    rows.push(row);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}
const out = path.join(__dirname, '..', 'client', 'public');
for (const n of [192, 512]) fs.writeFileSync(path.join(out, `icon-${n}.png`), icon(n));
console.log('icons written');
