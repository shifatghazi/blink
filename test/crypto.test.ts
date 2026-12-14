import { describe, expect, it } from "vitest";
import {
  decryptSnap,
  encryptSnap,
  fromBase64Url,
  packEnvelope,
  toBase64Url,
  unpackEnvelope,
} from "@/lib/crypto";

const image = new Uint8Array(50_000).map((_, i) => (i * 31) % 256);
const header = { mime: "image/jpeg", seconds: 5, caption: "hello 👋" };

describe("base64url", () => {
  it("round-trips arbitrary bytes without URL-unsafe characters", () => {
    const bytes = crypto.getRandomValues(new Uint8Array(257));
    const s = toBase64Url(bytes);
    expect(s).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(fromBase64Url(s)).toEqual(bytes);
  });
});

describe("envelope", () => {
  it("packs and unpacks header and image", () => {
    const out = unpackEnvelope(packEnvelope(header, image));
    expect(out.header).toEqual(header);
    expect(out.image).toEqual(image);
  });

  it("rejects non-image content types", () => {
    expect(() => unpackEnvelope(packEnvelope({ ...header, mime: "text/html" }, image))).toThrow();
  });
});

describe("encryptSnap / decryptSnap", () => {
  it("round-trips with the right key", async () => {
    const { ciphertext, key } = await encryptSnap(header, image);
    const opened = await decryptSnap(ciphertext, key);
    expect(opened.header).toEqual(header);
    expect(opened.image).toEqual(image);
  });

  it("produces a 256-bit key and a fresh IV every time", async () => {
    const a = await encryptSnap(header, image);
    const b = await encryptSnap(header, image);
    expect(fromBase64Url(a.key)).toHaveLength(32);
    expect(a.key).not.toEqual(b.key);
    expect(a.ciphertext.subarray(0, 12)).not.toEqual(b.ciphertext.subarray(0, 12));
  });

  it("ciphertext does not contain the plaintext caption", async () => {
    const { ciphertext } = await encryptSnap(header, image);
    const asText = new TextDecoder("utf-8", { fatal: false }).decode(ciphertext);
    expect(asText.includes("hello")).toBe(false);
  });

  it("fails with the wrong key", async () => {
    const { ciphertext } = await encryptSnap(header, image);
    const other = (await encryptSnap(header, image)).key;
    await expect(decryptSnap(ciphertext, other)).rejects.toThrow(/could not be decrypted/);
  });

  it("detects tampering (GCM authentication)", async () => {
    const { ciphertext, key } = await encryptSnap(header, image);
    ciphertext[100] ^= 1;
    await expect(decryptSnap(ciphertext, key)).rejects.toThrow(/could not be decrypted/);
  });
});
