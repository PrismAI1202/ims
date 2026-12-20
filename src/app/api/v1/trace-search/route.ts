import { canView } from "@/server/auth/permissions";
import { getApiUser } from "@/server/auth/api-auth";
import { suggestCodes } from "@/server/services/trace-find";

// GET /api/v1/trace-search?q=… — codes of every kind that match what is being typed in a Traceability search box.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (!canView(user, "trace")) return Response.json({ error: "You don't have access to that." }, { status: 403 });
  return Response.json(await suggestCodes(new URL(req.url).searchParams.get("q") ?? ""));
}
