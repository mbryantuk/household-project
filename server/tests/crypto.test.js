const { encrypt, decrypt, isEncrypted } = require('../services/crypto');

/**
 * Unit tests for the field-level encryption service (audit P1).
 *
 * These pin the encrypt → decrypt round-trip contract. Before this suite
 * existed, nothing ever verified that a value encrypted by `encrypt()` could
 * be read back by `decrypt()` — which is how a `createCipheriv`-instead-of-
 * `createDecipheriv` typo in `decrypt()` went unnoticed: every stored value
 * was correctly encrypted at rest, but the read path silently returned
 * garbage instead of the plaintext.
 */
describe('🔐 CryptoService — field-level encryption', () => {
  test('encrypt → decrypt round-trips back to the original plaintext', () => {
    const plaintext = '987654321';
    const encrypted = encrypt(plaintext);

    // At rest it must be in iv:ciphertext hex form and must not leak plaintext
    expect(isEncrypted(encrypted)).toBe(true);
    expect(encrypted).not.toContain(plaintext);

    // The read path must recover the exact original
    expect(decrypt(encrypted)).toBe(plaintext);
  });

  test('round-trips non-numeric / unicode values', () => {
    for (const value of ['12-34-56', 'Policy #A99', 'héllo wörld ✓', 'a'.repeat(200)]) {
      expect(decrypt(encrypt(value))).toBe(value);
    }
  });

  test('decrypt returns null for falsy input (no throw)', () => {
    expect(decrypt(null)).toBeNull();
    expect(decrypt(undefined)).toBeNull();
    expect(decrypt('')).toBeNull();
  });

  test('encrypt returns null for falsy input', () => {
    expect(encrypt(null)).toBeNull();
    expect(encrypt('')).toBeNull();
  });

  test('isEncrypted is false for plaintext and malformed values', () => {
    expect(isEncrypted('987654321')).toBe(false);
    expect(isEncrypted('not-encrypted')).toBe(false);
    expect(isEncrypted('')).toBe(false);
    expect(isEncrypted(null)).toBe(false);
    // iv:ciphertext shape but wrong iv length
    expect(isEncrypted('abcd:ef0123')).toBe(false);
  });

  test('the same plaintext encrypts to different ciphertext each time (random IV)', () => {
    const a = encrypt('same-input');
    const b = encrypt('same-input');
    expect(a).not.toBe(b);
    // ...but both decrypt to the same plaintext
    expect(decrypt(a)).toBe('same-input');
    expect(decrypt(b)).toBe('same-input');
  });
});
