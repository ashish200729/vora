'use client';

import { CheckCircleIcon, GithubLogoIcon, SlackLogoIcon } from '@phosphor-icons/react';
import { useState } from 'react';

import { SettingsPageHeader } from '@/components/settings/settings-page-header';
import { Button } from '@/components/ui/button';
import {
  settingsAiActivityDays,
  settingsAiActivityTotal,
  settingsGettingStartedItems,
  settingsUsagePool,
} from '@/data/mock/settings';
import { cn } from '@/lib/utils';
import type { SettingsGettingStartedItem } from '@/types/settings';

function GettingStartedIcon({ icon }: { icon: SettingsGettingStartedItem['icon'] }) {
  if (icon === 'github') {
    return <GithubLogoIcon className="size-5" weight="fill" />;
  }

  return <SlackLogoIcon className="size-5" weight="fill" />;
}

function ActivityHeatmap() {
  const weeks: (typeof settingsAiActivityDays)[] = [];

  for (let index = 0; index < settingsAiActivityDays.length; index += 7) {
    weeks.push(settingsAiActivityDays.slice(index, index + 7));
  }

  const monthLabels = [
    'Aug',
    'Sep',
    'Oct',
    'Nov',
    'Dec',
    'Jan',
    'Feb',
    'Mar',
    'Apr',
    'May',
    'Jun',
    'Jul',
    'Aug',
  ];

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[520px]">
        <div className="text-muted-foreground mb-2 flex justify-between px-1 text-[11px]">
          {monthLabels.map((label, index) => (
            <span key={`${label}-${index}`}>{label}</span>
          ))}
        </div>

        <div className="flex gap-1">
          <div className="text-muted-foreground mr-1 flex flex-col justify-around py-0.5 text-[10px]">
            <span>Mon</span>
            <span>Wed</span>
            <span>Fri</span>
          </div>

          <div className="flex gap-[3px]">
            {weeks.map((week, weekIndex) => (
              <div key={weekIndex} className="flex flex-col gap-[3px]">
                {week.map((day) => (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.count} activity`}
                    className={cn(
                      'size-[11px] rounded-[2px]',
                      day.count > 0 ? 'bg-emerald-500/90' : 'bg-muted/80 dark:bg-white/8',
                    )}
                  />
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SettingsDashboardView() {
  const [activityFilter, setActivityFilter] = useState<'all' | 'automations'>('all');
  const completedCount = settingsGettingStartedItems.filter((item) => item.completed).length;
  const totalCount = settingsGettingStartedItems.length;

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <SettingsPageHeader title="Dashboard" />

      <section className="mb-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-sm font-medium">Getting Started</h2>
          <span className="text-muted-foreground text-xs">
            {completedCount}/{totalCount} Completed
          </span>
        </div>

        <div className="space-y-2">
          {settingsGettingStartedItems.map((item) => (
            <div
              key={item.id}
              className={cn(
                'border-border bg-card flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between',
                item.completed && 'opacity-80',
              )}
            >
              <div className="flex min-w-0 items-start gap-3">
                <div
                  className={cn(
                    'bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg',
                    item.completed && 'text-emerald-500',
                  )}
                >
                  {item.completed ? (
                    <CheckCircleIcon className="size-5" weight="fill" />
                  ) : (
                    <GettingStartedIcon icon={item.icon} />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium leading-none">{item.title}</p>
                  <p className="text-muted-foreground mt-1.5 text-sm leading-relaxed">
                    {item.description}
                  </p>
                </div>
              </div>

              {!item.completed && item.actionLabel ? (
                <Button size="sm" className="w-full shrink-0 sm:w-auto">
                  {item.actionLabel}
                </Button>
              ) : null}
            </div>
          ))}
        </div>
      </section>

      <section className="border-border bg-card mb-8 rounded-xl border p-5">
        <div className="mb-3 flex items-center justify-between gap-3">
          <p className="text-muted-foreground text-[11px] font-medium uppercase tracking-wider">
            {settingsUsagePool.label}
          </p>
          <p className="text-sm font-medium">{settingsUsagePool.percentSpent}% spent</p>
        </div>
        <div className="bg-muted h-2 overflow-hidden rounded-full">
          <div
            className="h-full rounded-full bg-sky-500 transition-[width]"
            style={{ width: `${settingsUsagePool.percentSpent}%` }}
          />
        </div>
      </section>

      <section className="border-border bg-card rounded-xl border p-5">
        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-muted-foreground text-xs font-medium uppercase tracking-wide">
              AI Activity
            </p>
            <p className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">
              {settingsAiActivityTotal}
            </p>
          </div>

          <div className="bg-muted inline-flex self-start rounded-lg p-0.5 sm:self-auto">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'automations', label: 'Automations' },
              ] as const
            ).map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => setActivityFilter(option.id)}
                className={cn(
                  'rounded-md px-3 py-1.5 text-xs font-medium transition-colors',
                  activityFilter === option.id
                    ? 'bg-background text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>

        <ActivityHeatmap />
      </section>
    </div>
  );
}
