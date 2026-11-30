import { DEFAULT_TIMEZONE } from "../types/profile.types";
import { addDays, localDate, startOfLocalDay, weekStart } from "../domain/calendar";
import { type ICompletionRepository, CompletionPgRepository } from "../repository/completion.repository";
import type { LeaderboardResponse } from "../types/learning.types";

/**
 * One league for now (docs/game-rules.md): every real learner, ranked by XP earned since Monday
 * 00:00 Asia/Kathmandu. Promotion between leagues isn't designed yet, so the names are fixed.
 */
export const LEAGUE = { name: "Bronze", next: "Silver", promotionCount: 5 } as const;
const LEAGUE_TZ = DEFAULT_TIMEZONE;

/** ISO-8601 week number of a YYYY-MM-DD date (weeks start Monday; week 1 holds the first Thursday). */
export function isoWeekNumber(date: string): number {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7)); // that week's Thursday
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.floor((d.getTime() - yearStart.getTime()) / 86_400_000 / 7) + 1;
}

export class LeaderboardService {
  constructor(
    private readonly completions: ICompletionRepository = new CompletionPgRepository(),
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async weekly(userId: string, limit: number): Promise<LeaderboardResponse> {
    const today = localDate(this.clock(), LEAGUE_TZ);
    const monday = weekStart(today);
    const from = startOfLocalDay(monday, LEAGUE_TZ);
    const endsAt = startOfLocalDay(addDays(monday, 7), LEAGUE_TZ);

    const rows = await this.completions.weeklyXp(from);
    const ranked = rows.map((r, i) => ({ ...r, rank: i + 1, isMe: r.userId === userId }));
    const me = ranked.find((r) => r.isMe);
    const entries = ranked.slice(0, limit);
    // Always show the caller, even outside the top [limit].
    if (me && !entries.some((e) => e.isMe)) entries.push(me);

    const promotionCount = Math.min(LEAGUE.promotionCount, ranked.length);
    const cutoff = ranked[promotionCount - 1];
    const xpToPromotion = !me || !cutoff || me.rank <= promotionCount ? 0 : cutoff.xp - me.xp + 1;

    return {
      leagueName: LEAGUE.name,
      nextLeagueName: LEAGUE.next,
      weekNumber: isoWeekNumber(monday),
      learnerCount: ranked.length,
      endsAt: endsAt.toISOString(),
      promotionCount,
      xpToPromotion,
      entries: entries.map((e) => ({
        rank: e.rank,
        userId: e.userId,
        displayName: e.displayName,
        avatarUrl: e.avatarUrl,
        xp: e.xp,
        isMe: e.isMe,
      })),
    };
  }
}
