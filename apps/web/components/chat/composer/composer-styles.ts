import { cn } from '@/lib/utils';

export const composerSelectorTriggerClass = cn(
  'inline-flex h-7 max-w-full items-center gap-1.5 rounded-md px-2',
  'text-muted-foreground hover:bg-black/[0.04] hover:text-foreground/90',
  'dark:hover:bg-white/[0.06]',
  'text-[13px] leading-none transition-colors',
  'focus-visible:ring-ring focus-visible:ring-1 focus-visible:outline-none',
);

export const composerModelTriggerClass = cn(
  'inline-flex h-8 max-w-full items-center gap-1 rounded-md px-2',
  'text-foreground/80 hover:bg-black/[0.04] hover:text-foreground',
  'dark:hover:bg-white/[0.06]',
  'text-[13px] leading-none transition-colors',
  'focus-visible:ring-ring focus-visible:ring-1 focus-visible:outline-none',
);
