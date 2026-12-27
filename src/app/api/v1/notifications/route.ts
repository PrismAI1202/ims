import { z } from "zod";
import { getApiUser } from "@/server/auth/api-auth";
import { inbox } from "@/server/services/inbox";
import { markNotificationsRead, notificationsOf } from "@/server/services/notify";

// GET  /api/v1/notifications          -> { unread, items }          what the bell shows; asked for every minute
// GET  /api/v1/notifications?tasks=1  -> the same, and `tasks`      what waits for the user now; only when the bell is opened, it counts a lot
// POST /api/v1/notifications { upTo } -> marks what was shown as seen
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const [mine, tasks] = await Promise.all([notificationsOf(user.id), new URL(req.url).searchParams.get("tasks") === "1" ? inbox(user) : null]);
  return Response.json({ ...mine, ...(tasks && { tasks: tasks.filter((t) => t.kind === "act").map(({ key, title, href, count }) => ({ key, title, href, count })) }) });
}

export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = z.object({ upTo: z.coerce.date() }).safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid request" }, { status: 400 });
  await markNotificationsRead(user.id, body.data.upTo);
  return Response.json({ ok: true });
}
