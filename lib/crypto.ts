/**
 * End-to-end encryption for snaps.
 *
 * The sender encrypts in the browser with a fresh AES-256-GCM key. The key is
 * placed in the share link's URL fragment (`#k=...`). Browsers never send the
 * fragment to the server, so the server only ever stores ciphertext.
 *
 * Wire format (what the server stores):
 *   [ 12-byte IV ][ AES-GCM ciphertext + 16-byte auth tag ]
 *
 * Plaintext envelope (only ever exists on the two devices):
 *   [ 1-byte version ][ 2-byte header length, big-endian ][ header JSON ][ image bytes ]
 *
 * Works in browsers and in Node 20+ (both expose `globalThis.crypto.subtle`).
 */

export const ENVELOPE_VERSION = 1;
const IV_BYTES = 12;
const KEY_BYTES = 32;

export interface SnapHeader {
  /** MIME type of the image, e.g. "image/jpeg". */
  mime: string;
  /** How long the recipient may view the snap, in seconds. */
  seconds: number;
  /** Optional caption, encrypted along with the image. */
  caption?: string;
}

export interface OpenedSnap {
  header: SnapHeader;
  image: Uint8Array;
}

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("Web Crypto is unavailable (a secure context, HTTPS or localhost, is required).");
  return s;
}

// ---------- base64url helpers (no padding; safe in URLs) ----------

export function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error("Invalid base64url string");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------- envelope ----------

export function packEnvelope(header: SnapHeader, image: Uint8Array): Uint8Array<ArrayBuffer> {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  if (headerBytes.length > 0xffff) throw new Error("Header too large");
  const out = new Uint8Array(3 + headerBytes.length + image.length);
  out[0] = ENVELOPE_VERSION;
  out[1] = headerBytes.length >> 8;
  out[2] = headerBytes.length & 0xff;
  out.set(headerBytes, 3);
  out.set(image, 3 + headerBytes.length);
  return out;
}

export function unpackEnvelope(bytes: Uint8Array): OpenedSnap {
  if (bytes.length < 3) throw new Error("Envelope too short");
  if (bytes[0] !== ENVELOPE_VERSION) throw new Error(`Unsupported envelope version ${bytes[0]}`);
  const len = (bytes[1] << 8) | bytes[2];
  if (3 + len > bytes.length) throw new Error("Corrupt envelope header");
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(3, 3 + len))) as SnapHeader;
  if (typeof header.mime !== "string" || !/^image\/(jpeg|png|webp)$/.test(header.mime)) {
    throw new Error("Unexpected content type");
  }
  if (typeof header.seconds !== "number" || header.seconds < 1 || header.seconds > 30) {
    throw new Error("Invalid view duration");
  }
  return { header, image: bytes.slice(3 + len) };
}

// ---------- encrypt / decrypt ----------

export async function encryptSnap(
  header: SnapHeader,
  image: Uint8Array,
): Promise<{ ciphertext: Uint8Array; key: string }> {
  const rawKey = globalThis.crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await subtle().importKey("raw", rawKey, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(
    await subtle().encrypt({ name: "AES-GCM", iv }, key, packEnvelope(header, image)),
  );
  const ciphertext = new Uint8Array(IV_BYTES + sealed.length);
  ciphertext.set(iv, 0);
  ciphertext.set(sealed, IV_BYTES);
  return { ciphertext, key: toBase64Url(rawKey) };
}

export async function decryptSnap(ciphertext: Uint8Array, keyB64: string): Promise<OpenedSnap> {
  const rawKey = fromBase64Url(keyB64);
  if (rawKey.length !== KEY_BYTES) throw new Error("Invalid key");
  if (ciphertext.length < IV_BYTES + 16) throw new Error("Ciphertext too short");
  const key = await subtle().importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const ct = new Uint8Array(ciphertext); // own copy backed by a plain ArrayBuffer
  let plain: ArrayBuffer;
  try {
    plain = await subtle().decrypt(
      { name: "AES-GCM", iv: ct.subarray(0, IV_BYTES) },
      key,
      ct.subarray(IV_BYTES),
    );
  } catch {
    // GCM authentication failed: wrong key or tampered data.
    throw new Error("This snap could not be decrypted. The link may be incomplete.");
  }
  return unpackEnvelope(new Uint8Array(plain));
}
