import { sql } from "drizzle-orm";
import type { Request, Response } from "express";
import { db } from "./db";
import { pendingCondition } from "./lockdownAlerts";
import { storage } from "./storage";

// The admin cookie is independent of the member WebSocket. Keep this stream
// signal-only. All alert content is loaded through the normal admin checks.
type Subscriber = {
  token: string;
  admin: string;
  response: Response;
  last?: string;
  heartbeat: number;
};
const listeners = new Set<Subscriber>();
let timer: ReturnType<typeof setInterval> | undefined;
let busy = false;

async function update(client: Subscriber, latest: string) {
  if (client.last === latest && client.heartbeat > Date.now()) return;
  const { response } = client;
  const current = await storage.getAdminSession(client.token);
  if (response.destroyed || response.writableEnded) return;
  if (
    !current?.session.secondStepAt ||
    current.admin.role !== "super_admin" ||
    current.admin.id !== client.admin
  ) {
    response.end();
    return;
  }
  if (
    !response.write(
      client.last === latest ? ": keepalive\n\n" : "data: refresh\n\n"
    )
  ) {
    response.end();
    return;
  }
  client.heartbeat = Date.now() + 20000;
  client.last = latest;
}

export async function refreshLockdownStreams() {
  if (busy || !listeners.size) return;
  busy = true;
  try {
    // Acknowledgments and the passage of a deadline also change the panel
    // without adding a new alert. Only a refresh hint leaves the server.
    const {
      rows: [event],
    } = await db.execute<{ id: string }>(sql`
      SELECT concat_ws('/',
        (SELECT id FROM admin_lockdown_alerts WHERE occurred_at<=statement_timestamp()
         ORDER BY occurred_at DESC,id DESC LIMIT 1),
        count(*),count(*) FILTER(WHERE ack_due_at<=statement_timestamp())) AS id
      FROM admin_lockdown_alerts WHERE ${pendingCondition}`);
    await Promise.all([...listeners].map((c) => update(c, event?.id ?? "")));
  } catch {
    closeLockdownStreams();
  } finally {
    busy = false;
  }
}

export function streamLockdown(req: Request, res: Response) {
  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "private, no-store, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
  const client: Subscriber = {
    token: req.cookies.adminSessionToken,
    admin: req.admin!.id,
    response: res,
    heartbeat: 0,
  };
  listeners.add(client);
  res.once("close", () => {
    listeners.delete(client);
    if (!listeners.size && timer) {
      clearInterval(timer);
      timer = undefined;
    }
  });
  if (!timer) timer = setInterval(refreshLockdownStreams, 3000).unref();
  void refreshLockdownStreams();
}

export function closeLockdownStreams() {
  for (const { response } of listeners) response.end();
}
