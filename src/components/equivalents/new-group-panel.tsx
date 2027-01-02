"use client";

import { useState } from "react";
import Link from "next/link";
import { createGroupAction } from "@/app/(app)/bom/groups/actions";
import { actionButton } from "@/components/action-button";
import { Form } from "@/components/form";
import { Combobox } from "@/components/ui/combobox";
import { Field, Input } from "@/components/ui/field";
import { GradeItemsField, type PickItem } from "./grade-items-field";
import { PanelBody, PanelFoot, panelForm, Tags } from "./group-panel";
import { orOffline } from "./offline";

const create = orOffline(createGroupAction);

/** A new group: the material it covers, its name, the grades that may stand in, and the values they must meet. */
export function NewGroupForm({ free, items, masters, start }: { /** The material to open with. */ start?: string | null; /** Materials with no group yet. */ free: PickItem[]; items: PickItem[]; masters: boolean }) {
  const first = free.find((i) => i.id === start);
  const [itemId, setItemId] = useState(first?.id ?? ""), [name, setName] = useState(first?.name ?? ""), [named, setNamed] = useState(false), [spec, setSpec] = useState("");
  const item = free.find((i) => i.id === itemId);
  if (free.length === 0) return (
    <PanelBody>
      <p className="text-[15px]">Every resin, masterbatch, insert and packaging material already has a group.{masters ? " Add a new material in Materials first." : " Ask an admin to add a new material first."}</p>
      {masters && <Link href="/masters/items/new" className={actionButton("soft", "self-start")}>Open Materials</Link>}
    </PanelBody>
  );
  return (
    <Form action={create} className={panelForm}>
      <PanelBody>
        <Combobox name="itemId" label="Material" defaultValue={itemId} required placeholder="Choose a material" searchPlaceholder="Search by code or name" emptyText="No material matches."
          options={free.map((i) => ({ value: i.id, label: `${i.code} · ${i.name}` }))}
          onChange={(id) => { setItemId(id); if (!named) setName(free.find((i) => i.id === id)?.name ?? ""); }} />
        <Field label="Group name" required htmlFor="group-name">
          <Input id="group-name" name="name" required aria-label="Group name" value={name} onChange={(e) => { setName(e.target.value); setNamed(e.target.value !== ""); }} placeholder="Such as PC/ABS FR V0" />
        </Field>
        <GradeItemsField items={items} category={item?.category ?? null} exclude={[itemId]} />
        <Field label="Values it must meet" htmlFor="group-spec" hint="Separate them with commas.">
          <Input id="group-spec" name="spec" value={spec} onChange={(e) => setSpec(e.target.value)} placeholder="MFI 10–14, UL94 V0" />
        </Field>
        {spec.trim() && <Tags values={[...new Set(spec.split(",").map((s) => s.trim()).filter(Boolean))]} none="" />}
      </PanelBody>
      <PanelFoot busy="Saving…">Create group</PanelFoot>
    </Form>
  );
}
