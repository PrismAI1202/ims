import { z } from "zod";
import { getApiUser } from "@/server/auth/api-auth";
import { canView } from "@/server/auth/permissions";
import { clearRecentTraces, recentTraces, rememberTrace } from "@/server/services/trace-recents";

// GET    /api/v1/trace-recents -> [{ code, type }]   the signed-in user's own recent searches, newest first
// POST   /api/v1/trace-recents -> remember one ({ code })
// DELETE /api/v1/trace-recents -> forget all of them
async function who(req: Request) {
  const user = await getApiUser(req);
  if (!user) return { no: Response.json({ error: "Please sign in again." }, { status: 401 }) };
  if (!canView(user, "trace")) return { no: Response.json({ error: "You don't have access to that." }, { status: 403 }) };
  return { id: user.id };
}

export async function GET(req: Request) {
  const u = await who(req);
  return u.no ?? Response.json(await recentTraces(u.id));
}

export async function POST(req: Request) {
  const u = await who(req);
  if (u.no) return u.no;
  const body = z.object({ code: z.string().trim().min(1).max(120) }).safeParse(await req.json().catch(() => null));
  if (!body.success) return Response.json({ error: "Invalid code" }, { status: 400 });
  return Response.json({ kept: await rememberTrace(u.id, body.data.code) });
}

export async function DELETE(req: Request) {
  const u = await who(req);
  if (u.no) return u.no;
  await clearRecentTraces(u.id);
  return Response.json({ ok: true });
}
