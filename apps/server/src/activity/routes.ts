import type { FastifyInstance } from 'fastify';
import { ACTIVITY_CATEGORIES, type ActivityCategory, type ActivityPage } from '@mainframe/shared';
import type { ActivityFeed } from './feed.ts';

const isCategory = (s: string): s is ActivityCategory => (ACTIVITY_CATEGORIES as readonly string[]).includes(s);

/** GET /api/activity?cursor=&limit=&cats=apps,logins — neueste zuerst; Unbekanntes wird ignoriert. */
export function registerActivityRoutes(app: FastifyInstance, feed: ActivityFeed): void {
  app.get<{ Querystring: { cursor?: string; limit?: string; cats?: string } }>('/api/activity', async (req): Promise<ActivityPage> => {
    const n = Number(req.query.limit);
    const limit = Number.isInteger(n) && n >= 1 ? Math.min(n, 100) : 50;
    const cats = typeof req.query.cats === 'string' ? req.query.cats.split(',').filter(isCategory) : [];
    return feed.page({ cursor: req.query.cursor ?? null, limit, cats: cats.length ? cats : null });
  });
}
