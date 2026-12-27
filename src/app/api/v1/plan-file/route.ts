import { getApiUser } from "@/server/auth/api-auth";
import { can, canView } from "@/server/auth/permissions";
import { readCells } from "@/server/services/customer-po-file";
import { MAX_UPLOAD_BYTES } from "@/server/services/demand-import";
import { planWorkbook } from "@/server/services/plan-file";

// GET /api/v1/plan-file — the jobs still to start, in the Excel layout that can be uploaded again.
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!canView(user, "planning")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { file, name } = await planWorkbook();
  return new Response(new Uint8Array(file), {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}"` },
  });
}

// POST /api/v1/plan-file — reads an uploaded .xlsx or .csv into rows of cell text. Nothing is saved: the planner reviews the rows first.
export async function POST(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!can(user, "plan.manage")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const file = (await req.formData()).get("file");
  if (!(file instanceof File) || file.size === 0) return Response.json({ error: "Choose a .xlsx or .csv file." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: "File is larger than 5 MB." }, { status: 400 });
  try {
    return Response.json({ rows: await readCells(Buffer.from(await file.arrayBuffer()), file.name, true) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Could not read the file." }, { status: 400 });
  }
}
