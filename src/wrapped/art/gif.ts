/**
 * A small animated-GIF writer for frames that are already palette indices.
 *
 * The cards are pixel art, so they are drawn small and enlarged by a whole
 * factor here. Every frame after the first stores only the rectangle that
 * changed, with unchanged pixels transparent, which keeps a two-second loop to
 * a few hundred kilobytes.
 */
export interface GifOptions {
  width: number;
  height: number;
  /** Whole-number enlargement of every pixel. */
  scale: number;
  /** `#rrggbb` per index. Index 0 is reserved for transparency. */
  palette: readonly string[];
  /** Hundredths of a second per frame. */
  delay: number;
}

const MAX_CODES = 4096;

class Bytes {
  private buffer = Buffer.allocUnsafe(1 << 16);
  private length = 0;

  byte(value: number): void {
    if (this.length === this.buffer.length) {
      const grown = Buffer.allocUnsafe(this.buffer.length * 2);
      this.buffer.copy(grown);
      this.buffer = grown;
    }
    this.buffer[this.length++] = value;
  }

  short(value: number): void {
    this.byte(value & 0xff);
    this.byte((value >> 8) & 0xff);
  }

  text(value: string): void {
    for (const byte of Buffer.from(value, "latin1")) this.byte(byte);
  }

  done(): Buffer {
    return Buffer.from(this.buffer.subarray(0, this.length));
  }
}

/** GIF's variable-width LZW, packed into 255-byte sub-blocks. */
function lzw(out: Bytes, pixels: Uint8Array, minBits: number): void {
  const clear = 1 << minBits;
  const end = clear + 1;
  // Maps (prefix code, next pixel) to a code; reset with every clear.
  const table = new Int16Array(MAX_CODES << 8).fill(-1);
  const used: number[] = [];

  const block = new Uint8Array(255);
  let blockLength = 0;
  let bits = 0;
  let bitCount = 0;
  const flush = () => {
    if (blockLength === 0) return;
    out.byte(blockLength);
    for (let i = 0; i < blockLength; i++) out.byte(block[i]!);
    blockLength = 0;
  };
  const push = () => {
    block[blockLength++] = bits & 0xff;
    bits >>>= 8;
    bitCount -= 8;
    if (blockLength === 255) flush();
  };

  let size = minBits + 1;
  let next = end + 1;
  const emit = (code: number) => {
    bits |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) push();
  };

  out.byte(minBits);
  emit(clear);
  let prefix = pixels[0]!;
  for (let i = 1; i < pixels.length; i++) {
    const pixel = pixels[i]!;
    const key = (prefix << 8) | pixel;
    const known = table[key]!;
    if (known >= 0) {
      prefix = known;
      continue;
    }
    emit(prefix);
    if (next < MAX_CODES) {
      table[key] = next;
      used.push(key);
      if (next === 1 << size) size += 1;
      next += 1;
    } else {
      emit(clear);
      for (const slot of used) table[slot] = -1;
      used.length = 0;
      size = minBits + 1;
      next = end + 1;
    }
    prefix = pixel;
  }
  emit(prefix);
  emit(end);
  while (bitCount > 0) push();
  flush();
  out.byte(0);
}

/** Enlarge a cell of `frame`, blanking pixels equal to `previous`. */
function region(
  frame: Uint8Array,
  previous: Uint8Array | null,
  stride: number,
  box: { x: number; y: number; w: number; h: number },
  scale: number,
): Uint8Array {
  const width = box.w * scale;
  const pixels = new Uint8Array(width * box.h * scale);
  for (let y = 0; y < box.h; y++) {
    const row = y * scale * width;
    for (let x = 0; x < box.w; x++) {
      const at = (box.y + y) * stride + box.x + x;
      const value = previous && previous[at] === frame[at] ? 0 : frame[at]!;
      pixels.fill(value, row + x * scale, row + (x + 1) * scale);
    }
    for (let copy = 1; copy < scale; copy++)
      pixels.copyWithin(row + copy * width, row, row + width);
  }
  return pixels;
}

/** The smallest rectangle covering every changed pixel, or one pixel if none did. */
function changed(
  frame: Uint8Array,
  previous: Uint8Array,
  width: number,
  height: number,
) {
  let left = width;
  let right = -1;
  let top = height;
  let bottom = -1;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (frame[y * width + x] === previous[y * width + x]) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      bottom = y;
    }
  if (right < 0) return { x: 0, y: 0, w: 1, h: 1 };
  return { x: left, y: top, w: right - left + 1, h: bottom - top + 1 };
}

/**
 * Encode an endlessly looping GIF. Async only to hand the event loop back
 * between frames: the process that draws cards also answers interactions, and
 * those have three seconds.
 */
export async function encodeGif(
  frames: Iterable<Uint8Array>,
  { width, height, scale, palette, delay }: GifOptions,
): Promise<Buffer> {
  const out = new Bytes();
  let previous: Uint8Array | null = null;
  // Fixed at 256 entries: the palette fills up while the frames are drawn, and
  // the table is patched in once the last one is done.
  out.text("GIF89a");
  out.short(width * scale);
  out.short(height * scale);
  out.byte(0xf7);
  out.byte(0);
  out.byte(0);
  const tableAt = 13;
  for (let i = 0; i < 256 * 3; i++) out.byte(0);
  out.byte(0x21);
  out.byte(0xff);
  out.byte(11);
  out.text("NETSCAPE2.0");
  out.byte(3);
  out.byte(1);
  out.short(0);
  out.byte(0);

  for (const frame of frames) {
    const box = previous
      ? changed(frame, previous, width, height)
      : { x: 0, y: 0, w: width, h: height };
    out.byte(0x21);
    out.byte(0xf9);
    out.byte(4);
    // Keep the frame on screen; index 0 is transparent.
    out.byte((1 << 2) | 1);
    out.short(delay);
    out.byte(0);
    out.byte(0);
    out.byte(0x2c);
    out.short(box.x * scale);
    out.short(box.y * scale);
    out.short(box.w * scale);
    out.short(box.h * scale);
    out.byte(0);
    lzw(out, region(frame, previous, width, box, scale), 8);
    previous = frame.slice();
    await new Promise((resolve) => setImmediate(resolve));
  }
  out.byte(0x3b);

  const gif = out.done();
  palette.forEach((hex, i) => {
    gif.writeUIntBE(parseInt(hex.slice(1), 16), tableAt + i * 3, 3);
  });
  return gif;
}
