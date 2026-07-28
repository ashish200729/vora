import type { Icon } from '@phosphor-icons/react';

export type SettingsIcon = Icon;

export interface SettingsNavItem {
  id: string;
  title: string;
  href: string;
  icon: SettingsIcon;
}

export interface SettingsGettingStartedItem {
  id: string;
  title: string;
  description: string;
  completed: boolean;
  actionLabel?: string;
  icon: 'github' | 'slack';
}

export interface SettingsUsagePool {
  label: string;
  percentSpent: number;
}

export interface SettingsAiActivityDay {
  date: string;
  count: number;
}
