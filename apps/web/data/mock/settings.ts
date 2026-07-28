import {
  BrainIcon,
  ChartBarIcon,
  ClockCounterClockwiseIcon,
  CpuIcon,
  SlidersHorizontalIcon,
  SquaresFourIcon,
  UsersThreeIcon,
} from '@phosphor-icons/react';

import type {
  SettingsAiActivityDay,
  SettingsGettingStartedItem,
  SettingsNavItem,
  SettingsUsagePool,
} from '@/types/settings';

export const settingsNavItems: SettingsNavItem[] = [
  { id: 'dashboard', title: 'Dashboard', href: '/settings/dashboard', icon: SquaresFourIcon },
  { id: 'ai', title: 'AI & Providers', href: '/settings/ai', icon: CpuIcon },
  { id: 'general', title: 'General', href: '/settings/general', icon: SlidersHorizontalIcon },
  { id: 'memory', title: 'Memory', href: '/settings/memory', icon: BrainIcon },
  { id: 'members', title: 'Members', href: '/settings/members', icon: UsersThreeIcon },
  { id: 'analytics', title: 'Analytics', href: '/settings/analytics', icon: ChartBarIcon },
  {
    id: 'audit-log',
    title: 'Audit Log',
    href: '/settings/audit-log',
    icon: ClockCounterClockwiseIcon,
  },
];

export const settingsGettingStartedItems: SettingsGettingStartedItem[] = [
  {
    id: 'connect-github',
    title: 'Connect GitHub',
    description: 'Link a GitHub account to import repositories, push branches, and open pull requests.',
    completed: false,
    actionLabel: 'Connect',
    icon: 'github',
  },
  {
    id: 'add-provider',
    title: 'Add a model provider',
    description: 'Bring your own key for OpenAI, Anthropic, Google, Ollama, or an OpenAI-compatible gateway.',
    completed: false,
    actionLabel: 'Add provider',
    icon: 'slack',
  },
];

export const settingsUsagePool: SettingsUsagePool = {
  label: 'Monthly run pool',
  percentSpent: 0,
};

function buildActivityDays(): SettingsAiActivityDay[] {
  const days: SettingsAiActivityDay[] = [];
  const today = new Date();
  for (let index = 363; index >= 0; index -= 1) {
    const date = new Date(today);
    date.setDate(today.getDate() - index);
    days.push({ date: date.toISOString().slice(0, 10), count: 0 });
  }
  return days;
}

export const settingsAiActivityDays: SettingsAiActivityDay[] = buildActivityDays();

export const settingsAiActivityTotal = settingsAiActivityDays.reduce(
  (total, day) => total + day.count,
  0,
);
