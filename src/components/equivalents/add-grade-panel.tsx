"use client";

import { useRef, useState } from "react";
import { FileText } from "lucide-react";
import { addFromMastersAction, addGradeAction } from "@/app/(app)/bom/groups/actions";
import { ActionButton } from "@/components/action-button";
import { Form } from "@/components/form";
import { cn } from "@/components/ui/cn";
import { Combobox } from "@/components/ui/combobox";
import { Field, Input, inputClass } from "@/components/ui/field";
import { fileSize, MAX_UPLOAD_BYTES, MAX_UPLOAD_MB, UPLOAD_ACCEPT, UPLOAD_HINT, uploadProblem } from "@/lib/uploads";
import { GradeItemsField, type PickItem } from "./grade-items-field";
import { PanelBody, PanelFoot, panelForm, RadioCard } from "./group-panel";
import { orOffline } from "./offline";

const fromMasters = orOffline(addFromMastersAction), bySupplier = orOffline(addGradeAction);

/** A document for QA. Checked the moment it is picked; once picked, its name shows with Remove. */
function DocField({ name, label, required }: { name: string; label: string; required?: boolean }) {
  const input = useRef<HTMLInputElement>(null), [file, setFile] = useState<File | null>(null), [problem, setProblem] = useState<string | null>(null);
  const clear = () => { if (input.current) input.current.value = ""; setFile(null); };
  return (
    <Field label={label} required={required} htmlFor={`doc-${name}`} hint={UPLOAD_HINT} error={problem}>
      <input ref={input} id={`doc-${name}`} name={name} type="file" accept={UPLOAD_ACCEPT} required={required} aria-label={label} className={cn(inputClass, "h-auto py-2.5 md:h-auto", file && "sr-only")}
        onChange={(e) => {
          const f = e.target.files?.[0];
          const why = !f ? null : f.size > MAX_UPLOAD_BYTES ? `${f.name} is ${fileSize(f.size)}. The limit is ${MAX_UPLOAD_MB} MB: scan it at a lower resolution.` : uploadProblem(f);
          setProblem(why);
          if (!f || why) clear(); else setFile(f);
        }} />
      {file && (
        <span className="flex min-h-11 items-center gap-2 rounded-[10px] border border-line px-3 text-[15px]">
          <FileText size={18} aria-hidden className="flex-none text-ink-3" /><span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{file.name}</span>
          <ActionButton level="text" className="-mr-2" aria-label={`Remove ${file.name}`} onClick={() => { clear(); input.current?.focus(); }}>Remove</ActionButton>
        </span>
      )}
    </Field>
  );
}

/** Another grade for the group: a material kept in Materials, or a supplier's own name for the same material. Both forms stay, so switching loses nothing. */
export function AddGradeForm({ groupId, itemCode, items, category, exclude, suppliers }: {
  groupId: string; itemCode: string; items: PickItem[]; category: string; exclude: string[]; suppliers: { id: string; name: string }[];
}) {
  const [own, setOwn] = useState(false);
  return (
    <>
      <div role="radiogroup" aria-labelledby="grade-way" className="flex flex-col gap-2 px-5 pt-5">
        <p id="grade-way" className="text-sm font-medium text-ink-2">Where does it come from?</p>
        <RadioCard name="way" value="masters" checked={!own} onPick={() => setOwn(false)} title="From Materials" text="A material you already keep" />
        <RadioCard name="way" value="supplier" checked={own} onPick={() => setOwn(true)} title="A supplier's own grade" text={`${itemCode} under another name`} />
      </div>
      <div inert={own} className={own ? "hidden" : "flex flex-1 flex-col"}>
        <Form action={fromMasters} className={panelForm}>
          <input type="hidden" name="groupId" value={groupId} />
          <PanelBody>
            <GradeItemsField items={items} category={category} exclude={exclude} />
            <p className="text-sm text-ink-2">The cheapest supplier on file is used. Materials holds the details, so no datasheet is asked for.</p>
          </PanelBody>
          <PanelFoot busy="Sending…">Send to QA</PanelFoot>
        </Form>
      </div>
      <div inert={!own} className={own ? "flex flex-1 flex-col" : "hidden"}>
        <Form action={bySupplier} className={panelForm}>
          <input type="hidden" name="groupId" value={groupId} />
          <PanelBody>
            <Field label="Supplier's grade name" required htmlFor="grade-name"><Input id="grade-name" name="gradeName" required aria-label="Supplier's grade name" placeholder="Such as HP-500N" /></Field>
            <Combobox name="supplierId" label="Supplier" required placeholder="Choose a supplier" searchPlaceholder="Search suppliers" emptyText="No supplier matches." options={suppliers.map((s) => ({ value: s.id, label: s.name }))} />
            <DocField name="datasheet" label="Datasheet" required />
            <DocField name="trial" label="Trial report (optional)" />
            <Field label="Delivery time in days (optional)" htmlFor="grade-days" hint="Leave empty to use the supplier's usual time."><Input id="grade-days" name="leadTimeDays" type="number" inputMode="numeric" min="0" step="1" aria-label="Delivery time in days" /></Field>
          </PanelBody>
          <PanelFoot busy="Sending…">Send to QA</PanelFoot>
        </Form>
      </div>
    </>
  );
}
