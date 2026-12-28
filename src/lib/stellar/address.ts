const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const ACCOUNT = 6 << 3;

/**
 * Whether a text is a real account address, checksum included.
 * The same answer as StrKey.isValidEd25519PublicKey, without loading the whole Stellar SDK.
 */
export function isAccountAddress(value: unknown): value is string {
  if (typeof value !== 'string' || !/^G[A-Z2-7]{55}$/.test(value)) return false;
  // 56 characters of 5 bits are exactly 35 bytes: version, 32 bytes of key, checksum (low byte first).
  const bytes: number[] = [];
  let bits = 0, held = 0;
  for (const character of value) {
    held = (held << 5) | ALPHABET.indexOf(character);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((held >> bits) & 255); held &= (1 << bits) - 1; }
  }
  let crc = 0;
  for (const byte of bytes.slice(0, 33)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return bytes[0] === ACCOUNT && bytes[33] === (crc & 255) && bytes[34] === crc >> 8;
}
