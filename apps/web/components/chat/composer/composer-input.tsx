'use client';

import { ArrowUpIcon } from '@phosphor-icons/react';
import { useCallback, useRef } from 'react';

import type { UseChatComposerReturn } from '@/hooks/use-chat-composer';
import { cn } from '@/lib/utils';

import { ComposerModelSelector } from './composer-model-selector';
import { ComposerToolsSelector } from './composer-tools-selector';

interface ComposerInputProps {
  composer: Pick<
    UseChatComposerReturn,
    | 'message'
    | 'setMessage'
    | 'models'
    | 'selectedModel'
    | 'setModelId'
    | 'plugins'
    | 'skills'
    | 'togglePlugin'
    | 'toggleSkill'
    | 'canSubmit'
    | 'isSubmitting'
    | 'submit'
  >;
}

export function ComposerInput({ composer }: ComposerInputProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        void composer.submit();
      }
    },
    [composer],
  );

  return (
    <div className="bg-chat-surface flex flex-col gap-2.5 px-3.5 pb-3 pt-3 sm:px-4">
      <textarea
        ref={textareaRef}
        id="chat-composer-input"
        value={composer.message}
        onChange={(event) => composer.setMessage(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={
          composer.models.length > 0
            ? 'Describe the work you want done…'
            : 'Configure a model first'
        }
        rows={2}
        className={cn(
          'placeholder:text-muted-foreground/55 text-foreground min-h-[48px] w-full resize-none',
          'bg-transparent text-[15px] leading-relaxed outline-none',
        )}
      />

      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1">
          <ComposerModelSelector
            models={composer.models}
            selectedModel={composer.selectedModel}
            onSelectModel={composer.setModelId}
          />
          <ComposerToolsSelector
            plugins={composer.plugins}
            skills={composer.skills}
            onTogglePlugin={composer.togglePlugin}
            onToggleSkill={composer.toggleSkill}
          />
        </div>

        <button
          type="button"
          onClick={() => void composer.submit()}
          disabled={!composer.canSubmit}
          aria-label="Start task"
          className={cn(
            'inline-flex size-8 shrink-0 items-center justify-center rounded-full transition-colors',
            'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-2',
            composer.canSubmit
              ? 'bg-foreground text-background hover:bg-foreground/90'
              : 'bg-chat-send-disabled text-foreground/55',
          )}
        >
          <ArrowUpIcon className="size-4" weight="bold" />
        </button>
      </div>
    </div>
  );
}
