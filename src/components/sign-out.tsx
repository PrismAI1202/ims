import { LogOut } from "lucide-react";
import { signOut } from "@/auth";

/** Signs out; the app frame's account menu posts to it. */
export async function signOutAction() {
  "use server";
  await signOut({ redirectTo: "/login" });
}

/** Sign-out pill for the dark header of the offline scan screens (/scan). The app frame uses its account menu instead. */
export function SignOutButton({ label = "Sign out" }: { label?: string }) {
  return (
    <form action={signOutAction}>
      <button className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-[10px] bg-on-shell px-3 text-[13px] font-semibold text-ink">
        <LogOut size={15} aria-hidden /> {label}
      </button>
    </form>
  );
}
