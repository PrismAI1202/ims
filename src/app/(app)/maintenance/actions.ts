"use server";

import { requireAnyPermission, requirePermission, runAction } from "@/server/auth/guard";
import { completePm, logRepair, recordMachinePm, updateMouldSettings } from "@/server/services/maintenance";
import { createMachine, createMould, reactivateEquipment, removeMachine, removeMould, updateMachine, updateMould } from "@/server/services/masters";
import { removeRunTime, saveRunTime } from "@/server/services/run-times";
import { setMouldChange } from "@/server/services/planning";
import { uploadFrom } from "@/server/upload-form";
import { nameOf } from "@/server/names";

// Moulds & Machines. Every action re-checks its own permission and goes back to the list it came from, with its panel open.

const backOf = (f: FormData, fallback = "/maintenance") => {
  const s = String(f.get("back") ?? "");
  return s.startsWith("/maintenance") ? s : fallback;
};
const num = (f: FormData, k: string) => { const v = String(f.get(k) ?? "").trim(); return v === "" ? null : Number(v); };
const rawOf = (f: FormData) => { const all = Object.fromEntries(f.entries()); delete all.back; return all; };

export async function saveRunTimeAction(f: FormData) {
  await requireAnyPermission("equipment.manage", "maintenance.manage", "plan.manage");
  const machineId = String(f.get("machineId") ?? "") || null;
  const what = [await nameOf.mould(f.get("mouldId")), machineId && await nameOf.machine(machineId)].filter(Boolean).join(" on ");
  return runAction(backOf(f), `Run time of ${what} saved. Jobs not started yet were worked out again.`, async () => {
    // The exact figure when parts per hour was typed (3600 ÷ 7 doesn't round to a whole number of seconds), else what is shown.
    const secPerPart = num(f, "exactSec") ?? num(f, "secPerPart") ?? (num(f, "perHour") ? 3600 / num(f, "perHour")! : 0);
    await saveRunTime({ mouldId: String(f.get("mouldId")), machineId, secPerPart, setupMin: num(f, "setupMin") });
  });
}

/** The plant's default setup, used by every mould and machine with no setup of its own. Same setting as Planning's "Mould change". */
export async function plantSetupAction(f: FormData) {
  await requireAnyPermission("equipment.manage", "maintenance.manage", "plan.manage");
  return runAction(backOf(f), `Plant default setup saved: ${Number(f.get("plantSetup"))} min. Jobs not started yet were worked out again.`, async () => { await setMouldChange(Number(f.get("plantSetup"))); });
}

export async function removeRunTimeAction(f: FormData) {
  await requireAnyPermission("equipment.manage", "maintenance.manage", "plan.manage");
  const what = await nameOf.runTime(f.get("id"));
  return runAction(backOf(f), `Time of ${what} taken off. The plan uses the mould's own time there.`, async () => { await removeRunTime(String(f.get("id"))); });
}

export async function completePmAction(f: FormData) {
  const user = await requirePermission("maintenance.manage");
  const what = await nameOf.mould(f.get("mouldId"));
  return runAction(backOf(f), `PM of ${what} recorded. Its counter was reset.`, async () => {
    await completePm({ mouldId: String(f.get("mouldId")), checks: f.getAll("check").map(String), photoRef: await uploadFrom(f, "photo"), note: String(f.get("note") || ""), userId: user.id });
  });
}

export async function logRepairAction(f: FormData) {
  const user = await requirePermission("maintenance.manage");
  const what = await nameOf.mould(f.get("mouldId"));
  return runAction(backOf(f), `${String(f.get("kind")) === "TRIAL" ? "Trial" : "Repair"} of ${what} logged.`, async () => {
    const mins = String(f.get("downtimeMin") || "");
    await logRepair({
      mouldId: String(f.get("mouldId")), kind: String(f.get("kind")) === "TRIAL" ? "TRIAL" : "REPAIR", summary: String(f.get("summary") || ""),
      downtimeMin: mins === "" ? undefined : Number(mins), photoRef: await uploadFrom(f, "photo"), note: String(f.get("note") || ""), userId: user.id,
    });
  });
}

/** Press size and PM plan. The cycle and change time are run times, set on the Run times tab. */
export async function mouldSettingsAction(f: FormData) {
  await requirePermission("maintenance.manage");
  const what = await nameOf.mould(f.get("mouldId"));
  return runAction(backOf(f), `Settings of ${what} saved.`, async () => {
    await updateMouldSettings({
      mouldId: String(f.get("mouldId")), minTonnage: num(f, "minTonnage"),
      pmIntervalShots: Number(f.get("pmIntervalShots")), lifeShots: Number(f.get("lifeShots")), openingShots: Number(f.get("openingShots") || 0),
    });
  });
}

export async function machinePmAction(f: FormData) {
  const user = await requireAnyPermission("maintenance.manage", "equipment.manage");
  const what = await nameOf.machine(f.get("machineId"));
  return runAction(backOf(f), `PM of ${what} recorded. Its days and running hours start again.`, async () => {
    await recordMachinePm({ machineId: String(f.get("machineId")), checks: f.getAll("check").map(String), note: String(f.get("note") || ""), userId: user.id });
  });
}
export async function addMachineAction(f: FormData) {
  await requirePermission("equipment.manage");
  return runAction(backOf(f, "/maintenance?tab=machines"), `Machine ${String(f.get("code") ?? "").trim()} added.`, async () => { await createMachine(rawOf(f)); });
}
export async function saveMachineAction(f: FormData) {
  await requirePermission("equipment.manage");
  const what = await nameOf.machine(f.get("id"));
  return runAction(backOf(f), `Machine ${what} updated.`, async () => { await updateMachine(String(f.get("id")), rawOf(f)); });
}
export async function removeMachineAction(f: FormData) {
  await requirePermission("equipment.manage");
  let msg = "";
  return runAction(backOf(f, "/maintenance?tab=machines"), () => msg, async () => {
    const what = await nameOf.machine(f.get("id"));
    msg = (await removeMachine(String(f.get("id")))) === "deleted" ? `Machine ${what} deleted.` : `Machine ${what} has production history, so it was retired instead. Its moulds are free to fit elsewhere. Reactivate it any time.`;
  });
}
export async function addMouldAction(f: FormData) {
  await requirePermission("equipment.manage");
  return runAction(backOf(f), `Mould ${String(f.get("code") ?? "").trim()} added. Give it a run time so the plan can place its jobs.`, async () => { await createMould(rawOf(f)); });
}
export async function saveMouldAction(f: FormData) {
  await requirePermission("equipment.manage");
  const what = await nameOf.mould(f.get("id"));
  return runAction(backOf(f), `Mould ${what} updated.`, async () => { await updateMould(String(f.get("id")), rawOf(f)); });
}
export async function removeMouldAction(f: FormData) {
  await requirePermission("equipment.manage");
  let msg = "";
  return runAction(backOf(f, "/maintenance?tab=moulds"), () => msg, async () => {
    const what = await nameOf.mould(f.get("id"));
    msg = (await removeMould(String(f.get("id")))) === "deleted" ? `Mould ${what} deleted.` : `Mould ${what} has PM, repair or plan history, so it was retired instead. Reactivate it any time.`;
  });
}
export async function reactivateAction(f: FormData) {
  await requirePermission("equipment.manage");
  const kind = f.get("kind") === "machine" ? "machine" : "mould";
  const what = await nameOf[kind](f.get("id"));
  return runAction(backOf(f), `${what} is back in service.`, async () => { await reactivateEquipment(kind, String(f.get("id"))); });
}
