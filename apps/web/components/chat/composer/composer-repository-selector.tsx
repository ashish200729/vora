'use client';

import { CaretDownIcon, FolderIcon, PlusIcon } from '@phosphor-icons/react';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ChatRepository } from '@/types/chat';

import { composerSelectorTriggerClass } from './composer-styles';

interface ComposerRepositorySelectorProps {
  repositories: ChatRepository[];
  selectedRepository: ChatRepository | null;
  onSelect: (repositoryId: string) => void;
  onAddRepository?: () => void;
}

export function ComposerRepositorySelector({
  repositories,
  selectedRepository,
  onSelect,
  onAddRepository,
}: ComposerRepositorySelectorProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={composerSelectorTriggerClass}>
        <FolderIcon className="size-3.5 shrink-0 opacity-80" weight="regular" />
        <span className="text-foreground/85 truncate">
          {selectedRepository?.name ?? 'Select repository'}
        </span>
        <CaretDownIcon className="size-2.5 shrink-0 opacity-70" weight="bold" />
      </DropdownMenuTrigger>

      <DropdownMenuContent
        align="start"
        sideOffset={6}
        className={cn(
          'min-w-48 rounded-xl p-1.5',
          'bg-popover text-popover-foreground shadow-[0_12px_32px_-10px_rgba(0,0,0,0.55)] ring-1 ring-black/[0.08] dark:ring-white/[0.06]',
        )}
      >
        {repositories.map((repository) => (
          <DropdownMenuItem key={repository.id} onClick={() => onSelect(repository.id)}>
            <span className="truncate">{repository.name}</span>
          </DropdownMenuItem>
        ))}
        {onAddRepository ? (
          <DropdownMenuItem
            className={cn(repositories.length > 0 && 'border-border/70 mt-1 border-t pt-2')}
            onClick={onAddRepository}
          >
            <PlusIcon className="size-3.5" />
            Add repository
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
