import { db as defaultDb } from "@/server/db";

type Db = Pick<typeof defaultDb, "item" | "mould" | "machine" | "location" | "bomDraft" | "supplier" | "customer" | "user" | "accessRole" | "equivalentGrade" | "purchaseOrder" | "customerPo" | "dispatch" | "materialRequest" | "productionBooking" | "planSlot" | "demandLine" | "stockCount" | "mouldMachine">;

// What a record is called, for the message after an action ("Item RM-4 saved."). An action that has only the id asks here, before it runs:
// the record may be gone afterwards. "" when there is none; the action itself then says what is wrong.
const code = { select: { code: true } } as const, name = { select: { name: true } } as const;
const where = (id: unknown) => ({ where: { id: String(id ?? "") } });
export const count = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
export const num = (n: number) => n.toLocaleString("en-IN", { maximumFractionDigits: 3 });

export const nameOf = {
  item: async (id: unknown, db: Db = defaultDb) => (await db.item.findUnique({ ...where(id), ...code }))?.code ?? "",
  mould: async (id: unknown, db: Db = defaultDb) => (await db.mould.findUnique({ ...where(id), ...code }))?.code ?? "",
  machine: async (id: unknown, db: Db = defaultDb) => (await db.machine.findUnique({ ...where(id), ...code }))?.code ?? "",
  bin: async (id: unknown, db: Db = defaultDb) => (await db.location.findUnique({ ...where(id), ...code }))?.code ?? "",
  bomDraft: async (id: unknown, db: Db = defaultDb) => (await db.bomDraft.findUnique({ ...where(id), ...code }))?.code ?? "",
  supplier: async (id: unknown, db: Db = defaultDb) => (await db.supplier.findUnique({ ...where(id), ...name }))?.name ?? "",
  customer: async (id: unknown, db: Db = defaultDb) => (await db.customer.findUnique({ ...where(id), ...name }))?.name ?? "",
  user: async (id: unknown, db: Db = defaultDb) => (await db.user.findUnique({ ...where(id), ...name }))?.name ?? "",
  role: async (key: unknown, db: Db = defaultDb) => (await db.accessRole.findUnique({ where: { key: String(key ?? "") }, ...name }))?.name ?? "",
  grade: async (id: unknown, db: Db = defaultDb) => (await db.equivalentGrade.findUnique({ ...where(id), select: { gradeName: true } }))?.gradeName ?? "",
  po: async (id: unknown, db: Db = defaultDb) => (await db.purchaseOrder.findUnique({ ...where(id), select: { poNumber: true } }))?.poNumber ?? "",
  customerPo: async (id: unknown, db: Db = defaultDb) => (await db.customerPo.findUnique({ ...where(id), select: { poNumber: true } }))?.poNumber ?? "",
  dispatch: async (id: unknown, db: Db = defaultDb) => (await db.dispatch.findUnique({ ...where(id), select: { dcNumber: true } }))?.dcNumber ?? "",
  request: async (id: unknown, db: Db = defaultDb) => (await db.materialRequest.findUnique({ ...where(id), select: { requestNumber: true } }))?.requestNumber ?? "",
  booking: async (id: unknown, db: Db = defaultDb) => (await db.productionBooking.findUnique({ ...where(id), select: { bookingNumber: true } }))?.bookingNumber ?? "",
  orderLine: async (id: unknown, db: Db = defaultDb) => {
    const l = await db.demandLine.findUnique({ ...where(id), select: { qty: true, fgItem: code } });
    return l ? `${num(l.qty)} of ${l.fgItem.code}` : "";
  },
  /** The bin a count sheet is for. */
  countSheet: async (id: unknown, db: Db = defaultDb) => (await db.stockCount.findUnique({ ...where(id), select: { location: code } }))?.location.code ?? "",
  /** A mould's time on one machine: "MD-001 on M-2". */
  runTime: async (id: unknown, db: Db = defaultDb) => {
    const t = await db.mouldMachine.findUnique({ ...where(id), select: { mould: code, machine: code } });
    return t ? `${t.mould.code} on ${t.machine.code}` : "";
  },
  /** A run on the machine plan: "5,000 of PRD-A01 on M-2", or "Maintenance on M-2". */
  job: async (id: unknown, db: Db = defaultDb) => {
    const r = await db.planSlot.findUnique({ ...where(id), select: { kind: true, qty: true, fgItemId: true, machine: code } });
    if (!r) return "";
    if (r.kind !== "JOB") return `${r.kind === "PM" ? "Maintenance" : "Trial"} on ${r.machine.code}`;
    return `${num(r.qty ?? 0)} of ${await nameOf.item(r.fgItemId, db) || "a part"} on ${r.machine.code}`;
  },
};
