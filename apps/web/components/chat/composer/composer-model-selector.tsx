'use client';

import { ArrowUpRightIcon, CaretDownIcon } from '@phosphor-icons/react';
import Link from 'next/link';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import type { ChatModel } from '@/types/chat';

import { composerModelTriggerClass } from './composer-styles';

interface ComposerModelSelectorProps {
  models: ChatModel[];
  selectedModel: ChatModel | undefined;
  onSelectModel: (modelId: string) => void;
}

const menuContentClass = cn(
  'w-[min(100vw-2rem,17.5rem)] rounded-xl p-1.5',
  'bg-popover text-popover-foreground shadow-[0_12px_32px_-10px_rgba(0,0,0,0.55)] ring-1 ring-black/[0.08] dark:ring-white/[0.06]',
);

const sectionLabelClass =
  'text-muted-foreground px-2.5 pb-1 pt-1.5 text-[11px] font-medium tracking-wide';

const radioItemClass = cn(
  'min-h-8 gap-2 rounded-lg px-2.5 py-1.5 pr-8 text-[13px] leading-none',
  'focus:bg-black/[0.04] dark:focus:bg-white/[0.08]',
);

const stackedRadioItemClass = cn(
  radioItemClass,
  'items-start py-2',
  '[&_[data-slot=dropdown-menu-radio-item-indicator]]:top-2.5',
);

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className={sectionLabelClass}>{children}</div>;
}

export function ComposerModelSelector({
  models,
  selectedModel,
  onSelectModel,
}: ComposerModelSelectorProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={composerModelTriggerClass} aria-label="Model settings">
        <span className="truncate">{selectedModel?.label ?? 'Select model'}</span>
        <CaretDownIcon className="size-2.5 shrink-0 opacity-70" weight="bold" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" side="top" sideOffset={8} className={menuContentClass}>
        <SectionLabel>Model</SectionLabel>
        {models.length > 0 ? (
          <div className="max-h-[min(40vh,14rem)] overflow-y-auto overscroll-contain">
            <DropdownMenuRadioGroup value={selectedModel?.id} onValueChange={onSelectModel}>
              {models.map((model) => (
                <DropdownMenuRadioItem
                  key={model.id}
                  value={model.id}
                  className={stackedRadioItemClass}
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="text-muted-foreground text-[11px] leading-none">
                      {model.provider}
                    </span>
                    <span className="text-foreground truncate leading-tight">{model.label}</span>
                  </span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </div>
        ) : (
          <DropdownMenuItem
            render={<Link href="/customize" />}
            className={cn(stackedRadioItemClass, 'pr-2.5')}
          >
            <span className="flex flex-col gap-0.5">
              <span>Configure a model</span>
              <span className="text-muted-foreground text-[11px]">Add a provider in Customize</span>
            </span>
          </DropdownMenuItem>
        )}

        <DropdownMenuSeparator className="bg-border/60 mx-1 my-1.5" />

        <DropdownMenuItem
          render={<Link href="/customize" />}
          className={cn(radioItemClass, 'pr-2.5')}
        >
          <span className="text-foreground">Models & BYOK</span>
          <ArrowUpRightIcon className="text-muted-foreground ml-auto size-3.5" weight="bold" />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
