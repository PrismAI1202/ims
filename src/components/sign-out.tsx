import { LogOut } from "lucide-react";
import { signOut } from "@/auth";

/** Sign out, shown inside the account menu of the app frame. */
export function SignOutButton({ label = "Sign out" }: { label?: string }) {
  return (
    <form action={async () => { "use server"; await signOut({ redirectTo: "/login" }); }}>
      <button className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left font-medium text-danger-ink hover:bg-danger-bg">
        <LogOut size={18} aria-hidden /> {label}
      </button>
    </form>
  );
}
