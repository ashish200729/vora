'use client';

import { CaretDownIcon, GraduationCapIcon, PlugsConnectedIcon } from '@phosphor-icons/react';
import Link from 'next/link';
import { useState } from 'react';

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';

import { composerSelectorTriggerClass } from './composer-styles';

interface ToolItem {
  id: string;
  name: string;
  enabled: boolean;
}

interface ComposerToolsSelectorProps {
  plugins: ToolItem[];
  skills: ToolItem[];
  onTogglePlugin: (id: string) => void;
  onToggleSkill: (id: string) => void;
}

const panelClass = cn(
  'w-[min(100vw-2rem,17rem)] gap-0 overflow-hidden rounded-[12px] p-0',
  'bg-popover text-popover-foreground shadow-[0_12px_32px_-10px_rgba(0,0,0,0.55)] ring-1 ring-black/[0.08] dark:ring-white/[0.06]',
);

function ToggleRow({
  item,
  icon,
  onToggle,
}: {
  item: ToolItem;
  icon: React.ReactNode;
  onToggle: (id: string) => void;
}) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-md px-1.5 hover:bg-black/[0.04] dark:hover:bg-white/[0.05]">
      <span className="text-muted-foreground shrink-0">{icon}</span>
      <span className="text-foreground min-w-0 flex-1 truncate text-[12px] leading-none">
        {item.name}
      </span>
      <button
        type="button"
        onClick={() => onToggle(item.id)}
        aria-pressed={item.enabled}
        className={cn(
          'inline-flex h-5 shrink-0 items-center justify-center rounded-full px-2',
          'text-[11px] font-medium leading-none transition-colors',
          'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-1',
          item.enabled
            ? 'bg-foreground/90 text-background hover:bg-foreground'
            : 'text-foreground/90 bg-black/[0.06] hover:bg-black/[0.1] dark:bg-white/[0.08] dark:hover:bg-white/[0.12]',
        )}
      >
        {item.enabled ? 'On' : 'Add'}
      </button>
    </div>
  );
}

export function ComposerToolsSelector({
  plugins,
  skills,
  onTogglePlugin,
  onToggleSkill,
}: ComposerToolsSelectorProps) {
  const [open, setOpen] = useState(false);
  const activeCount =
    plugins.filter((plugin) => plugin.enabled).length +
    skills.filter((skill) => skill.enabled).length;
  const isEmpty = plugins.length === 0 && skills.length === 0;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger className={composerSelectorTriggerClass} aria-label="Tools and skills">
        <PlugsConnectedIcon className="size-3.5 shrink-0 opacity-80" weight="regular" />
        <span className="text-foreground/85">Tools</span>
        {activeCount > 0 ? (
          <span className="bg-foreground/10 text-foreground/80 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-medium leading-none">
            {activeCount}
          </span>
        ) : null}
        <CaretDownIcon className="size-2.5 shrink-0 opacity-70" weight="bold" />
      </PopoverTrigger>

      <PopoverContent align="start" side="top" sideOffset={6} className={panelClass}>
        <div className="max-h-[min(50vh,18rem)] overflow-y-auto overscroll-contain p-1">
          {isEmpty ? (
            <p className="text-muted-foreground px-2 py-4 text-center text-[12px]">
              No MCP servers or skills yet.
            </p>
          ) : (
            <>
              {plugins.length > 0 ? (
                <div className="pb-1">
                  <p className="text-muted-foreground px-2 pb-1 pt-1.5 text-[11px] font-medium">
                    MCP servers
                  </p>
                  {plugins.map((plugin) => (
                    <ToggleRow
                      key={plugin.id}
                      item={plugin}
                      icon={<PlugsConnectedIcon className="size-3.5" />}
                      onToggle={onTogglePlugin}
                    />
                  ))}
                </div>
              ) : null}
              {skills.length > 0 ? (
                <div className="pb-1">
                  <p className="text-muted-foreground px-2 pb-1 pt-1.5 text-[11px] font-medium">
                    Skills
                  </p>
                  {skills.map((skill) => (
                    <ToggleRow
                      key={skill.id}
                      item={skill}
                      icon={<GraduationCapIcon className="size-3.5" />}
                      onToggle={onToggleSkill}
                    />
                  ))}
                </div>
              ) : null}
            </>
          )}
        </div>
        <div className="border-border/50 border-t p-1">
          <Link
            href="/customize"
            className="text-foreground flex h-7 items-center gap-2 rounded-md px-2 text-[12px] leading-none transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
          >
            Manage in Customize
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
