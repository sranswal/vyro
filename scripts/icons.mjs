import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const source = PNG.sync.read(readFileSync(new URL('../assets/branding/vyro-icon.png', import.meta.url)));
const output = new URL('../apps/web/public/', import.meta.url);
let windows;
for (const size of [64, 180, 256]) {
  const icon = new PNG({ width: size, height: size });
  const square = Math.max(source.width, source.height);
  const bins = Math.max(1, Math.floor(square / size));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const rgba = [0, 0, 0, 0];
    for (let dy = 0; dy < bins; dy++) for (let dx = 0; dx < bins; dx++) {
      const sx = Math.floor(x * square / size + dx - (square - source.width) / 2);
      const sy = Math.floor(y * square / size + dy - (square - source.height) / 2);
      if (sx < 0 || sx >= source.width || sy < 0 || sy >= source.height) continue;
      const offset = (sy * source.width + sx) * 4;
      const a = source.data[offset + 3] / 255;
      for (let channel = 0; channel < 3; channel++) rgba[channel] += source.data[offset + channel] * a;
      rgba[3] += a;
    }
    const index = (y * size + x) * 4;
    for (let channel = 0; channel < 3; channel++) icon.data[index + channel] = rgba[3] ? Math.round(rgba[channel] / rgba[3]) : 0;
    icon.data[index + 3] = Math.round(rgba[3] * 255 / (bins * bins));
  }
  const png = PNG.sync.write(icon);
  writeFileSync(new URL(`icon-${size}.png`, output), png);
  if (size === 256) windows = png;
}
const icoHeader = Buffer.alloc(22);
icoHeader.writeUInt16LE(1, 2);
icoHeader.writeUInt16LE(1, 4);
icoHeader.writeUInt16LE(1, 10);
icoHeader.writeUInt16LE(32, 12);
icoHeader.writeUInt32LE(windows.length, 14);
icoHeader.writeUInt32LE(22, 18);
writeFileSync(new URL('icon.ico', output), Buffer.concat([icoHeader, windows]));
