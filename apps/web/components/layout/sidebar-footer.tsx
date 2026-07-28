'use client';

import Link from 'next/link';
import { CaretRightIcon } from '@phosphor-icons/react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';
import type { SidebarUser } from '@/types/navigation';

interface SidebarFooterProps {
  user: SidebarUser;
}

export function SidebarFooter({ user }: SidebarFooterProps) {
  return (
    <div className="border-sidebar-border mt-auto shrink-0 border-t px-2 py-2">
      <div className="flex items-center gap-0.5">
        <Link
          href="/customize"
          className={cn(
            'group flex min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 py-1.5',
            'text-sidebar-foreground transition-colors duration-150',
            'hover:bg-sidebar-accent/80',
            'active:bg-sidebar-accent',
            'focus-visible:ring-sidebar-ring focus-visible:outline-none focus-visible:ring-2',
          )}
          aria-label="Configure Vora"
        >
          <Avatar className="size-7 shrink-0 rounded-full">
            <AvatarFallback className="rounded-full bg-violet-600 text-[11px] font-medium text-white">
              {user.avatarFallback}
            </AvatarFallback>
          </Avatar>

          <p className="min-w-0 flex-1 truncate text-[13px] font-medium tracking-tight">
            {user.name}
          </p>

          <CaretRightIcon
            className={cn(
              'text-muted-foreground size-3.5 shrink-0 opacity-0 transition-[opacity,transform] duration-150',
              'group-hover:translate-x-0.5 group-hover:opacity-70',
              'group-focus-visible:opacity-70',
              'motion-reduce:transition-none motion-reduce:group-hover:translate-x-0',
            )}
            weight="bold"
            aria-hidden
          />
        </Link>
      </div>
    </div>
  );
}
