import { Skeleton } from "@/components/ui/status";

// Shown at once when somebody opens a screen, until its data arrives. The top bar and menu stay as they are.
// Changing a tab or filter on the same screen keeps that screen up instead, so nothing typed on it is lost.
export default function Loading() {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">Loading…</span>
      <div className="space-y-2">
        <Skeleton className="bg-line h-4 w-40" />
        <Skeleton className="bg-line h-8 w-64 max-w-full" />
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="bg-line h-20" />)}
      </div>
      <div className="space-y-2">
        {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="bg-line h-12" />)}
      </div>
    </div>
  );
}
