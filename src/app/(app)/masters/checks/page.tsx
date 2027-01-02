import { Flash } from "@/components/flash";
import { MastersFrame } from "@/components/masters-frame";
import { DefaultCheckList } from "@/components/presets/default-check-list";
import { requireView } from "@/server/auth/guard";
import { listDefaultChecks } from "@/server/services/default-checks";
import { removeCheckAction, saveCheckAction } from "./actions";

export const instant = false;

/** The checks offered by name while a preset is made. `?check=` opens one in the list, `new` a fresh one above it. */
export default async function DefaultChecks({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  await requireView("masters");
  const [{ error }, checks] = await Promise.all([searchParams, listDefaultChecks()]);
  return (
    <MastersFrame open="checks">
      <Flash error={error} />
      <DefaultCheckList checks={checks} save={saveCheckAction} remove={removeCheckAction} />
    </MastersFrame>
  );
}
