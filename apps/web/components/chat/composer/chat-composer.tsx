'use client';

import { CHAT_CONTENT_MAX_WIDTH_CLASS } from '@/components/chat/chat-layout';
import type { UseChatComposerReturn } from '@/hooks/use-chat-composer';
import { cn } from '@/lib/utils';

import { ComposerContextBar } from './composer-context-bar';
import { ComposerInput } from './composer-input';

interface ChatComposerProps {
  composer: UseChatComposerReturn;
  repositoryLocked?: boolean;
  repositoryName?: string | null;
  onAddRepository?: () => void;
}

export function ChatComposer({
  composer,
  repositoryLocked,
  repositoryName,
  onAddRepository,
}: ChatComposerProps) {
  return (
    <div className={cn('mx-auto w-full', CHAT_CONTENT_MAX_WIDTH_CLASS)}>
      <div className="border-chat-border bg-chat-surface overflow-hidden rounded-2xl border shadow-[0_12px_35px_-18px_rgba(0,0,0,0.55)]">
        <div className="border-chat-border border-b">
          <ComposerContextBar
            composer={composer}
            repositoryLocked={repositoryLocked}
            repositoryName={repositoryName}
            onAddRepository={onAddRepository}
          />
        </div>
        <ComposerInput composer={composer} />
      </div>
    </div>
  );
}
