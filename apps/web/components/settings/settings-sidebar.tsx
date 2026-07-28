'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CaretLeftIcon, ListIcon, XIcon } from '@phosphor-icons/react';
import { useState } from 'react';

import { settingsNavItems } from '@/data/mock/settings';
import { cn } from '@/lib/utils';

function SettingsNavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();

  return (
    <nav className="flex flex-col gap-0.5">
      {settingsNavItems.map((item) => {
        const isActive = pathname === item.href || pathname.startsWith(`${item.href}/`);

        return (
          <Link
            key={item.id}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              'flex h-8 items-center gap-2.5 rounded-lg px-2 text-[13px] leading-none transition-colors',
              'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              isActive && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
            )}
          >
            <item.icon className="size-4 shrink-0 opacity-80" weight="regular" />
            <span className="truncate">{item.title}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function SettingsSidebar() {
  return (
    <aside className="bg-sidebar text-sidebar-foreground border-sidebar-border flex h-full w-full flex-col border-r">
      <div className="px-3 pb-2 pt-4">
        <Link
          href="/"
          className={cn(
            'text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
            'inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-[13px] transition-colors',
          )}
        >
          <CaretLeftIcon className="size-3.5" weight="bold" />
          Back to app
        </Link>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4">
        <SettingsNavLinks />
      </div>
    </aside>
  );
}

export function SettingsMobileNav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const activeItem = settingsNavItems.find(
    (item) => pathname === item.href || pathname.startsWith(`${item.href}/`),
  );

  return (
    <div className="border-border bg-sidebar sticky top-0 z-20 border-b md:hidden">
      <div className="flex h-12 items-center justify-between gap-3 px-4">
        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          className="hover:bg-sidebar-accent inline-flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] transition-colors"
          aria-expanded={open}
          aria-label="Toggle settings navigation"
        >
          {open ? <XIcon className="size-4" /> : <ListIcon className="size-4" />}
          <span>{activeItem?.title ?? 'Settings'}</span>
        </button>

        <Link
          href="/"
          className="text-muted-foreground hover:text-foreground text-[13px] transition-colors"
        >
          Back to app
        </Link>
      </div>

      {open ? (
        <div className="border-border max-h-[70vh] overflow-y-auto border-t px-3 py-2">
          <SettingsNavLinks onNavigate={() => setOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}
