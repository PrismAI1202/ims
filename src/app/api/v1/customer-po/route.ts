import { can, canView } from "@/server/auth/permissions";
import { getApiUser } from "@/server/auth/api-auth";
import { demandFilter, demandLines } from "@/server/services/demand-view";
import { poAmendments } from "@/server/services/customer-po";
import { poParts } from "@/server/services/po-tracker";

// GET /api/v1/customer-po?po=<key>            — an opened PO in the list: its parts and where each delivery stands
// GET /api/v1/customer-po?po=<key>&view=lines — an opened PO on the timeline: its order lines, with the timeline's own filters
// GET /api/v1/customer-po?po=<key>&view=amendments — what the customer changed on it, with prices for those who may see them
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (!canView(user, "demand") && !canView(user, "orders") && !(canView(user, "partners") && can(user, "customers.view"))) return Response.json({ error: "You don't have access to that." }, { status: 403 });
  const p = new URL(req.url).searchParams, key = p.get("po") ?? "";
  if (!key) return Response.json({ error: "Say which PO." }, { status: 400 });
  if (p.get("view") === "lines") return Response.json(await demandLines(demandFilter({ type: p.get("type"), status: p.get("status"), q: p.get("q") }), undefined, undefined, key));
  if (p.get("view") === "amendments") return Response.json(await poAmendments(key, can(user, "customers.view")));
  const parts = await poParts(key);
  return parts ? Response.json(parts) : Response.json({ error: "That PO isn't open any more. Reload the page." }, { status: 404 });
}
