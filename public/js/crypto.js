const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();
const KDF_ITERATIONS = 310000;
const CURVE = { name: 'ECDH', namedCurve: 'P-256' };

export const bytesToB64 = (buffer) => {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
};

export const b64ToBytes = (value) => {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const randomBytes = (length) => globalThis.crypto.getRandomValues(new Uint8Array(length));

export async function generateIdentity() {
  const pair = await subtle.generateKey(CURVE, true, ['deriveBits']);
  const publicJwk = await subtle.exportKey('jwk', pair.publicKey);
  const privateJwk = await subtle.exportKey('jwk', pair.privateKey);
  return {
    publicKey: pair.publicKey,
    privateKey: pair.privateKey,
    publicJwk: { kty: publicJwk.kty, crv: publicJwk.crv, x: publicJwk.x, y: publicJwk.y },
    privateJwk,
  };
}

export function publicKeyString(publicJwk) {
  return JSON.stringify(publicJwk);
}

export async function importPublicKey(value) {
  const jwk = typeof value === 'string' ? JSON.parse(value) : value;
  return subtle.importKey('jwk', jwk, CURVE, false, []);
}

export async function importPrivateKey(jwk) {
  const data = typeof jwk === 'string' ? JSON.parse(jwk) : jwk;
  return subtle.importKey('jwk', data, CURVE, false, ['deriveBits']);
}

async function deriveKek(bits, salt, info) {
  const base = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(salt), info: enc.encode(info) },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function deriveWrapKey(password, saltB64, iterations = KDF_ITERATIONS) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', salt: b64ToBytes(saltB64), iterations, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

// The wrapped payload is [12-byte IV][ciphertext]; keep it self-describing.
export async function sealPrivateKey(privateJwk, password) {
  const salt = bytesToB64(randomBytes(16));
  const iterations = KDF_ITERATIONS;
  const key = await deriveWrapKey(password, salt, iterations);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode('chattables-key-v1') },
    key,
    enc.encode(JSON.stringify(privateJwk)),
  );
  const joined = new Uint8Array(iv.length + ct.byteLength);
  joined.set(iv, 0);
  joined.set(new Uint8Array(ct), iv.length);
  return { wrappedPrivate: bytesToB64(joined), salt, iterations };
}

export async function openSealedPrivateKey(wrappedPrivate, salt, iterations, password) {
  try {
    const raw = b64ToBytes(wrappedPrivate);
    const iv = raw.subarray(0, 12);
    const ct = raw.subarray(12);
    const key = await deriveWrapKey(password, salt, iterations);
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode('chattables-key-v1') },
      key,
      ct,
    );
    return JSON.parse(dec.decode(plain));
  } catch {
    return null;
  }
}

export function generateConversationKey() {
  return randomBytes(32);
}

export async function createEnvelope(rawKey, recipientPublicJwk, conversationId, epoch) {
  const ephemeral = await subtle.generateKey(CURVE, true, ['deriveBits']);
  const recipient = await importPublicKey(recipientPublicJwk);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: recipient }, ephemeral.privateKey, 256);
  const kek = await deriveKek(bits, `${conversationId}:${epoch}`, 'chattables-envelope-v1');
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`envelope:${conversationId}:${epoch}`) },
    kek,
    rawKey,
  );
  const epk = await subtle.exportKey('jwk', ephemeral.publicKey);
  return {
    epk: JSON.stringify({ kty: epk.kty, crv: epk.crv, x: epk.x, y: epk.y }),
    iv: bytesToB64(iv),
    ct: bytesToB64(ct),
  };
}

export async function openEnvelope(envelope, privateKey, conversationId, epoch) {
  if (!envelope?.epk || !envelope?.iv || !envelope?.ct) return null;
  try {
    const ephemeralPublic = await importPublicKey(envelope.epk);
    const bits = await subtle.deriveBits({ name: 'ECDH', public: ephemeralPublic }, privateKey, 256);
    const kek = await deriveKek(bits, `${conversationId}:${epoch}`, 'chattables-envelope-v1');
    const raw = await subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(envelope.iv), additionalData: enc.encode(`envelope:${conversationId}:${epoch}`) },
      kek,
      b64ToBytes(envelope.ct),
    );
    return new Uint8Array(raw);
  } catch {
    return null;
  }
}

export async function encryptText(rawKey, text, conversationId, epoch) {
  const key = await subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt']);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(`msg:${conversationId}:${epoch}`) },
    key,
    enc.encode(text),
  );
  return { ciphertext: bytesToB64(ct), iv: bytesToB64(iv) };
}

export async function decryptText(rawKey, ciphertext, iv, conversationId, epoch) {
  try {
    const key = await subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['decrypt']);
    const plain = await subtle.decrypt(
      { name: 'AES-GCM', iv: b64ToBytes(iv), additionalData: enc.encode(`msg:${conversationId}:${epoch}`) },
      key,
      b64ToBytes(ciphertext),
    );
    return dec.decode(plain);
  } catch {
    return null;
  }
}

export async function fingerprint(publicKeyString) {
  const digest = await subtle.digest('SHA-256', enc.encode(publicKeyString));
  return [...new Uint8Array(digest)].slice(0, 6).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function safetyNumber(publicKeys = []) {
  const joined = [...new Set(publicKeys)].sort().join('|');
  const digest = await subtle.digest('SHA-256', enc.encode(joined));
  const bytes = new Uint8Array(digest);
  const groups = [];
  for (let i = 0; i < 12; i += 2) {
    const value = ((bytes[i] << 8) | bytes[i + 1]) % 100000;
    groups.push(String(value).padStart(5, '0'));
  }
  return groups.join(' ');
}
