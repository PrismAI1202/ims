import { cn } from "./cn";
import { inputClass } from "./input-class";

/** One look for the dropdowns where several (`MultiSelect`) or one (`PickOne`) can be picked: the closed box, and the list it opens. */
export const pickerTrigger = cn(inputClass, "flex h-auto min-h-12 cursor-pointer items-center justify-between gap-2 text-left font-normal md:h-auto md:min-h-10");
export const pickerList = "z-50 max-w-[calc(100vw-2rem)] rounded-[10px] border border-line bg-surface text-ink shadow-md";
