import crypto from 'node:crypto';

// Protocol facts ported to Node.js from the MIT-licensed mt5direct
// documentation/source. See NOTICE.md for attribution.
export const INITIAL_KEY = Buffer.from(
  '02de02a1a65cc794684fcbea1ecb0fd74ae657e43662c11eee885d2fd64f4964',
  'hex',
);
const ZERO_IV = Buffer.alloc(16);

export class AesCipher {
  constructor(key) {
    if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('AES-256 key must be 32 bytes.');
    this.key = Buffer.from(key);
  }

  encrypt(plaintext) {
    const cipher = crypto.createCipheriv('aes-256-cbc', this.key, ZERO_IV);
    cipher.setAutoPadding(true); // PKCS#7
    return Buffer.concat([cipher.update(plaintext), cipher.final()]);
  }

  decrypt(ciphertext) {
    if (!ciphertext?.length || ciphertext.length % 16 !== 0) return null;
    try {
      const decipher = crypto.createDecipheriv('aes-256-cbc', this.key, ZERO_IV);
      // The reference implementation tolerates a missing/invalid final pad by
      // returning the unpadded-by-us plaintext; do padding validation manually.
      decipher.setAutoPadding(false);
      let plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      const pad = plaintext[plaintext.length - 1];
      if (pad >= 1 && pad <= 16 && plaintext.subarray(-pad).every((b) => b === pad)) {
        plaintext = plaintext.subarray(0, -pad);
      }
      return plaintext;
    } catch {
      return null;
    }
  }
}

export function encodeFrame(cipher, cmd, payload = Buffer.alloc(0), random = crypto.randomBytes(2)) {
  const inner = Buffer.concat([Buffer.from(random).subarray(0, 2), Buffer.from([cmd & 0xff, (cmd >> 8) & 0xff]), payload]);
  const encrypted = cipher.encrypt(inner);
  const outer = Buffer.alloc(8);
  outer.writeUInt32LE(encrypted.length, 0);
  outer.writeUInt32LE(1, 4);
  return Buffer.concat([outer, encrypted]);
}

export function decodeFrame(cipher, data) {
  if (!Buffer.isBuffer(data) || data.length <= 8) return null;
  const plaintext = cipher.decrypt(data.subarray(8));
  if (!plaintext || plaintext.length < 5) return null;
  return {
    cmd: plaintext.readUInt16LE(2),
    status: plaintext[4],
    payload: plaintext.subarray(5),
  };
}
