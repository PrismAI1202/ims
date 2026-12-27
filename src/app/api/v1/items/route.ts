import { getApiUser } from "@/server/auth/api-auth";
import { can } from "@/server/auth/permissions";
import { DomainError } from "@/server/services/inventory";
import { createItemWithSupplier } from "@/server/services/masters";
import { pushAfter } from "@/server/push";
import { db } from "@/server/db";

// POST /api/v1/items — creates an item (part, resin, masterbatch, insert, packaging...) and, optionally, the supplier and buying
// price that make it orderable. The BOM editor calls this so a new part or material can be added without leaving the form.
// Body: the item fields (code, name, category, uom, minStock, reorderPoint, maxStock, polymerGrade, maxRegrindPct...) plus optional supplierId and price, or a suppliers list.
// `from: "bom"`: added while making a BOM. Whoever edits BOMs may do that with only a code and a name (stock levels and prices are
// the admin's); an item left without levels or a supplier price goes on the admin's list ("New items to complete", Materials).
export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return Response.json({ error: "Invalid request" }, { status: 400 });
  const fromBom = body.from === "bom";
  const masters = can(user, "masters.manage");
  if (!masters && !(fromBom && can(user, "bom.manage"))) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { supplierId: sid, price, suppliers: manyIn, forPart, minStock, reorderPoint, maxStock, ...rest } = body;
  delete rest.from;
  // Without Materials, the levels and prices are left for the admin.
  const fields: Record<string, unknown> = masters ? { ...rest, minStock, reorderPoint, maxStock } : { ...rest, minStock: 0, reorderPoint: 0, maxStock: 0 };
  const supplierId = masters ? sid : undefined, many = masters ? manyIn : undefined;
  // One supplier (supplierId + price) or several (suppliers: [{ supplierId, price }]).
  const list: { supplierId: string; price: number }[] = [];
  if (Array.isArray(many)) {
    for (const r of many as { supplierId?: unknown; price?: unknown }[]) {
      if (typeof r?.supplierId !== "string" || !r.supplierId) continue;
      if (r.price === "" || r.price === null || r.price === undefined) return Response.json({ error: "Enter the buying price for every supplier." }, { status: 400 });
      list.push({ supplierId: r.supplierId, price: Number(r.price) });
    }
  } else if (typeof supplierId === "string" && supplierId) {
    if (price === "" || price === null || price === undefined) return Response.json({ error: "Enter the buying price for that supplier." }, { status: 400 });
    list.push({ supplierId, price: Number(price) });
  }

  try {
    // Resin is COA-controlled by default, as it is when materials come in through a BOM import.
    const who = (await db.user.findUnique({ where: { id: user.id }, select: { name: true } }))?.name ?? "someone";
    const where = typeof forPart === "string" && forPart ? `the BOM of ${forPart}` : "a BOM";
    const item = await createItemWithSupplier({ requiresCoa: fields.category === "RM_RESIN", ...fields }, list, undefined, fromBom ? `Added from ${where} by ${who}` : undefined);
    if (item.setupNeeded) {
      pushAfter({ view: "masters", perm: "masters.manage", exceptUserId: user.id }, {
        title: "New item to complete", body: `${item.code} ${item.name} was added from ${where}. Add its stock levels and supplier price.`, url: `/masters?item=${item.id}`, tag: "items-setup",
      });
    }
    return Response.json({
      setupNeeded: item.setupNeeded,
      item: { id: item.id, code: item.code, name: item.name, uom: item.uom, category: item.category, polymerGrade: item.polymerGrade, maxRegrindPct: item.maxRegrindPct === null ? null : Number(item.maxRegrindPct) },
    }, { status: 201 });
  } catch (e) {
    if (e instanceof DomainError) return Response.json({ error: e.message }, { status: 400 });
    throw e;
  }
}
