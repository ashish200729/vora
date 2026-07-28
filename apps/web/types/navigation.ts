import type { Icon } from '@phosphor-icons/react';

export type NavIcon = Icon;

export interface SidebarPrimaryNavItem {
  id: string;
  title: string;
  href: string;
  icon: NavIcon;
}

export interface SidebarSession {
  id: string;
  title: string;
  href: string;
  timestamp: string;
  isActive?: boolean;
  hasTarget?: boolean;
  runStatus?: string;
}

export interface SidebarProjectFolder {
  id: string;
  name: string;
  sessions: SidebarSession[];
  defaultOpen?: boolean;
}

export interface SidebarUser {
  name: string;
  avatarFallback: string;
}
