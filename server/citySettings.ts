import type { Express } from 'express';
import { like } from 'drizzle-orm';
import { z } from 'zod';
import { serverSettings } from '../shared/schema';
import { requireAccess } from './adminAuth';
import { apiLimiter, csrfProtection } from './security';
import { CityCapacity, cityKey } from './cityCapacity';
import { db } from './db';
import { storage } from './storage';

const prefix = 'city-limit/';
const schema = z.object({
  country: z.string(), city: z.string(), limit: z.number().int().min(0).max(1000000).nullable(),
}).strict();

export async function registerCitySettings(app: Express, capacity: CityCapacity) {
  const rows = await db.select().from(serverSettings).where(like(serverSettings.key, prefix + '%'));
  for (const row of rows) {
    const { country, city, limit } = schema.parse(row.value);
    const key = cityKey(country, city);
    if (!key || row.key !== prefix + key) throw new Error('Invalid stored city limit');
    capacity.configure(key, limit);
  }

  const path = '/api/admin/city-capacity';
  app.get(path, requireAccess("settings"), apiLimiter, (_req, res) => {
    res.set('Cache-Control', 'no-store').json(capacity.snapshot());
  });

  const saving = new Set<string>();
  app.put(path, requireAccess("settings"), csrfProtection, apiLimiter, async (req, res) => {
    const parsed = schema.safeParse(req.body);
    const key = parsed.success && cityKey(parsed.data.country, parsed.data.city);
    if (!parsed.success || !key) return res.status(400).json({ message: 'Invalid city or limit.' });
    if (saving.has(key)) return res.status(409).json({ message: 'City limit is being updated. Retry shortly.' });
    saving.add(key);
    try {
      const updatedBy = (req as any).admin.userId;
      const data = { value: parsed.data, updatedBy, updatedAt: new Date() };
      await db.insert(serverSettings).values({ key: prefix + key, ...data })
        .onConflictDoUpdate({ target: serverSettings.key, set: data });
      capacity.configure(key, parsed.data.limit);
      await storage.logAdminAction({
        adminId: updatedBy, action: 'update_city_capacity', targetType: 'server_settings',
        targetId: '00000000-0000-0000-0000-000000000000',
        details: parsed.data, ipAddress: (req as any).hashedIp,
      });
      res.json(capacity.snapshot());
    } catch {
      res.status(500).json({ message: 'Could not confirm the update. Refresh the city limits.' });
    } finally {
      saving.delete(key);
    }
  });
}
