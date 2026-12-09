/**
 * Sealing what Settings keeps secret (PLAN.md milestone 24; CLAUDE.md, hard rule 7): the tools'
 * tokens and the chat model's key are stored encrypted, with keys that are never in the
 * database: files beside it in the desktop app's data folder (apps/desktop/src/folder.ts).
 *
 * Two keys: "settings", which every part of sluis holds, and "write", which seals the write
 * tokens and which only the public port's settings and apply routes are handed. So the jobs can
 * read a read token and nothing that changes a tool.
 *
 * AES-256-GCM with a fresh nonce per value. The secret's name is authenticated with it, so a
 * sealed value moved to another name doesn't open.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { SettingsKeyName } from "@planner/core";

export type SettingsKeys = Partial<Record<SettingsKeyName, Buffer>>;

const NONCE_BYTES = 12;
const TAG_BYTES = 16;

export interface Sealed {
  nonce: string;
  sealed: string;
}

export function sealSecret(key: Buffer, name: string, value: string): Sealed {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(name, "utf8"));
  const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return { nonce: nonce.toString("base64"), sealed: sealed.toString("base64") };
}

/** The value, or undefined when this key didn't seal it (or the stored value was changed). */
export function openSecret(key: Buffer, name: string, box: Sealed): string | undefined {
  try {
    const nonce = Buffer.from(box.nonce, "base64");
    const sealed = Buffer.from(box.sealed, "base64");
    if (nonce.length !== NONCE_BYTES || sealed.length < TAG_BYTES) return undefined;
    const decipher = createDecipheriv("aes-256-gcm", key, nonce);
    decipher.setAAD(Buffer.from(name, "utf8"));
    decipher.setAuthTag(sealed.subarray(sealed.length - TAG_BYTES));
    return Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - TAG_BYTES)), decipher.final()]).toString("utf8");
  } catch {
    return undefined;
  }
}
