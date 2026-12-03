import { addDays } from "../../domain/calendar";
import { type IStatsRepository, StatsPgRepository } from "../../repository/stats.repository";
import type { AdminStats } from "../../types/admin.types";

const DAY_MS = 86_400_000;

export class AdminStatsService {
  constructor(
    private readonly stats: IStatsRepository = new StatsPgRepository(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async overview(): Promise<AdminStats> {
    const now = this.clock();
    const today = now.toISOString().slice(0, 10);
    const from30 = addDays(today, -29);
    const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);

    const [learners, active7, c7, c30, liveSessions, daily, topLessons, signsByVerification, content] =
      await Promise.all([
        this.stats.learnerCounts(ago(7)),
        this.stats.activeLearners(addDays(today, -6)),
        this.stats.completionsSince(ago(7)),
        this.stats.completionsSince(ago(30)),
        this.stats.liveSessions(),
        this.stats.dailyActivity(from30),
        this.stats.topLessons(ago(30), 5),
        this.stats.signsByVerification(),
        this.stats.contentCounts(),
      ]);

    const byDay = new Map(daily.map((d) => [d.day, d]));
    const series = Array.from({ length: 30 }, (_, i) => {
      const day = addDays(from30, i);
      return byDay.get(day) ?? { day, xp: 0, lessons: 0, learners: 0 };
    });

    return {
      learners: {
        total: learners.total,
        suspended: learners.suspended,
        admins: learners.admins,
        newLast7Days: learners.newSince,
        activeLast7Days: active7,
      },
      liveSessions,
      completions: { last7Days: c7, last30Days: c30 },
      daily: series,
      topLessons,
      signsByVerification,
      content,
    };
  }
}
