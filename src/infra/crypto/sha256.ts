// Pure TypeScript FIPS 180-4 SHA-256 + UTF-8 byte codecs.
// Runs identically and synchronously in Hermes (Android/iOS), Node (Vitest), and Web.

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const cachedTextEncoder =
  typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const cachedTextDecoder =
  typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8', { fatal: false }) : null;

export function utf8ToBytes(str: string): Uint8Array {
  if (cachedTextEncoder) {
    return cachedTextEncoder.encode(str);
  }
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

export function bytesToUtf8(bytes: Uint8Array): string {
  if (cachedTextDecoder) {
    return cachedTextDecoder.decode(bytes);
  }
  const CHUNK = 4096;
  const parts: string[] = [];
  let codes: number[] = [];
  let i = 0;
  const flush = () => {
    if (codes.length > 0) {
      parts.push(String.fromCharCode(...codes));
      codes = [];
    }
  };
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      codes.push(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      codes.push(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      codes.push(((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f));
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      const cp =
        (((b0 & 0x07) << 18) |
          ((b1 & 0x3f) << 12) |
          ((b2 & 0x3f) << 6) |
          (b3 & 0x3f)) -
        0x10000;
      codes.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    } else {
      codes.push(0xfffd);
    }
    if (codes.length >= CHUNK) flush();
  }
  flush();
  return parts.join('');
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

const SHA256_IV = new Uint32Array([
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
]);

function compressBlock(
  bytes: Uint8Array,
  offset: number,
  state: Uint32Array,
  w: Uint32Array,
): void {
  for (let i = 0; i < 16; i++) {
    const j = offset + i * 4;
    w[i] =
      ((bytes[j] << 24) |
        (bytes[j + 1] << 16) |
        (bytes[j + 2] << 8) |
        bytes[j + 3]) >>>
      0;
  }
  for (let i = 16; i < 64; i++) {
    const w15 = w[i - 15];
    const w2 = w[i - 2];
    const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
    const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }

  let a = state[0];
  let b = state[1];
  let c = state[2];
  let d = state[3];
  let e = state[4];
  let f = state[5];
  let g = state[6];
  let h = state[7];

  for (let i = 0; i < 64; i++) {
    const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
    const ch = (e & f) ^ (~e & g);
    const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
    const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
    const maj = (a & b) ^ (a & c) ^ (b & c);
    const temp2 = (S0 + maj) >>> 0;

    h = g;
    g = f;
    f = e;
    e = (d + temp1) >>> 0;
    d = c;
    c = b;
    b = a;
    a = (temp1 + temp2) >>> 0;
  }

  state[0] = (state[0] + a) >>> 0;
  state[1] = (state[1] + b) >>> 0;
  state[2] = (state[2] + c) >>> 0;
  state[3] = (state[3] + d) >>> 0;
  state[4] = (state[4] + e) >>> 0;
  state[5] = (state[5] + f) >>> 0;
  state[6] = (state[6] + g) >>> 0;
  state[7] = (state[7] + h) >>> 0;
}

/**
 * Computes the SHA-256 midstate after absorbing exactly one 64-byte block
 * (e.g., HMAC iPad or oPad), enabling zero-rehash inner/outer HMAC iterations.
 */
export function sha256BlockMidstate(block64: Uint8Array): Uint32Array {
  const state = new Uint32Array(SHA256_IV);
  const w = new Uint32Array(64);
  compressBlock(block64, 0, state, w);
  return state;
}

/**
 * Finalizes SHA-256 starting from a precomputed 64-byte-aligned midstate
 * (prefixLenBytes must be a multiple of 64). Writes the 32-byte digest into `out`.
 */
export function sha256FromMidstate(
  midstate: Uint32Array,
  prefixLenBytes: number,
  data: Uint8Array,
  out: Uint8Array,
  scratchState: Uint32Array,
  scratchW: Uint32Array,
  scratchBlock: Uint8Array,
): Uint8Array {
  scratchState[0] = midstate[0];
  scratchState[1] = midstate[1];
  scratchState[2] = midstate[2];
  scratchState[3] = midstate[3];
  scratchState[4] = midstate[4];
  scratchState[5] = midstate[5];
  scratchState[6] = midstate[6];
  scratchState[7] = midstate[7];

  const dataLen = data.length;
  let offset = 0;
  while (offset + 64 <= dataLen) {
    compressBlock(data, offset, scratchState, scratchW);
    offset += 64;
  }

  const rem = dataLen - offset;
  scratchBlock.fill(0);
  if (rem > 0) {
    scratchBlock.set(data.subarray(offset), 0);
  }
  scratchBlock[rem] = 0x80;

  if (rem >= 56) {
    compressBlock(scratchBlock, 0, scratchState, scratchW);
    scratchBlock.fill(0);
  }

  const totalBits = (prefixLenBytes + dataLen) * 8;
  const highBits = Math.floor(totalBits / 0x100000000);
  const lowBits = totalBits >>> 0;
  scratchBlock[56] = (highBits >>> 24) & 0xff;
  scratchBlock[57] = (highBits >>> 16) & 0xff;
  scratchBlock[58] = (highBits >>> 8) & 0xff;
  scratchBlock[59] = highBits & 0xff;
  scratchBlock[60] = (lowBits >>> 24) & 0xff;
  scratchBlock[61] = (lowBits >>> 16) & 0xff;
  scratchBlock[62] = (lowBits >>> 8) & 0xff;
  scratchBlock[63] = lowBits & 0xff;

  compressBlock(scratchBlock, 0, scratchState, scratchW);

  for (let i = 0; i < 8; i++) {
    const v = scratchState[i];
    const j = i * 4;
    out[j] = (v >>> 24) & 0xff;
    out[j + 1] = (v >>> 16) & 0xff;
    out[j + 2] = (v >>> 8) & 0xff;
    out[j + 3] = v & 0xff;
  }
  return out;
}

export function sha256Bytes(input: Uint8Array | string): Uint8Array {
  const bytes = typeof input === 'string' ? utf8ToBytes(input) : input;
  const out = new Uint8Array(32);
  const state = new Uint32Array(8);
  const w = new Uint32Array(64);
  const block = new Uint8Array(64);
  return sha256FromMidstate(SHA256_IV, 0, bytes, out, state, w, block);
}

export function sha256Hex(input: string): string {
  const digest = sha256Bytes(input);
  let hex = '';
  for (let i = 0; i < digest.length; i++) {
    hex += digest[i].toString(16).padStart(2, '0');
  }
  return hex;
}
