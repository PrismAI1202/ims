"use client";

import { useState } from "react";
import { Inbox, Move, Printer, Truck, Box } from "lucide-react";
import {
  Alert, ApprovalCard, Button, Checkbox, Chips, Combobox, DataTable, DatePicker, Dialog, Drawer, EmptyState, Field, History, Input,
  InputGroup, LabelPreview, LotCard, Money, OptionCards, PageHeader, PhotoUpload, PrintSheet, ProgressBar, RadioGroup, ScanInput, Select,
  ShiftPicker, Skeleton, StatTile, StatusBadge, Stepper, Steps, Switch, Tabs, TaskCard, Textarea, ThemeSwitch, Toast, type Column,
} from "@/components/ui/index";

const LONG = "Polypropylene grey granules H110MA from Shree Polymers Private Limited, 25 kg bags";
type Lot = { id: string; lot: string; material: string; qty: string; bin: string; tone: "ok" | "warn" | "danger"; status: string };
const LOTS: Lot[] = [
  { id: "1", lot: "RM-2412-0087", material: LONG, qty: "1,500 kg", bin: "RM · A-03", tone: "warn", status: "Waiting QC" },
  { id: "2", lot: "RM-2412-0086", material: "ABS natural", qty: "750 kg", bin: "RM · B-11", tone: "ok", status: "Passed" },
  { id: "3", lot: "RM-2412-0081", material: "Brass insert M4", qty: "12,000 pcs", bin: "RM · C-02", tone: "danger", status: "Rejected" },
];
const COLS: Column<Lot>[] = [
  { key: "lot", header: "Lot no.", cell: (r) => r.lot, mono: true, card: "code" },
  { key: "material", header: "Material", cell: (r) => r.material, card: "title" },
  { key: "qty", header: "Qty", cell: (r) => r.qty, align: "right", card: "meta" },
  { key: "bin", header: "Store · Bin", cell: (r) => r.bin, card: "meta" },
  { key: "status", header: "Status", cell: (r) => <StatusBadge tone={r.tone}>{r.status}</StatusBadge>, card: "badge" },
];
const STORES = [{ value: "RM", label: "RM store", hint: "Raw material · 14 bins" }, { value: "REGRIND", label: "Regrind store" },
  { value: "WIP", label: "WIP store" }, { value: "FG", label: "FG store with a deliberately long name for the phone check" }];
const MATERIALS = [{ value: "m1", label: LONG, hint: "RM-PP-0012 · 1,240 kg" }, { value: "m2", label: "ABS natural", hint: "RM-ABS-0004 · 750 kg" },
  { value: "m3", label: "PP black masterbatch", hint: "RM-MB-0031 · 60 kg" }];

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return <section id={id} className="flex flex-col gap-3"><h2 className="text-xl font-semibold">{title}</h2>{children}</section>;
}

export function Gallery() {
  const [dialog, setDialog] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [toast, setToast] = useState(false);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-10">
      <PageHeader crumbs={[{ href: "/dashboard", label: "Home" }]} title="UI components" subtitle="Every part of the app, with sample data"
        actions={<ThemeSwitch />} />

      <Section id="buttons" title="Buttons">
        <div className="flex flex-wrap gap-2">
          <Button>Accept lot</Button><Button variant="secondary">Save draft</Button><Button variant="ghost">Cancel</Button>
          <Button variant="danger">Reject 500 pcs</Button><Button variant="danger-outline">Put on hold</Button>
          <Button loading loadingLabel="Saving…">Accept lot</Button><Button disabled>Accept lot</Button>
        </div>
        <Button block>Confirm and move 1,500 kg</Button>
      </Section>

      <Section id="forms" title="Forms">
        <form className="grid gap-4 md:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
          <Field label="Supplier invoice no." required hint="As printed on the bill" htmlFor="inv"><Input id="inv" name="inv" placeholder="SP/24-25/1187" /></Field>
          <Field label="Quantity received" required hint="PO balance: 2,000 kg"><InputGroup suffix="kg"><Input name="qty" aria-label="Quantity received" defaultValue="1500" /></InputGroup></Field>
          <Field label="Bags counted" error="62 × 25 kg = 1,550 kg, not 1,500 kg" htmlFor="bags"><Input id="bags" name="bags" defaultValue="62" invalid /></Field>
          <Field label="Good pieces"><Stepper name="good" label="Good pieces" defaultValue={480} /></Field>
          <Select name="store" label="Move to store" options={STORES} placeholder="Pick a store" />
          <Combobox name="material" label="Material" options={MATERIALS} recent={["m2"]} placeholder="Pick a material" searchPlaceholder="Type name or code" emptyText="No material matches" />
          <DatePicker name="day" label="Received on" placeholder="Pick a day" quick={[{ label: "Today", days: 0 }, { label: "Yesterday", days: -1 }]} />
          <ShiftPicker name="shift" label="Shift" defaultValue="B" shifts={[{ value: "A", label: "A", hint: "6 am – 2 pm" }, { value: "B", label: "B", hint: "2 pm – 10 pm" }, { value: "C", label: "C", hint: "10 pm – 6 am" }]} />
          <div><Checkbox name="sealed" label="Bags sealed and dry" defaultChecked /><Switch name="print" label="Print label after saving" defaultChecked /></div>
          <RadioGroup name="dest" label="Send to" defaultValue="RM" options={[{ value: "RM", label: "RM store" }, { value: "QC", label: "QC hold area" }]} />
          <div className="md:col-span-2"><OptionCards name="result" label="QC result" options={[
            { value: "ACCEPT", label: "Accept", hint: "All 1,500 kg", tone: "ok" }, { value: "PART", label: "Accept part", hint: "Split the lot", tone: "warn" },
            { value: "RETURN", label: "Return", hint: "All to supplier", tone: "danger" }]} /></div>
          <Field label="Remarks" htmlFor="rem" className="md:col-span-2"><Textarea id="rem" name="remarks" placeholder="Torn bags, wet packing, anything QC should know" /></Field>
          <div className="md:col-span-2"><PhotoUpload name="photos" label="Photos of the defect" hint="Shrunk on the phone before upload" takeLabel="Take photo" removeLabel="Remove photo" /></div>
        </form>
      </Section>

      <Section id="table" title="Data table">
        <DataTable caption="Lots" rows={LOTS} rowId={(r) => r.id} columns={COLS} selectable onOpen={() => setDrawer(true)}
          labels={{ selected: (n) => `${n} selected`, clear: "Clear", selectAll: "Select all", selectRow: (id) => `Select lot ${id}` }}
          bulk={[{ label: "Move", icon: <Move size={16} />, onRun: () => setToast(true), primary: true }, { label: "Print labels", icon: <Printer size={16} />, onRun: () => {} }]}
          toolbar={<Chips label="Store" items={[{ href: "#table", label: "RM store", active: true }, { href: "#table", label: "FG store", active: false }]} />} />
      </Section>

      <Section id="status" title="Status and feedback">
        <div className="flex flex-wrap gap-2">
          <StatusBadge tone="ok">Passed</StatusBadge><StatusBadge tone="warn">Waiting QC</StatusBadge><StatusBadge tone="danger">Rejected</StatusBadge>
          <StatusBadge tone="info">In transit</StatusBadge><StatusBadge tone="neutral">Draft</StatusBadge>
        </div>
        <Alert tone="warn" title="PP grey granules below reorder point" action="Raise PR">620 kg left, reorder at 1,000 kg.</Alert>
        <Alert tone="danger" title="This lot is already issued">RM-2412-0075 went to M-04 at 10:42. Scan another lot.</Alert>
        <EmptyState icon={Inbox} title="Nothing waiting for you">New GRNs for QC will show up here.</EmptyState>
        <div className="flex flex-col gap-2"><Skeleton className="h-5 w-3/5" /><Skeleton className="h-12 w-full" /></div>
        <Button variant="secondary" onClick={() => setToast(true)}>Show a toast</Button>
        {toast && <Toast message="Moved 1,500 kg to RM › A-03" action={{ label: "Undo", onClick: () => setToast(false) }} onDone={() => setToast(false)} />}
      </Section>

      <Section id="data" title="Numbers">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(min(150px,100%),1fr))] gap-3">
          <StatTile label="Machines running" value="9" unit="of 12" note="2 stopped" noteTone="danger" />
          <StatTile label="Today's output" value="18,240" unit="pcs" progress={{ value: 18240, max: 24000 }} note="76% of plan" />
          <StatTile label="Lot value" value={<Money amount={124500} canSee />} />
          <StatTile label="Lot value" value={<Money amount={124500} canSee={false} />} />
        </div>
        <ProgressBar value={18} max={24} label="Boxes loaded" />
        <History items={[{ id: "1", title: "Moved to RM › A-03", when: "13 Dec, 10:42", who: "Suresh (Store)", tone: "ok" },
          { id: "2", title: "QC passed", when: "13 Dec, 10:15", who: "Anita (QC)", tone: "ok" }, { id: "3", title: "GRN-1043 created", when: "13 Dec, 09:20", who: "Suresh (Store)" }]} />
      </Section>

      <Section id="nav" title="Navigation">
        <Tabs variant="segmented" label="My work" items={[{ href: "#nav", label: "To do", active: true, count: 6 }, { href: "#nav", label: "Waiting", active: false, count: 3 }, { href: "#nav", label: "Done", active: false }]} />
        <Tabs variant="underline" label="Stores" items={[{ href: "#nav", label: "Lots", active: true }, { href: "#nav", label: "Bins", active: false }, { href: "#nav", label: "Counts", active: false, count: 2 }]} />
        <Steps label="Receive" steps={[{ label: "Truck", state: "done" }, { label: "Weigh", state: "done" }, { label: "Count bags", state: "now" }, { label: "Label", state: "todo" }]} />
      </Section>

      <Section id="cards" title="Work cards">
        <TaskCard icon={Truck} title={`Unload truck MH 04 KX 2291 · ${LONG}`} meta={["Shree Polymers", "PO-2412-031"]} urgency={{ tone: "danger", label: "Waiting 35 min" }} action={{ href: "#cards", label: "Start unloading", primary: true }} />
        <TaskCard icon={Box} title="Put away 2 lots after QC" meta={["RM-2412-0086", "+1 more"]} urgency={{ tone: "warn", label: "Due by 6 pm" }} href="#cards" />
        <ApprovalCard kind="Debit note · needs your approval" title="Return 12,000 brass inserts to Mehta Metals"
          facts={[{ label: "Value", value: <Money amount={48600} canSee /> }, { label: "Lot", value: "RM-2412-0081" }, { label: "Raised by", value: "Anita (QC)" }]}
          reason="Thread depth out of tolerance on 3 of 5 samples. 2 photos attached." limitNote="Within your limit of ₹ 1,00,000" urgency={{ tone: "warn", label: "2 h left" }}
          sendBack={<Button variant="danger-outline" onClick={() => setDialog(true)}>Send back</Button>} approve={<Button>Approve</Button>} />
        <LotCard lot="RM-2412-0087" name={LONG} source="GRN-1043 · 12 Dec" qty="1,500" unit="kg" location="RM store › A-03"
          status={{ tone: "ok", label: "Passed QC" }} hint={{ tone: "info", label: "Use first (FIFO)" }}
          journey={[{ label: "Gate", state: "done" }, { label: "IQC", state: "done" }, { label: "RM store", state: "now" }, { label: "Issued", state: "todo" }]}
          actions={<><Button variant="secondary">History</Button><Button>Move</Button></>} />
      </Section>

      <Section id="labels" title="Labels and scanning">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(260px,100%),1fr))] gap-6">
          <LabelPreview kind="lot" code="RM-2412-0087" name="PP grey granules H110MA" facts={[{ label: "Qty", value: "1,500 kg · 60 bags" }, { label: "GRN", value: "GRN-1043" }]} band={{ text: "QC PASSED", right: "USE BY 13 JUN 27" }} />
          <LabelPreview kind="hold" code="RM-2412-0081" name="Brass insert M4" facts={[{ label: "Qty", value: "12,000 pcs" }]} band={{ text: "ON HOLD · DO NOT USE", outline: true }} />
          <LabelPreview kind="bin" code="RM-A-03" name="RM store · Rack A · Level 3" facts={[{ label: "Plant", value: "Bhiwadi 1" }]} />
        </div>
        <form onSubmit={(e) => e.preventDefault()} className="grid gap-6 md:grid-cols-2">
          <PrintSheet printers={[{ id: "p1", name: "Store printer", where: "near gate", online: true }, { id: "p2", name: "QC printer", where: "QC lab", online: false, offlineSince: "09:10" }]}
            copies={{ name: "copies", defaultValue: 2, hint: "1 per 30 bags" }} pdf={{ label: "PDF on A4", hint: "For any office printer · 8 per sheet" }}
            reprint={{ lastPrinted: "Last printed 13 Dec 09:24 by Suresh", reasons: [{ value: "TORN", label: "Torn / wet" }, { value: "LOST", label: "Lost" }, { value: "WRONG", label: "Wrong" }] }}
            labels={{ printer: "Printer", copies: "Copies", ready: "Ready", offline: "Offline since", reason: "Why reprint?", less: "Less", more: "More" }} />
          <ScanInput name="lot" label="Lot number" placeholder="RM-…" findLabel="Find" scanTitle="Scan lot tag" scanHint="Hold the QR inside the frame" orTypeLabel="or type the number"
            result={{ tone: "ok", title: "RM-2412-0087", detail: "PP grey granules · 1,500 kg · RM › A-03" }} />
        </form>
      </Section>

      <Dialog open={dialog} onOpenChange={setDialog} title="Send back to Anita?" description="She will be told and can raise it again."
        actions={<><Button variant="secondary" onClick={() => setDialog(false)}>Cancel</Button><Button variant="danger" onClick={() => setDialog(false)}>Send back</Button></>} />
      <Drawer open={drawer} onOpenChange={setDrawer} overline="Lot" title="RM-2412-0087" footer={<Button onClick={() => setDrawer(false)}>Move</Button>}>
        <History items={[{ id: "1", title: "Moved to RM › A-03", when: "13 Dec, 10:42", who: "Suresh", tone: "ok" }]} />
      </Drawer>
    </div>
  );
}
