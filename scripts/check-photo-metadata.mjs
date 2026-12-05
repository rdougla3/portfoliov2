import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

// Allow only rendering information; reject location, dates, camera details and thumbnails.
function checkExif(bytes) {
  const data = bytes.subarray(6);
  const little = data.subarray(0, 2).toString() === 'II';
  if (!little && data.subarray(0, 2).toString() !== 'MM') throw Error('invalid EXIF');
  const u16 = offset => little ? data.readUInt16LE(offset) : data.readUInt16BE(offset);
  const u32 = offset => little ? data.readUInt32LE(offset) : data.readUInt32BE(offset);
  if (u16(2) !== 42) throw Error('invalid EXIF');
  const offset = u32(4), count = u16(offset);
  for (let index = 0; index < count; index++) {
    const entry = offset + 2 + index * 12;
    if (![274, 531].includes(u16(entry)) || u16(entry + 2) !== 3 || u32(entry + 4) !== 1) {
      throw Error('EXIF contains information beyond orientation/color rendering');
    }
  }
  if (u32(offset + 2 + count * 12) !== 0) throw Error('EXIF contains a thumbnail or additional directory');
}

function checkJpeg(data) {
  if (data.readUInt16BE(0) !== 0xffd8) throw Error('invalid JPEG');
  let offset = 2;
  while (offset < data.length) {
    if (data[offset++] !== 0xff) throw Error('invalid JPEG marker');
    while (data[offset] === 0xff) offset++;
    const marker = data[offset++];
    if (marker === 0xda || marker === 0xd9) return;
    const length = data.readUInt16BE(offset);
    if (length < 2 || offset + length > data.length) throw Error('invalid JPEG segment');
    const payload = data.subarray(offset + 2, offset + length);
    if (marker === 0xe1 && payload.subarray(0, 6).toString() === 'Exif\0\0') checkExif(payload);
    else if (marker === 0xe2 && payload.subarray(0, 12).toString() === 'ICC_PROFILE\0') { /* color profile */ }
    else if ((marker >= 0xe1 && marker <= 0xed) || marker === 0xef || marker === 0xfe) {
      throw Error('embedded descriptive metadata');
    }
    offset += length;
  }
  throw Error('incomplete JPEG');
}

function checkWebp(data) {
  if (data.subarray(0, 4).toString() !== 'RIFF' || data.subarray(8, 12).toString() !== 'WEBP') throw Error('invalid WebP');
  for (let offset = 12; offset + 8 <= data.length;) {
    const type = data.subarray(offset, offset + 4).toString();
    if (['EXIF', 'XMP '].includes(type)) throw Error('embedded EXIF/XMP metadata');
    const size = data.readUInt32LE(offset + 4);
    if (offset + 8 + size > data.length) throw Error('invalid WebP chunk');
    offset += 8 + size + (size % 2);
  }
}

let checked = 0;
async function walk(directory) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else if (/\.(jpe?g|webp)$/i.test(entry.name)) {
      try {
        const bytes = await readFile(path);
        /\.webp$/i.test(entry.name) ? checkWebp(bytes) : checkJpeg(bytes);
        checked++;
      } catch (error) {
        throw Error(`${path}: ${error.message}. Sanitize photo metadata before committing.`);
      }
    }
  }
}
await walk(process.argv[2] ?? fileURLToPath(new URL('../public/', import.meta.url)));
console.log(`Photo metadata check passed: ${checked} JPEG/WebP images.`);
