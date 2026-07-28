'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cn } from '@/lib/utils';
import type { SidebarPrimaryNavItem } from '@/types/navigation';

interface SidebarPrimaryNavProps {
  items: SidebarPrimaryNavItem[];
}

export function SidebarPrimaryNav({ items }: SidebarPrimaryNavProps) {
  const pathname = usePathname();

  return (
    <nav className="flex flex-col gap-0.5 px-3">
      {items.map((item) => {
        const isActive =
          pathname === item.href || (item.href !== '/' && pathname.startsWith(`${item.href}/`));

        return (
          <Link
            key={item.id}
            href={item.href}
            className={cn(
              'flex h-8 items-center gap-2.5 rounded-lg px-2 text-[13px] leading-none transition-colors',
              'hover:bg-sidebar-accent hover:text-sidebar-accent-foreground',
              isActive && 'bg-sidebar-accent text-sidebar-accent-foreground font-medium',
            )}
          >
            <item.icon className="size-4 shrink-0" />
            <span className="truncate">{item.title}</span>
          </Link>
        );
      })}
    </nav>
  );
}
