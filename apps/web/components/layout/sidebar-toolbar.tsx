'use client';

import { CaretLeftIcon, CaretRightIcon, SidebarIcon } from '@phosphor-icons/react';
import { useRouter } from 'next/navigation';

import { cn } from '@/lib/utils';

interface SidebarToolbarProps {
  onToggle: () => void;
  pinned?: boolean;
}

const navIconClass = 'size-3.5 shrink-0';

const navButtonClass = cn(
  'inline-flex size-6 shrink-0 items-center justify-center rounded-md',
  'text-muted-foreground/75 transition-colors',
  'hover:bg-sidebar-accent hover:text-sidebar-foreground',
  'focus-visible:ring-sidebar-ring focus-visible:ring-1 focus-visible:outline-none',
);

const utilityIconClass = 'size-4 shrink-0';

const utilityButtonClass = cn(
  'inline-flex size-7 shrink-0 items-center justify-center rounded-md',
  'text-muted-foreground/80 transition-colors',
  'hover:bg-sidebar-accent hover:text-sidebar-foreground',
  'focus-visible:ring-sidebar-ring focus-visible:ring-1 focus-visible:outline-none',
);

export function SidebarToolbar({ onToggle, pinned = false }: SidebarToolbarProps) {
  const router = useRouter();
  return (
    <header className="flex h-10 shrink-0 items-center justify-between px-3 pb-2 pt-1.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <span className="text-sidebar-foreground text-[13px] font-medium leading-none tracking-tight">
          Vora
        </span>

        <div className="flex items-center gap-px">
          <button
            type="button"
            className={navButtonClass}
            aria-label="Go back"
            onClick={() => router.back()}
          >
            <CaretLeftIcon className={navIconClass} weight="regular" />
          </button>
          <button
            type="button"
            className={navButtonClass}
            aria-label="Go forward"
            onClick={() => router.forward()}
          >
            <CaretRightIcon className={navIconClass} weight="regular" />
          </button>
        </div>
      </div>

      <div className="flex items-center gap-0.5">
        <button
          type="button"
          className={utilityButtonClass}
          onClick={onToggle}
          aria-label={pinned ? 'Close sidebar' : 'Pin sidebar open'}
          aria-pressed={pinned}
          title={pinned ? 'Close sidebar (hover to reopen)' : 'Pin sidebar open'}
        >
          <SidebarIcon className={utilityIconClass} weight="regular" />
        </button>
      </div>
    </header>
  );
}
