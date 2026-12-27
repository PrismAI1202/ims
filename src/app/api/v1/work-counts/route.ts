import { getApiUser } from "@/server/auth/api-auth";
import { workCounts } from "@/server/services/work-counts";

// GET /api/v1/work-counts -> { stock: 7, requests: 1, … }: the red numbers in the menu, by screen
export async function GET(req: Request) {
  const user = await getApiUser(req);
  if (!user) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json(await workCounts(user));
}
