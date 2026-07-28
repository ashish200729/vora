'use client';

import type { ChatQuickAction } from '@/types/chat';
import { cn } from '@/lib/utils';

interface QuickActionCardProps {
  action: ChatQuickAction;
  onSelect: (action: ChatQuickAction) => void;
}

export function QuickActionCard({ action, onSelect }: QuickActionCardProps) {
  const Icon = action.icon;

  return (
    <button
      type="button"
      onClick={() => onSelect(action)}
      aria-label={action.title}
      className={cn(
        'border-border/60 bg-card text-foreground/90 group',
        'hover:border-border hover:bg-chat-surface-hover/40',
        'active:border-border active:bg-chat-surface-hover/50 active:scale-[0.985]',
        'flex h-[80px] w-full flex-col justify-between rounded-2xl border px-3.5 pb-3 pt-3.5 text-left',
        'transition-[color,background-color,border-color,transform] duration-150 ease-out',
        'focus-visible:ring-ring focus-visible:ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2',
        'motion-reduce:transition-colors motion-reduce:active:scale-100',
        '@[420px]:h-[88px] @[420px]:px-4 @[420px]:pt-3.5 @[420px]:pb-3',
        '@[680px]:h-[108px] @[680px]:px-4 @[680px]:pt-4 @[680px]:pb-3.5',
      )}
    >
      <Icon
        className={cn(
          'size-[18px] shrink-0 transition-transform duration-150 ease-out group-hover:scale-105',
          'motion-reduce:transition-none motion-reduce:group-hover:scale-100',
          '@[680px]:size-5',
          action.iconClassName,
        )}
        weight="regular"
        aria-hidden
      />
      <span className="@[680px]:text-[13.5px] text-[13px] leading-snug tracking-[-0.01em]">
        {action.title}
      </span>
    </button>
  );
}
