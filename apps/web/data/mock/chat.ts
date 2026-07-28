import {
  BugIcon,
  CompassIcon,
  FileMagnifyingGlassIcon,
  GitPullRequestIcon,
} from '@phosphor-icons/react';

import type { ChatQuickAction } from '@/types/chat';

export const mockChatQuickActions: ChatQuickAction[] = [
  {
    id: 'explore',
    title: 'Explore the codebase',
    prompt: 'Give me a tour of this repository: its architecture, key modules, and how they fit together.',
    mode: 'explore',
    icon: CompassIcon,
    iconClassName: 'text-sky-500',
  },
  {
    id: 'fix',
    title: 'Fix a bug',
    prompt: 'Investigate and fix the following bug. Describe the root cause before changing code:\n\n',
    mode: 'fix',
    icon: BugIcon,
    iconClassName: 'text-rose-500',
  },
  {
    id: 'review',
    title: 'Review recent changes',
    prompt: 'Review the most recent changes on this branch for correctness, edge cases, and clarity.',
    mode: 'review',
    icon: GitPullRequestIcon,
    iconClassName: 'text-violet-500',
  },
  {
    id: 'build',
    title: 'Implement a feature',
    prompt: 'Implement the following feature. Plan the change first, then edit the relevant files:\n\n',
    mode: 'build',
    icon: FileMagnifyingGlassIcon,
    iconClassName: 'text-emerald-500',
  },
];
