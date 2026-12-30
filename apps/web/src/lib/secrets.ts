import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";
import { config } from "@/lib/config";

// Secrets sealed at rest (Day 30), such as a person's integration token:
// AES-256-GCM, through Node's crypto, under SECRETS_KEY, 32 bytes in
// base64. Each sealed value names its key's fingerprint, so during a
// rotation the old key, SECRETS_KEY_PREVIOUS, opens what it sealed while
// the new one seals, and a reseal (src/lib/credentials.ts) moves each value
// to the new key before the old one goes. A value reads
// v1.<fingerprint>.<iv>.<tag>.<ciphertext>, each part base64url.

const keyOf = (encoded: string | undefined): Buffer | undefined => {
  if (!encoded) return undefined;
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32) {
    throw new Error("A secrets key is 32 bytes, in base64.");
  }
  return key;
};

export const fingerprintOf = (key: Buffer) =>
  createHash("sha256").update(key).digest("hex").slice(0, 16);

export type Keys = { current?: string; previous?: string };

const configured = (): Keys => ({
  current: config.secretsKey,
  previous: config.secretsKeyPrevious,
});

// Whether a key to seal with is configured.
export function sealing(keys: Keys = configured()): boolean {
  return Boolean(keys.current);
}

export function seal(plain: string, keys: Keys = configured()): string {
  const key = keyOf(keys.current);
  if (!key) throw new Error("No SECRETS_KEY to seal with.");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [
    "v1",
    fingerprintOf(key),
    iv.toString("base64url"),
    cipher.getAuthTag().toString("base64url"),
    data.toString("base64url"),
  ].join(".");
}

// The fingerprint a sealed value names.
export function sealedWith(sealed: string): string {
  return sealed.split(".")[1] ?? "";
}

export function open(sealed: string, keys: Keys = configured()): string {
  const [version, fingerprint, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || data === undefined) {
    throw new Error("Not a sealed value.");
  }
  const key = [keyOf(keys.current), keyOf(keys.previous)].find(
    (candidate) => candidate && fingerprintOf(candidate) === fingerprint,
  );
  if (!key) throw new Error("No configured key opens this value.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

// The current key's fingerprint, which a reseal moves every value to.
export function currentFingerprint(keys: Keys = configured()): string {
  const key = keyOf(keys.current);
  if (!key) throw new Error("No SECRETS_KEY to seal with.");
  return fingerprintOf(key);
}
