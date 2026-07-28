'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  CaretDownIcon,
  CaretRightIcon,
  FolderIcon,
  PlusIcon,
  TargetIcon,
} from '@phosphor-icons/react';

import { cn } from '@/lib/utils';
import type { SidebarProjectFolder } from '@/types/navigation';

interface SidebarProjectsTreeProps {
  folders: SidebarProjectFolder[];
  onTitleChange?: (taskId: string, title: string) => void;
  onAddProject?: () => void;
}

const sectionActionClass = cn(
  'inline-flex size-7 shrink-0 items-center justify-center rounded-md',
  'text-muted-foreground/80 transition-colors',
  'hover:bg-sidebar-accent hover:text-sidebar-foreground',
  'focus-visible:ring-sidebar-ring focus-visible:ring-1 focus-visible:outline-none',
);

export function SidebarProjectsTree({
  folders,
  onTitleChange,
  onAddProject,
}: SidebarProjectsTreeProps) {
  const pathname = usePathname();
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(folders.map((folder) => [folder.id, folder.defaultOpen ?? false])),
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const toggleFolder = (folderId: string, defaultOpen = false) => {
    setOpenFolders((current) => ({
      ...current,
      [folderId]: !(current[folderId] ?? defaultOpen),
    }));
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col px-3">
      <div className="mb-2 mt-3 flex h-8 shrink-0 items-center justify-between gap-2 px-2">
        <h2 className="text-muted-foreground min-w-0 truncate text-xs font-medium leading-none">
          Projects
        </h2>
        <button
          type="button"
          className={sectionActionClass}
          aria-label="Add repository"
          title="Add repository"
          onClick={onAddProject}
        >
          <PlusIcon className="size-4 shrink-0" weight="bold" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto pb-2">
        {folders.map((folder) => {
          const isOpen = openFolders[folder.id] ?? folder.defaultOpen ?? false;

          return (
            <div key={folder.id} className="flex flex-col">
              <button
                type="button"
                onClick={() => toggleFolder(folder.id, folder.defaultOpen)}
                className="text-muted-foreground hover:text-sidebar-foreground hover:bg-sidebar-accent/50 flex h-8 w-full min-w-0 items-center gap-1.5 rounded-lg px-2 text-left text-xs transition-colors"
              >
                {isOpen ? (
                  <CaretDownIcon className="size-3.5 shrink-0" weight="regular" />
                ) : (
                  <CaretRightIcon className="size-3.5 shrink-0" weight="regular" />
                )}
                <FolderIcon className="size-3.5 shrink-0" weight="regular" />
                <span className="min-w-0 flex-1 truncate">{folder.name}</span>
              </button>

              {isOpen ? (
                <div className="mt-0.5 flex flex-col gap-0.5 pl-4 sm:pl-5">
                  {folder.sessions.map((session) => {
                    const isActive = session.isActive || pathname === session.href;

                    return (
                      <Link
                        key={session.id}
                        href={session.href}
                        className={cn(
                          'group flex min-w-0 flex-col gap-1 rounded-lg px-2.5 py-2 transition-colors',
                          'hover:bg-sidebar-accent/80',
                          isActive && 'bg-sidebar-accent text-sidebar-accent-foreground',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          {editingId === session.id ? (
                            <input
                              autoFocus
                              value={draftTitle}
                              onChange={(event) => setDraftTitle(event.target.value)}
                              onClick={(event) => event.preventDefault()}
                              onBlur={() => {
                                const title = draftTitle.trim();
                                if (title && title !== session.title) {
                                  onTitleChange?.(session.id, title);
                                }
                                setEditingId(null);
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') event.currentTarget.blur();
                                if (event.key === 'Escape') setEditingId(null);
                              }}
                              className="bg-background min-w-0 flex-1 rounded px-1 text-[13px] leading-tight outline-none"
                              aria-label="Task title"
                            />
                          ) : (
                            <span
                              className="min-w-0 flex-1 truncate text-[13px] leading-tight"
                              onDoubleClick={(event) => {
                                event.preventDefault();
                                setDraftTitle(session.title);
                                setEditingId(session.id);
                              }}
                              title="Double-click to rename"
                            >
                              {session.title}
                            </span>
                          )}
                          {session.hasTarget ? (
                            <TargetIcon className="text-muted-foreground size-3.5 shrink-0 opacity-70" />
                          ) : null}
                          {session.runStatus ? (
                            <span
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                session.runStatus === 'completed'
                                  ? 'bg-emerald-500'
                                  : session.runStatus === 'failed' ||
                                      session.runStatus === 'cancelled'
                                    ? 'bg-destructive'
                                    : 'bg-amber-400',
                              )}
                              title={session.runStatus}
                              aria-label={`Run ${session.runStatus}`}
                            />
                          ) : null}
                        </div>
                        <span className="text-muted-foreground truncate text-[11px] leading-none">
                          {session.timestamp}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}
