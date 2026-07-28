import { GearIcon, LightningIcon, SparkleIcon, SquaresFourIcon } from '@phosphor-icons/react';

import type { SidebarPrimaryNavItem, SidebarUser } from '@/types/navigation';

export const mockPrimaryNav: SidebarPrimaryNavItem[] = [
  { id: 'new-task', title: 'New task', href: '/tasks/new', icon: SparkleIcon },
  { id: 'codebase', title: 'Codebase', href: '/codebase', icon: SquaresFourIcon },
  { id: 'automations', title: 'Automations', href: '/automations', icon: LightningIcon },
  { id: 'customize', title: 'Customize', href: '/customize', icon: GearIcon },
];

export const mockSidebarUser: SidebarUser = {
  name: 'Vora workspace',
  avatarFallback: 'V',
};
