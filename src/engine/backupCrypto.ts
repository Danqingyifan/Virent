import {
  bytesToUtf8,
  sha256Bytes,
  utf8ToBytes,
} from '@/infra/crypto/sha256';

export interface EncryptedBackupEnvelope {
  format: 'CS_RENT_LEDGER_BACKUP';
  version: 1;
  cipher: 'SHA256-CTR-HMAC-SHA256';
  kdf: 'PBKDF2-HMAC-SHA256';
  iterations: number;
  saltB64: string;
  nonceB64: string;
  ciphertextB64: string;
  macB64: string;
  createdAt: number;
}

export type BackupEncryptStage = 'DERIVING_KEY' | 'ENCRYPTING';

export interface BackupEncryptProgress {
  stage: BackupEncryptStage;
  /** Progress fraction within the current stage (0..1). */
  progress: number;
}

export type BackupDecryptStage = 'DERIVING_KEY' | 'VERIFYING' | 'DECRYPTING';

export interface BackupDecryptProgress {
  stage: BackupDecryptStage;
  /** Progress fraction within the current stage (0..1). */
  progress: number;
}

const DEFAULT_PBKDF2_ITERATIONS = 20000;
const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP = new Int8Array(128);
B64_LOOKUP.fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS.charCodeAt(i)] = i;
}

function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkParts: string[] = [];
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    chunkParts.push(
      B64_CHARS[(triple >> 18) & 0x3f],
      B64_CHARS[(triple >> 12) & 0x3f],
      i + 1 < bytes.length ? B64_CHARS[(triple >> 6) & 0x3f] : '=',
      i + 2 < bytes.length ? B64_CHARS[triple & 0x3f] : '=',
    );
    if (chunkParts.length >= 4096) {
      chunks.push(chunkParts.join(''));
      chunkParts.length = 0;
    }
  }
  if (chunkParts.length > 0) {
    chunks.push(chunkParts.join(''));
  }
  return chunks.join('');
}

function base64ToBytes(b64: string): Uint8Array {
  const maxBytes = Math.ceil(b64.length / 4) * 3;
  const out = new Uint8Array(maxBytes);
  let outLen = 0;
  let buf = 0;
  let bits = 0;

  for (let i = 0; i < b64.length; i++) {
    const code = b64.charCodeAt(i);
    if (code === 61 /* '=' */) break;
    if (code >= 128) continue;
    const val = B64_LOOKUP[code];
    if (val < 0) continue;

    buf = (buf << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[outLen++] = (buf >> bits) & 0xff;
    }
  }

  return out.subarray(0, outLen);
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, a) => acc + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

function getRandomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(buf);
    return buf;
  }
  for (let i = 0; i < length; i++) {
    buf[i] = Math.floor(Math.random() * 256);
  }
  return buf;
}

interface HmacKeyPads {
  iPad: Uint8Array;
  oPad: Uint8Array;
}

function createHmacKeyPads(key: Uint8Array): HmacKeyPads {
  const blockSize = 64;
  const k = key.length > blockSize ? sha256Bytes(key) : key;
  const kPad = new Uint8Array(blockSize);
  kPad.set(k);

  const iPad = new Uint8Array(blockSize);
  const oPad = new Uint8Array(blockSize);
  for (let i = 0; i < blockSize; i++) {
    iPad[i] = kPad[i] ^ 0x36;
    oPad[i] = kPad[i] ^ 0x5c;
  }
  return { iPad, oPad };
}

function hmacSha256WithPads(
  pads: HmacKeyPads,
  data: Uint8Array,
  innerBuf?: Uint8Array,
  outerBuf?: Uint8Array,
): Uint8Array {
  const targetInner =
    innerBuf && innerBuf.length === 64 + data.length
      ? innerBuf
      : new Uint8Array(64 + data.length);
  targetInner.set(pads.iPad, 0);
  targetInner.set(data, 64);
  const inner = sha256Bytes(targetInner);

  const targetOuter =
    outerBuf && outerBuf.length === 96 ? outerBuf : new Uint8Array(96);
  targetOuter.set(pads.oPad, 0);
  targetOuter.set(inner, 64);
  return sha256Bytes(targetOuter);
}

export function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
  return hmacSha256WithPads(createHmacKeyPads(key), data);
}

export function pbkdf2Sha256(
  password: string,
  salt: Uint8Array,
  iterations: number,
  keyLenBytes: number,
): Uint8Array {
  const pads = createHmacKeyPads(utf8ToBytes(password));
  const hashLen = 32;
  const blocks = Math.ceil(keyLenBytes / hashLen);
  const out = new Uint8Array(blocks * hashLen);
  const innerBuf = new Uint8Array(64 + hashLen);
  const outerBuf = new Uint8Array(64 + hashLen);
  const saltAndIdx = new Uint8Array(salt.length + 4);
  saltAndIdx.set(salt, 0);
  const idxView = new DataView(saltAndIdx.buffer, salt.length, 4);

  for (let blockIdx = 1; blockIdx <= blocks; blockIdx++) {
    idxView.setUint32(0, blockIdx, false);

    let u = hmacSha256WithPads(pads, saltAndIdx, undefined, outerBuf);
    const t = new Uint8Array(u);

    for (let iter = 1; iter < iterations; iter++) {
      u = hmacSha256WithPads(pads, u, innerBuf, outerBuf);
      for (let j = 0; j < hashLen; j++) {
        t[j] ^= u[j];
      }
    }
    out.set(t, (blockIdx - 1) * hashLen);
  }

  return out.subarray(0, keyLenBytes);
}

export async function pbkdf2Sha256Async(
  password: string,
  salt: Uint8Array,
  iterations: number,
  keyLenBytes: number,
  onProgress?: (fraction: number) => void,
  chunkSize: number = 500,
): Promise<Uint8Array> {
  const pads = createHmacKeyPads(utf8ToBytes(password));
  const hashLen = 32;
  const blocks = Math.ceil(keyLenBytes / hashLen);
  const out = new Uint8Array(blocks * hashLen);
  const innerBuf = new Uint8Array(64 + hashLen);
  const outerBuf = new Uint8Array(64 + hashLen);
  const saltAndIdx = new Uint8Array(salt.length + 4);
  saltAndIdx.set(salt, 0);
  const idxView = new DataView(saltAndIdx.buffer, salt.length, 4);
  const totalIters = Math.max(1, blocks * iterations);
  let completedIters = 0;

  for (let blockIdx = 1; blockIdx <= blocks; blockIdx++) {
    idxView.setUint32(0, blockIdx, false);

    let u = hmacSha256WithPads(pads, saltAndIdx, undefined, outerBuf);
    const t = new Uint8Array(u);
    completedIters += 1;

    for (let iter = 1; iter < iterations; iter++) {
      u = hmacSha256WithPads(pads, u, innerBuf, outerBuf);
      for (let j = 0; j < hashLen; j++) {
        t[j] ^= u[j];
      }
      completedIters += 1;

      if (iter % chunkSize === 0) {
        onProgress?.(completedIters / totalIters);
        await yieldToEventLoop();
      }
    }
    out.set(t, (blockIdx - 1) * hashLen);
    onProgress?.(completedIters / totalIters);
    await yieldToEventLoop();
  }

  return out.subarray(0, keyLenBytes);
}

function xorSha256Ctr(
  key: Uint8Array,
  nonce: Uint8Array,
  input: Uint8Array,
): Uint8Array {
  const output = new Uint8Array(input.length);
  const blockInput = new Uint8Array(key.length + nonce.length + 4);
  blockInput.set(key, 0);
  blockInput.set(nonce, key.length);
  const counterView = new DataView(blockInput.buffer, key.length + nonce.length, 4);

  let offset = 0;
  let counter = 0;
  while (offset < input.length) {
    counterView.setUint32(0, counter++, false);
    const keystream = sha256Bytes(blockInput);
    const chunk = Math.min(32, input.length - offset);
    for (let i = 0; i < chunk; i++) {
      output[offset + i] = input[offset + i] ^ keystream[i];
    }
    offset += chunk;
  }
  return output;
}

async function xorSha256CtrAsync(
  key: Uint8Array,
  nonce: Uint8Array,
  input: Uint8Array,
  onProgress?: (fraction: number) => void,
  chunkBlocks: number = 2048,
): Promise<Uint8Array> {
  const output = new Uint8Array(input.length);
  const blockInput = new Uint8Array(key.length + nonce.length + 4);
  blockInput.set(key, 0);
  blockInput.set(nonce, key.length);
  const counterView = new DataView(blockInput.buffer, key.length + nonce.length, 4);
  const totalLen = Math.max(1, input.length);

  let offset = 0;
  let counter = 0;
  while (offset < input.length) {
    counterView.setUint32(0, counter++, false);
    const keystream = sha256Bytes(blockInput);
    const chunk = Math.min(32, input.length - offset);
    for (let i = 0; i < chunk; i++) {
      output[offset + i] = input[offset + i] ^ keystream[i];
    }
    offset += chunk;

    if (counter % chunkBlocks === 0 && offset < input.length) {
      onProgress?.(offset / totalLen);
      await yieldToEventLoop();
    }
  }
  onProgress?.(1);
  return output;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

/**
 * Encrypts a UTF-8 backup payload using PBKDF2-HMAC-SHA256 + SHA256-CTR + HMAC-SHA256
 * (Encrypt-then-MAC). Runs identically on Android Hermes, iOS, Web, and Node.
 */
export function encryptBackupPayload(
  plaintextUtf8: string,
  passphrase: string,
  iterations: number = DEFAULT_PBKDF2_ITERATIONS,
): EncryptedBackupEnvelope {
  if (passphrase.trim().length < 4) {
    throw new Error('备份加密密码至少需要 4 位字符');
  }

  const salt = getRandomBytes(16);
  const nonce = getRandomBytes(16);
  const derived = pbkdf2Sha256(passphrase, salt, iterations, 64);
  const encKey = derived.subarray(0, 32);
  const macKey = derived.subarray(32, 64);

  const plainBytes = utf8ToBytes(plaintextUtf8);
  const ciphertext = xorSha256Ctr(encKey, nonce, plainBytes);
  const headerTag = utf8ToBytes(`CS_RENT_LEDGER_BACKUP:v1:${iterations}`);
  const mac = hmacSha256(macKey, concatBytes(headerTag, salt, nonce, ciphertext));

  return {
    format: 'CS_RENT_LEDGER_BACKUP',
    version: 1,
    cipher: 'SHA256-CTR-HMAC-SHA256',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations,
    saltB64: bytesToBase64(salt),
    nonceB64: bytesToBase64(nonce),
    ciphertextB64: bytesToBase64(ciphertext),
    macB64: bytesToBase64(mac),
    createdAt: Math.floor(Date.now() / 1000),
  };
}

export async function encryptBackupPayloadAsync(
  plaintextUtf8: string,
  passphrase: string,
  options?: {
    iterations?: number;
    onProgress?: (info: BackupEncryptProgress) => void;
  },
): Promise<EncryptedBackupEnvelope> {
  if (passphrase.trim().length < 4) {
    throw new Error('备份加密密码至少需要 4 位字符');
  }

  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const onProgress = options?.onProgress;

  const salt = getRandomBytes(16);
  const nonce = getRandomBytes(16);
  const derived = await pbkdf2Sha256Async(
    passphrase,
    salt,
    iterations,
    64,
    (fraction) => onProgress?.({ stage: 'DERIVING_KEY', progress: fraction }),
  );
  const encKey = derived.subarray(0, 32);
  const macKey = derived.subarray(32, 64);

  onProgress?.({ stage: 'ENCRYPTING', progress: 0 });
  await yieldToEventLoop();

  const plainBytes = utf8ToBytes(plaintextUtf8);
  const ciphertext = await xorSha256CtrAsync(
    encKey,
    nonce,
    plainBytes,
    (fraction) =>
      onProgress?.({ stage: 'ENCRYPTING', progress: fraction * 0.85 }),
  );
  const headerTag = utf8ToBytes(`CS_RENT_LEDGER_BACKUP:v1:${iterations}`);
  const mac = hmacSha256(macKey, concatBytes(headerTag, salt, nonce, ciphertext));
  onProgress?.({ stage: 'ENCRYPTING', progress: 1 });

  return {
    format: 'CS_RENT_LEDGER_BACKUP',
    version: 1,
    cipher: 'SHA256-CTR-HMAC-SHA256',
    kdf: 'PBKDF2-HMAC-SHA256',
    iterations,
    saltB64: bytesToBase64(salt),
    nonceB64: bytesToBase64(nonce),
    ciphertextB64: bytesToBase64(ciphertext),
    macB64: bytesToBase64(mac),
    createdAt: Math.floor(Date.now() / 1000),
  };
}

export function decryptBackupPayload(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
): string {
  if (
    !envelope ||
    envelope.format !== 'CS_RENT_LEDGER_BACKUP' ||
    envelope.version !== 1 ||
    !envelope.saltB64 ||
    !envelope.nonceB64 ||
    !envelope.ciphertextB64 ||
    !envelope.macB64
  ) {
    throw new Error('无效的备份文件格式');
  }

  const iterations = Math.max(1000, Math.min(200000, envelope.iterations || DEFAULT_PBKDF2_ITERATIONS));
  const salt = base64ToBytes(envelope.saltB64);
  const nonce = base64ToBytes(envelope.nonceB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const expectedMac = base64ToBytes(envelope.macB64);

  const derived = pbkdf2Sha256(passphrase, salt, iterations, 64);
  const encKey = derived.subarray(0, 32);
  const macKey = derived.subarray(32, 64);

  const headerTag = utf8ToBytes(`CS_RENT_LEDGER_BACKUP:v1:${iterations}`);
  const actualMac = hmacSha256(
    macKey,
    concatBytes(headerTag, salt, nonce, ciphertext),
  );

  if (!constantTimeEqual(actualMac, expectedMac)) {
    throw new Error('密码错误或备份文件已损坏');
  }

  const plainBytes = xorSha256Ctr(encKey, nonce, ciphertext);
  return bytesToUtf8(plainBytes);
}

export async function decryptBackupPayloadAsync(
  envelope: EncryptedBackupEnvelope,
  passphrase: string,
  options?: {
    onProgress?: (info: BackupDecryptProgress) => void;
  },
): Promise<string> {
  if (
    !envelope ||
    envelope.format !== 'CS_RENT_LEDGER_BACKUP' ||
    envelope.version !== 1 ||
    !envelope.saltB64 ||
    !envelope.nonceB64 ||
    !envelope.ciphertextB64 ||
    !envelope.macB64
  ) {
    throw new Error('无效的备份文件格式');
  }

  const onProgress = options?.onProgress;
  const iterations = Math.max(
    1000,
    Math.min(200000, envelope.iterations || DEFAULT_PBKDF2_ITERATIONS),
  );
  const salt = base64ToBytes(envelope.saltB64);
  const nonce = base64ToBytes(envelope.nonceB64);
  const ciphertext = base64ToBytes(envelope.ciphertextB64);
  const expectedMac = base64ToBytes(envelope.macB64);

  const derived = await pbkdf2Sha256Async(
    passphrase,
    salt,
    iterations,
    64,
    (fraction) => onProgress?.({ stage: 'DERIVING_KEY', progress: fraction }),
  );
  const encKey = derived.subarray(0, 32);
  const macKey = derived.subarray(32, 64);

  onProgress?.({ stage: 'VERIFYING', progress: 0.5 });
  await yieldToEventLoop();

  const headerTag = utf8ToBytes(`CS_RENT_LEDGER_BACKUP:v1:${iterations}`);
  const actualMac = hmacSha256(
    macKey,
    concatBytes(headerTag, salt, nonce, ciphertext),
  );

  if (!constantTimeEqual(actualMac, expectedMac)) {
    throw new Error('密码错误或备份文件已损坏');
  }

  onProgress?.({ stage: 'VERIFYING', progress: 1 });
  await yieldToEventLoop();

  const plainBytes = await xorSha256CtrAsync(
    encKey,
    nonce,
    ciphertext,
    (fraction) => onProgress?.({ stage: 'DECRYPTING', progress: fraction }),
  );
  return bytesToUtf8(plainBytes);
}
