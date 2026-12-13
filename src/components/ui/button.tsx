import { forwardRef } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "danger-outline";
type Size = "md" | "sm" | "icon";

const VARIANT: Record<Variant, string> = {
  primary: "bg-primary text-on-primary hover:bg-primary-hover",
  secondary: "border border-border-strong bg-surface text-ink hover:bg-surface-sunken",
  ghost: "bg-transparent text-primary-ink hover:bg-primary-soft",
  danger: "bg-danger text-on-danger hover:opacity-90",
  "danger-outline": "border border-danger-ink bg-surface text-danger-ink hover:bg-danger-bg",
};
const SIZE: Record<Size, string> = {
  md: "h-12 px-5 text-base md:h-10 md:px-4 md:text-[15px]",
  sm: "h-10 px-3.5 text-[15px] md:h-9",
  icon: "size-12 p-0 md:size-10",
};

export function buttonClass({ variant = "primary", size = "md", block = false }: { variant?: Variant; size?: Size; block?: boolean }) {
  return cn(
    "inline-flex max-w-full cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-semibold",
    "disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-sunken disabled:text-ink-3",
    VARIANT[variant], SIZE[size], block && "w-full",
  );
}

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant; size?: Size; block?: boolean; loading?: boolean; loadingLabel?: string;
};

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, size, block, loading = false, loadingLabel, className, children, type = "button", disabled, ...rest }, ref,
) {
  return (
    <button ref={ref} type={type} disabled={disabled || loading} aria-busy={loading || undefined}
      className={cn(buttonClass({ variant, size, block }), className)} {...rest}>
      {loading && <span aria-hidden className="size-[18px] animate-spin rounded-full border-2 border-current border-r-transparent" />}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
});
