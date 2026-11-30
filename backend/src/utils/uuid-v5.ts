import { createHash } from "node:crypto";

/** Namespace for Ishara content ids (units, lessons, exercises). */
export const ISHARA_CONTENT_NAMESPACE = "6f1c2b8e-3d4a-5e6f-8a9b-0c1d2e3f4a5b";

/**
 * RFC 4122 version-5 UUID of [name] in [namespace]: the same name always gives the same id, so
 * generated content (and the seed) is reproducible.
 */
export function uuidV5(name: string, namespace: string = ISHARA_CONTENT_NAMESPACE): string {
  const ns = Buffer.from(namespace.replace(/-/g, ""), "hex");
  const hash = createHash("sha1").update(ns).update(name, "utf8").digest();
  const bytes = hash.subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // version 5
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 4122 variant
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
