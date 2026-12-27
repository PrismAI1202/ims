import { isSearchFor } from "@/lib/trace";
import { canView } from "@/server/auth/permissions";
import { getApiUser } from "@/server/auth/api-auth";
import { suggestCodes } from "@/server/services/trace-find";

// GET /api/v1/trace-search?q=… — codes of every kind that match what is being typed in a Traceability search box.
// `for=finished|material|order` keeps the kinds of one start card.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (!canView(user, "trace")) return Response.json({ error: "You don't have access to that." }, { status: 403 });
  const p = new URL(req.url).searchParams, only = p.get("for");
  return Response.json(await suggestCodes(p.get("q") ?? "", undefined, isSearchFor(only) ? only : undefined));
}
