"use client";

import { useId } from "react";
import { Checkbox as CheckboxP, RadioGroup as RadioP, Switch as SwitchP } from "radix-ui";
import { Check } from "lucide-react";
import { cn } from "./cn";

const row = "flex min-h-12 w-full cursor-pointer items-center gap-3 text-base text-ink md:min-h-10";

export function Checkbox({ name, label, defaultChecked, value = "on", disabled }: {
  name: string; label: React.ReactNode; defaultChecked?: boolean; value?: string; disabled?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className={row}>
      <CheckboxP.Root id={id} name={name} value={value} defaultChecked={defaultChecked} disabled={disabled}
        className="flex size-[22px] flex-none items-center justify-center rounded-md border-2 border-border-strong bg-surface text-on-primary data-[state=checked]:border-primary data-[state=checked]:bg-primary">
        <CheckboxP.Indicator><Check size={16} strokeWidth={3} aria-hidden /></CheckboxP.Indicator>
      </CheckboxP.Root>
      <span>{label}</span>
    </label>
  );
}

export function RadioGroup({ name, label, options, defaultValue, disabled }: {
  name: string; label: string; options: { value: string; label: React.ReactNode; hint?: React.ReactNode }[]; defaultValue?: string; disabled?: boolean;
}) {
  const base = useId();
  return (
    <RadioP.Root name={name} defaultValue={defaultValue} disabled={disabled} aria-label={label} className="flex flex-col">
      {options.map((o) => {
        const id = `${base}-${o.value}`;
        return (
          <label key={o.value} htmlFor={id} className={row}>
            <RadioP.Item id={id} value={o.value}
              className="flex size-[22px] flex-none items-center justify-center rounded-full border-2 border-border-strong bg-surface data-[state=checked]:border-primary">
              <RadioP.Indicator className="size-2.5 rounded-full bg-primary" />
            </RadioP.Item>
            <span className="flex flex-col">{o.label}{o.hint && <span className="text-sm text-ink-3">{o.hint}</span>}</span>
          </label>
        );
      })}
    </RadioP.Root>
  );
}

export function Switch({ name, label, defaultChecked, disabled }: { name: string; label: React.ReactNode; defaultChecked?: boolean; disabled?: boolean }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cn(row, "justify-between")}>
      <span>{label}</span>
      <SwitchP.Root id={id} name={name} defaultChecked={defaultChecked} disabled={disabled}
        className="relative h-[26px] w-11 flex-none rounded-full bg-border-strong data-[state=checked]:bg-primary">
        <SwitchP.Thumb className="block size-5 translate-x-[3px] rounded-full bg-surface transition-transform data-[state=checked]:translate-x-[21px] data-[state=checked]:bg-on-primary" />
      </SwitchP.Root>
    </label>
  );
}

const TONE_ON = {
  ok: "peer-checked:border-ok-ink peer-checked:bg-ok-bg peer-checked:text-ok-ink",
  warn: "peer-checked:border-warn-ink peer-checked:bg-warn-bg peer-checked:text-warn-ink",
  danger: "peer-checked:border-danger-ink peer-checked:bg-danger-bg peer-checked:text-danger-ink",
  info: "peer-checked:border-primary peer-checked:bg-primary-soft peer-checked:text-ink",
} as const;

/** Big cards for the 2–4 way decision a screen exists for (QC: Accept / Accept part / Return). Native radios underneath. */
export function OptionCards({ name, label, options, defaultValue, required }: {
  name: string; label: string; defaultValue?: string; required?: boolean;
  options: { value: string; label: React.ReactNode; hint?: React.ReactNode; tone?: keyof typeof TONE_ON; icon?: React.ReactNode }[];
}) {
  return (
    <fieldset className="min-w-0">
      <legend className="sr-only">{label}</legend>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
        {options.map((o) => (
          <label key={o.value} className="relative min-w-0 cursor-pointer">
            <input type="radio" name={name} value={o.value} defaultChecked={defaultValue === o.value} required={required} className="peer sr-only" />
            <span className={cn(
              "flex min-h-16 items-center gap-3 rounded-[10px] border-2 border-line bg-surface p-3 font-semibold text-ink sm:min-h-22 sm:flex-col sm:justify-center sm:text-center",
              "peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus",
              TONE_ON[o.tone ?? "info"])}>
              {o.icon}
              <span className="flex flex-col">{o.label}{o.hint && <span className="text-sm font-normal opacity-90">{o.hint}</span>}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
