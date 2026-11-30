import { SIGNED_URL_TTL_SECONDS, SIGN_BUCKET } from "../config/storage";
import { getSupabaseAdmin } from "../config/supabase.client";
import { HttpException } from "../exceptions/http-exception";

/** The slice of Supabase Storage this service needs (so tests can pass a fake). */
export interface SigningStorage {
  from(bucket: string): {
    createSignedUrls(
      paths: string[],
      expiresIn: number,
    ): PromiseLike<{
      data: { path: string | null; signedUrl: string | null; error: string | null }[] | null;
      error: { message: string } | null;
    }>;
  };
}

/** Turns private Storage keys into short-lived signed URLs. Reusable by any feature that serves media. */
export class MediaService {
  constructor(private readonly getStorage: () => SigningStorage = () => getSupabaseAdmin().storage) {}

  /**
   * Signs every distinct non-null key with ONE createSignedUrls call (none if there are no keys).
   * Returns key -> URL. Throws 502 if signing fails. Never logs signed URLs or secrets.
   */
  async signUrls(keys: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
    const unique = [...new Set(keys.filter((k): k is string => typeof k === "string" && k.length > 0))];
    const urls = new Map<string, string>();
    if (unique.length === 0) return urls;

    let data: Awaited<ReturnType<ReturnType<SigningStorage["from"]>["createSignedUrls"]>>["data"];
    let error: { message: string } | null;
    try {
      ({ data, error } = await this.getStorage().from(SIGN_BUCKET).createSignedUrls(unique, SIGNED_URL_TTL_SECONDS));
    } catch (err) {
      data = null;
      error = { message: err instanceof Error ? err.message : "request failed" };
    }
    if (error || !data) {
      console.error("Media signing failed:", error?.message ?? "no data");
      throw new HttpException(502, "Media unavailable");
    }
    for (const item of data) {
      if (item.error || !item.path || !item.signedUrl) {
        console.error("Media signing failed for key:", item.path ?? "(unknown)", item.error ?? "");
        throw new HttpException(502, "Media unavailable");
      }
      urls.set(item.path, item.signedUrl);
    }
    return urls;
  }
}
