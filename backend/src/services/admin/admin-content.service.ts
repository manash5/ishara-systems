import type {
  ListAdminSignsQueryDto,
  UpdateLessonDto,
  UpdateSignDto,
  UpdateUnitDto,
} from "../../dtos/admin.dto";
import { HttpException } from "../../exceptions/http-exception";
import type { Lesson, LessonExercise, Sign, Unit } from "../../models";
import {
  CurriculumPgRepository,
  type ICurriculumRepository,
  type OutlineUnit,
} from "../../repository/curriculum.repository";
import { type ISignRepository, SignPgRepository } from "../../repository/sign.repository";
import type { AdminSign } from "../../types/admin.types";
import type { PaginationMeta } from "../../utils/api-response";
import { MediaService } from "../media.service";
import { toSignResponse } from "../sign.service";

export interface AdminExercise {
  id: string;
  position: number;
  type: LessonExercise["type"];
  sign: { id: string; slug: string; meaningEn: string } | null;
  payload: Record<string, unknown>;
}

/**
 * Content editing for admins. Sign text is never authored here from memory: a status above "placeholder" needs a
 * how-to that was checked against the NDFN NSL dictionary (the portal says so next to the field).
 */
export class AdminContentService {
  constructor(
    private readonly signs: ISignRepository = new SignPgRepository(),
    private readonly curriculum: ICurriculumRepository = new CurriculumPgRepository(),
    private readonly media: MediaService = new MediaService(),
  ) {}

  async listSigns(q: ListAdminSignsQueryDto): Promise<{ data: AdminSign[]; meta: PaginationMeta }> {
    const { data, total } = await this.signs.findAll(q.page, q.limit, q);
    const urls = await this.media.signUrls(data.flatMap((s) => [s.animationPath, s.posterPath, s.videoPath]));
    return {
      data: data.map((s) => this.toAdminSign(s, urls)),
      meta: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) },
    };
  }

  async getSign(id: string): Promise<AdminSign> {
    const row = await this.signs.findById(id);
    if (!row) throw new HttpException(404, "Sign not found");
    const urls = await this.media.signUrls([row.animationPath, row.posterPath, row.videoPath]);
    return this.toAdminSign(row, urls);
  }

  async updateSign(id: string, dto: UpdateSignDto): Promise<AdminSign> {
    const row = await this.signs.findById(id);
    if (!row) throw new HttpException(404, "Sign not found");
    const verification = dto.verification ?? row.verification;
    const howTo = dto.howTo !== undefined ? dto.howTo : row.howTo;
    if (verification !== "placeholder" && !howTo?.trim()) {
      throw new HttpException(422, "Add the how-to checked against the NDFN dictionary before marking a sign verified");
    }
    if (Object.keys(dto).length > 0) await this.signs.update(id, dto);
    return this.getSign(id);
  }

  async outline(): Promise<OutlineUnit[]> {
    return this.curriculum.fullOutline();
  }

  async updateUnit(id: string, dto: UpdateUnitDto): Promise<Unit> {
    if (!(await this.curriculum.findUnit(id))) throw new HttpException(404, "Unit not found");
    const row = Object.keys(dto).length > 0 ? await this.curriculum.updateUnit(id, dto) : null;
    return row ?? (await this.curriculum.findUnit(id))!;
  }

  async updateLesson(id: string, dto: UpdateLessonDto): Promise<Lesson> {
    if (!(await this.curriculum.findLesson(id))) throw new HttpException(404, "Lesson not found");
    const row = Object.keys(dto).length > 0 ? await this.curriculum.updateLesson(id, dto) : null;
    return row ?? (await this.curriculum.findLesson(id))!;
  }

  /** A lesson's exercises in order, read-only (they come from content/curriculum.json). */
  async exercises(lessonId: string): Promise<AdminExercise[]> {
    if (!(await this.curriculum.findLesson(lessonId))) throw new HttpException(404, "Lesson not found");
    const rows = await this.curriculum.exercises(lessonId);
    const signs = new Map((await this.curriculum.signsByIds([...new Set(rows.map((r) => r.signId))])).map((s) => [s.id, s]));
    return rows.map((r) => {
      const s = signs.get(r.signId);
      return {
        id: r.id,
        position: r.position,
        type: r.type,
        sign: s ? { id: s.id, slug: s.slug, meaningEn: s.meaningEn } : null,
        payload: r.payload,
      };
    });
  }

  private toAdminSign(s: Sign, urls: Map<string, string>): AdminSign {
    return {
      ...toSignResponse(s, urls),
      source: s.source,
      sortOrder: s.sortOrder,
      isPublished: s.isPublished,
      updatedAt: s.updatedAt.toISOString(),
    };
  }
}
