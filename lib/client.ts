"use client";
import { decryptSnap, encryptSnap, type OpenedSnap, type SnapHeader } from "./crypto";

/** Encrypts on-device, uploads ciphertext only, and returns the share link. */
export async function sendSnap(photo: Blob, header: Omit<SnapHeader, "mime">, ttlSeconds: number) {
  const image = new Uint8Array(await photo.arrayBuffer());
  const { ciphertext, key } = await encryptSnap({ ...header, mime: photo.type || "image/jpeg" }, image);

  const res = await fetch(`/api/snaps?ttl=${ttlSeconds}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: ciphertext as BodyInit,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Upload failed (${res.status})`);

  // The key goes after "#": browsers never send the fragment to any server.
  return `${window.location.origin}/s/${data.id}#k=${key}`;
}

export async function isAvailable(id: string): Promise<boolean> {
  const res = await fetch(`/api/snaps/${id}`, { cache: "no-store" });
  if (!res.ok) return false;
  return (await res.json()).available === true;
}

/** Downloads (and thereby destroys) the snap, then decrypts it locally. */
export async function openSnap(id: string, key: string): Promise<OpenedSnap> {
  const res = await fetch(`/api/snaps/${id}/open`, { method: "POST", cache: "no-store" });
  if (res.status === 410 || res.status === 404) throw new GoneError();
  if (!res.ok) throw new Error(`Couldn't open snap (${res.status})`);
  const ciphertext = new Uint8Array(await res.arrayBuffer());
  try {
    return await decryptSnap(ciphertext, key);
  } finally {
    ciphertext.fill(0);
  }
}

export class GoneError extends Error {
  constructor() {
    super("This snap was already opened or has expired.");
  }
}
