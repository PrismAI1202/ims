import { getApiUser } from "@/server/auth/api-auth";
import { can } from "@/server/auth/permissions";
import { customerPoTemplate } from "@/server/services/customer-po-file";

// GET /api/v1/customer-po-template — the Excel template for New Customer PO: same columns as the customer's email table.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(user, "mrp.plan")) return Response.json({ error: "Forbidden" }, { status: 403 });
  return new Response(new Uint8Array(await customerPoTemplate()), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="customer-po-template.xlsx"',
    },
  });
}
