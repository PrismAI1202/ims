import { getApiUser } from "@/server/auth/api-auth";
import { can } from "@/server/auth/permissions";
import { readCells } from "@/server/services/customer-po-file";
import { MAX_UPLOAD_BYTES } from "@/server/services/demand-import";

// POST /api/v1/customer-po-read — reads an uploaded .xlsx or .csv into rows of cell text. Nothing is saved: the New Customer PO
// page runs the same parser on these rows as on a paste, and the planner reviews the result before saving.
export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(user, "mrp.plan")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) return Response.json({ error: "Choose a .xlsx or .csv file." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: "File is larger than 5 MB." }, { status: 400 });
  try {
    return Response.json({ rows: await readCells(Buffer.from(await file.arrayBuffer()), file.name) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not read the file." }, { status: 400 });
  }
}
