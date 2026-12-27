import { canView } from "@/server/auth/permissions";
import { getApiUser } from "@/server/auth/api-auth";
import { STORES } from "@/lib/stores";
import { shelfItemDetail } from "@/server/services/store-shelf";

// GET /api/v1/store-item?store=rm&item=<id> — the item panel on Stores: the item's lots in that store and their last movements.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Please sign in again." }, { status: 401 });
  if (!canView(user, "stock")) return Response.json({ error: "You don't have access to that." }, { status: 403 });
  const q = new URL(req.url).searchParams, store = STORES.find((s) => s.key === q.get("store")), item = q.get("item");
  if (!store || !item) return Response.json({ error: "That item doesn't exist." }, { status: 404 });
  return Response.json(await shelfItemDetail(store.kind, item));
}
