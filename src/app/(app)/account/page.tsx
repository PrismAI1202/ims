import { Form } from "@/components/form";
import { requireUser, runAction } from "@/server/auth/guard";
import { changeOwnPassword } from "@/server/services/users";
import { DomainError } from "@/server/services/inventory";
import { btnCls, Flash, inputCls } from "@/components/flash";
import { PushToggle } from "@/components/push-toggle";
import { SyncPanel } from "@/components/sync-view";
import { Card, PageHeader } from "@/components/ui";
import { ThemeSwitch } from "@/components/ui/theme";

export const instant = false;

async function change(formData: FormData) {
  "use server";
  const user = await requireUser(); // any signed-in role
  return runAction("/account", "Password changed.", async () => {
    const next = String(formData.get("next") || "");
    if (next !== String(formData.get("confirm") || "")) throw new DomainError("The new passwords don't match.", ["next", "confirm"]);
    await changeOwnPassword(user.id, String(formData.get("current") || ""), next);
  });
}

export default async function AccountPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  const user = await requireUser();
  const { error, ok } = await searchParams;
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="THIS DEVICE" title="My account" subtitle={`${user.name} · ${user.email}`} />
      <Flash error={error} ok={ok} />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <Card>
            <section className="flex flex-col gap-2"><h2 className="text-[17px] font-semibold">Theme</h2><ThemeSwitch /></section>
          </Card>
          <SyncPanel />
          <Card><PushToggle /></Card>
        </div>
        <Card>
          <Form action={change} className="space-y-3">
            <h2 className="font-display text-base font-bold">Change password</h2>
            <label className="block text-[13px]">Current password<input name="current" type="password" required autoComplete="current-password" className={inputCls} /></label>
            <label className="block text-[13px]">New password (at least 8 characters)<input name="next" type="password" required minLength={8} autoComplete="new-password" className={inputCls} /></label>
            <label className="block text-[13px]">Confirm new password<input name="confirm" type="password" required autoComplete="new-password" className={inputCls} /></label>
            <button className={`${btnCls} w-full`}>Change password</button>
          </Form>
        </Card>
      </div>
    </div>
  );
}
