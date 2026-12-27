import { connection } from "next/server";
import { requireUser } from "@/server/auth/guard";
import { Gallery } from "./gallery";

export const instant = false;

/** Every component with fake data, for checking on a phone. Open to any signed-in user; not in any menu. */
export default async function UiPage() {
  await connection();
  await requireUser();
  return <Gallery />;
}
