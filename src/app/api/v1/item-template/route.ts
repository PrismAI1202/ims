import { getApiUser } from "@/server/auth/api-auth";
import { can } from "@/server/auth/permissions";
import { ITEM_TEMPLATE_CSV } from "@/server/services/item-import";

// GET /api/v1/item-template — CSV template for importing items from a file.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(user, "masters.manage")) return Response.json({ error: "Forbidden" }, { status: 403 });
  return new Response(ITEM_TEMPLATE_CSV, {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="item-template.csv"' },
  });
}
