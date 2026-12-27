const Block = ({ className }: { className: string }) => <div className={`animate-pulse rounded-[10px] bg-line motion-reduce:animate-none ${className}`} />;

/** Grey shapes in the places the answer will take, so nothing jumps when it arrives. */
export function TraceLoading() {
  return (
    <div className="print:hidden">
      <p role="status" className="sr-only">Loading the trace</p>
      <div aria-hidden className="flex flex-col gap-6 lg:gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-2.5"><Block className="h-8 w-72 max-w-full lg:h-10" /><Block className="h-5 w-96 max-w-full" /></div>
          <Block className="h-12 w-full md:h-11 md:w-64" />
        </div>
        <div className="flex flex-col gap-2.5"><Block className="h-3 w-full" /><Block className="h-6 w-80 max-w-full" /></div>
        <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)]"><Block className="h-12 lg:h-[calc(100dvh-26rem)] lg:min-h-64" /><Block className="h-80 lg:h-[calc(100dvh-26rem)]" /></div>
      </div>
    </div>
  );
}
