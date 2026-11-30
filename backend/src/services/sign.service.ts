import type { ListSignsQueryDto } from "../dtos/sign.dto";
import { HttpException } from "../exceptions/http-exception";
import type { Sign } from "../models";
import { type ISignRepository, SignPgRepository } from "../repository/sign.repository";
import type { SignResponse } from "../types/sign.types";
import type { PaginationMeta } from "../utils/api-response";
import { MediaService } from "./media.service";

function mediaKeys(row: Sign) {
  return [row.animationPath, row.posterPath, row.videoPath];
}

/** Public shape of a sign: exactly the documented fields; storage keys are replaced by signed URLs. */
export function toSignResponse(row: Sign, urls: Map<string, string>): SignResponse {
  const url = (key: string | null) => (key ? (urls.get(key) ?? null) : null);
  return {
    id: row.id,
    slug: row.slug,
    kind: row.kind,
    category: row.category,
    letterGroup: row.letterGroup,
    glyph: row.glyph,
    meaningEn: row.meaningEn,
    meaningNe: row.meaningNe,
    howTo: row.howTo,
    recognitionMethod: row.recognitionMethod,
    recognitionKey: row.recognitionKey,
    verification: row.verification,
    attribution: row.attribution,
    animationUrl: url(row.animationPath),
    posterUrl: url(row.posterPath),
    videoUrl: url(row.videoPath),
  };
}

export class SignService {
  constructor(
    private readonly signRepository: ISignRepository = new SignPgRepository(),
    private readonly mediaService: MediaService = new MediaService(),
  ) {}

  async listSigns(q: ListSignsQueryDto): Promise<{ data: SignResponse[]; meta: PaginationMeta }> {
    const { data: rows, total } = await this.signRepository.findPublished(q.page, q.limit, {
      kind: q.kind,
      category: q.category,
    });
    const urls = await this.mediaService.signUrls(rows.flatMap(mediaKeys));
    return {
      data: rows.map((row) => toSignResponse(row, urls)),
      meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
    };
  }

  async getSign(slug: string): Promise<SignResponse> {
    const row = await this.signRepository.findPublishedBySlug(slug);
    if (!row) throw new HttpException(404, "Sign not found");
    const urls = await this.mediaService.signUrls(mediaKeys(row));
    return toSignResponse(row, urls);
  }
}
