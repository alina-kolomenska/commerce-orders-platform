import { type ReactNode } from 'react';

/** Same sticky band on every page (below the h-12 nav), so the title stays in place when switching pages. */
export function PageHeader({
  title,
  description,
  actions,
  inert,
}: {
  title: string;
  description: ReactNode;
  actions?: ReactNode;
  inert?: boolean;
}) {
  return (
    <header inert={inert} className="sticky top-12 z-30 border-b border-stone-200 bg-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
        <div className="min-w-0">
          <h1 className="text-lg font-semibold tracking-tight">{title}</h1>
          <p className="text-xs text-stone-500">{description}</p>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2 text-xs">{actions}</div>}
      </div>
    </header>
  );
}
