'use client';

import { FolderIcon, LockSimpleIcon } from '@phosphor-icons/react';

import type { UseChatComposerReturn } from '@/hooks/use-chat-composer';
import { ComposerRepositorySelector } from './composer-repository-selector';

interface ComposerContextBarProps {
  composer: Pick<
    UseChatComposerReturn,
    'repositories' | 'selectedRepository' | 'setRepositoryId' | 'mode'
  >;
  repositoryLocked?: boolean;
  repositoryName?: string | null;
  onAddRepository?: () => void;
}

export function ComposerContextBar({
  composer,
  repositoryLocked,
  repositoryName,
  onAddRepository,
}: ComposerContextBarProps) {
  return (
    <div className="bg-chat-surface-elevated flex min-w-0 items-center gap-2 px-3 py-2 sm:px-3.5">
      {repositoryLocked ? (
        <div className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-xs">
          <FolderIcon className="size-3.5 shrink-0" />
          <span className="text-foreground/85 truncate">{repositoryName ?? 'No repository'}</span>
          <LockSimpleIcon className="size-3 shrink-0 opacity-60" />
        </div>
      ) : (
        <ComposerRepositorySelector
          repositories={composer.repositories}
          selectedRepository={composer.selectedRepository}
          onSelect={composer.setRepositoryId}
          onAddRepository={onAddRepository}
        />
      )}
      {composer.mode ? (
        <>
          <span className="bg-border h-3 w-px" aria-hidden />
          <span className="text-muted-foreground text-[11px] capitalize">{composer.mode}</span>
        </>
      ) : null}
    </div>
  );
}
