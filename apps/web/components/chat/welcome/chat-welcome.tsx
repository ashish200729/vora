'use client';

import { CHAT_CONTENT_MAX_WIDTH_CLASS } from '@/components/chat/chat-layout';
import { mockChatQuickActions } from '@/data/mock/chat';
import type { ChatQuickAction } from '@/types/chat';
import { cn } from '@/lib/utils';

import { QuickActionCard } from './quick-action-card';

interface ChatWelcomeProps {
  onActionSelect: (action: ChatQuickAction) => void;
  repositoryName?: string | null;
}

export function ChatWelcome({ onActionSelect, repositoryName }: ChatWelcomeProps) {
  return (
    <section
      className={cn(
        '@container flex w-full flex-col items-center gap-5 sm:gap-6',
        CHAT_CONTENT_MAX_WIDTH_CLASS,
      )}
    >
      <div className="text-center">
        <h1 className="text-foreground text-balance text-[22px] font-medium tracking-tight sm:text-[26px]">
          What should Vora work on?
        </h1>
        <p className="text-muted-foreground mt-1.5 text-sm">
          {repositoryName
            ? `Working in ${repositoryName}`
            : 'Choose a repository below, then describe the outcome.'}
        </p>
      </div>

      <div className="@[420px]:grid-cols-2 @[420px]:gap-3 @[680px]:grid-cols-4 @[680px]:gap-3 grid w-full grid-cols-1 gap-2.5">
        {mockChatQuickActions.map((action) => (
          <QuickActionCard key={action.id} action={action} onSelect={onActionSelect} />
        ))}
      </div>
    </section>
  );
}
