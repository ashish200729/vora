'use client';

import { CaretDownIcon, MagnifyingGlassIcon, PlugsConnectedIcon } from '@phosphor-icons/react';
import { useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { ChatPlugin } from '@/types/chat';

import { composerSelectorTriggerClass } from './composer-styles';
import { PluginBrandIcon } from './plugin-brand-icon';

interface ComposerPluginsSelectorProps {
  plugins: ChatPlugin[];
  enabledPluginIds: string[];
  onToggle: (pluginId: string) => void;
}

const panelClass = cn(
  'w-[min(100vw-2rem,15.25rem)] gap-0 overflow-hidden rounded-[12px] p-0',
  'bg-popover text-popover-foreground shadow-[0_12px_32px_-10px_rgba(0,0,0,0.55)] ring-1 ring-black/[0.08] dark:ring-white/[0.06]',
);

export function ComposerPluginsSelector({
  plugins,
  enabledPluginIds,
  onToggle,
}: ComposerPluginsSelectorProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');

  const normalizedQuery = query.trim().toLowerCase();
  const filteredPlugins = normalizedQuery
    ? plugins.filter((plugin) => plugin.name.toLowerCase().includes(normalizedQuery))
    : plugins;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) {
          setQuery('');
        }
      }}
    >
      <PopoverTrigger className={composerSelectorTriggerClass} aria-label="Plugins">
        <PlugsConnectedIcon className="size-3.5 shrink-0 opacity-80" weight="regular" />
        <span className="text-foreground/85">Plugins</span>
        <CaretDownIcon className="size-2.5 shrink-0 opacity-70" weight="bold" />
      </PopoverTrigger>

      <PopoverContent align="start" side="bottom" sideOffset={6} className={panelClass}>
        <div className="border-border/50 border-b px-1.5 pb-1 pt-1.5">
          <label className="focus-within:ring-ring/40 relative flex h-7 items-center gap-1.5 rounded-md bg-black/[0.04] px-2 focus-within:ring-1 dark:bg-black/25">
            <MagnifyingGlassIcon
              className="text-muted-foreground size-3 shrink-0"
              weight="regular"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search MCP servers..."
              aria-label="Search MCP servers"
              className={cn(
                'placeholder:text-muted-foreground/65 text-foreground min-w-0 flex-1',
                'bg-transparent text-[12px] leading-none outline-none',
              )}
            />
          </label>
        </div>

        <div className="max-h-[min(50vh,16.5rem)] overflow-y-auto overscroll-contain px-1 py-1">
          {filteredPlugins.length > 0 ? (
            <ul className="flex flex-col">
              {filteredPlugins.map((plugin) => {
                const isEnabled = enabledPluginIds.includes(plugin.id);

                return (
                  <li key={plugin.id}>
                    <div className="flex h-7 items-center gap-2 rounded-md px-1.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]">
                      <PluginBrandIcon brand={plugin.brand} />
                      <span className="text-foreground min-w-0 flex-1 truncate text-[12px] leading-none">
                        {plugin.name}
                      </span>
                      <button
                        type="button"
                        onClick={() => onToggle(plugin.id)}
                        aria-pressed={isEnabled}
                        className={cn(
                          'inline-flex h-5 shrink-0 items-center justify-center rounded-full px-2',
                          'text-[11px] font-medium leading-none transition-colors',
                          'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-1',
                          isEnabled
                            ? 'text-foreground bg-black/[0.08] hover:bg-black/[0.12] dark:bg-black/55 dark:hover:bg-black/65'
                            : 'text-foreground/90 dark:text-foreground/95 bg-black/[0.06] hover:bg-black/[0.1] dark:bg-black dark:hover:bg-black/85',
                        )}
                      >
                        {isEnabled ? 'Added' : 'Add'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="text-muted-foreground px-1.5 py-4 text-center text-[12px]">
              No MCP servers found
            </div>
          )}
        </div>

        <div className="border-border/50 border-t px-1 py-1">
          <button
            type="button"
            className={cn(
              'text-foreground flex h-7 w-full items-center gap-2 rounded-md px-1.5 text-[12px] leading-none',
              'transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]',
              'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-1',
            )}
          >
            <PlugsConnectedIcon className="size-3.5 shrink-0 opacity-80" weight="regular" />
            <span>Manage plugins</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
