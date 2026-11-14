import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';
import { sha256Hex } from './hash.ts';

export interface TeacherKeyPair {
  publicKeyHex: string;
  secretKeyHex: string;
}

/** Generates the per-install teacher signing key (stored in the OS keychain by the app). */
export function generateTeacherKey(): TeacherKeyPair {
  const { secretKey, publicKey } = ed25519.keygen();
  return { publicKeyHex: bytesToHex(publicKey), secretKeyHex: bytesToHex(secretKey) };
}

/** Public key of a secret key (both hex). */
export const publicKeyOf = (secretKeyHex: string): string => bytesToHex(ed25519.getPublicKey(hexToBytes(secretKeyHex)));

/** Human-comparable fingerprint printed on every dossier, e.g. "3F2A 91C0 7B44 E1D2". */
export function keyFingerprint(publicKeyHex: string): string {
  const h = sha256Hex(hexToBytes(publicKeyHex)).slice(0, 16).toUpperCase();
  return h.match(/.{4}/g)!.join(' ');
}

const checkpointMessage = (headHash: string, seq: number) => utf8ToBytes(`fairmark-checkpoint/1\n${seq}\n${headHash}`);

export function signCheckpoint(secretKeyHex: string, headHash: string, seq: number): string {
  return bytesToHex(ed25519.sign(checkpointMessage(headHash, seq), hexToBytes(secretKeyHex)));
}

export function verifyCheckpoint(publicKeyHex: string, headHash: string, seq: number, signatureHex: string): boolean {
  try {
    return ed25519.verify(hexToBytes(signatureHex), checkpointMessage(headHash, seq), hexToBytes(publicKeyHex));
  } catch {
    return false;
  }
}
