import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';
import type { ChatPluginBrand } from '@/types/chat';

interface PluginBrandIconProps {
  brand: ChatPluginBrand;
  className?: string;
}

function IconShell({
  className,
  children,
  background,
}: {
  className?: string;
  children: ReactNode;
  background: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex size-5 shrink-0 items-center justify-center overflow-hidden rounded-[5px]',
        className,
      )}
      style={{ background }}
      aria-hidden
    >
      {children}
    </span>
  );
}

export function PluginBrandIcon({ brand, className }: PluginBrandIconProps) {
  switch (brand) {
    case 'workos':
      return (
        <IconShell className={className} background="#6363F1">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <path d="M8 2.2 12.8 5v6L8 13.8 3.2 11V5L8 2.2Z" fill="white" fillOpacity="0.95" />
            <path d="M8 5.1 10.6 6.6v3L8 11.1 5.4 9.6v-3L8 5.1Z" fill="#6363F1" />
          </svg>
        </IconShell>
      );
    case 'linear':
      return (
        <IconShell className={className} background="#5E6AD2">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <path
              d="M12.8 9.2 6.8 3.2A5.4 5.4 0 0 0 3.2 9.8l6 6a5.4 5.4 0 0 0 3.6-6.6Z"
              fill="white"
            />
          </svg>
        </IconShell>
      );
    case 'jira':
      return (
        <IconShell className={className} background="#2684FF">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <path d="M8 2.5 12.8 7.3H9.6L8 5.7 6.4 7.3H3.2L8 2.5Z" fill="white" />
            <path
              d="M8 13.5 3.2 8.7h3.2L8 10.3l1.6-1.6h3.2L8 13.5Z"
              fill="white"
              fillOpacity="0.75"
            />
            <path d="M6.4 7.3 8 8.9l1.6-1.6H6.4Z" fill="white" fillOpacity="0.55" />
          </svg>
        </IconShell>
      );
    case 'asana':
      return (
        <IconShell className={className} background="#F06A6A">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <circle cx="8" cy="5.2" r="2.1" fill="white" />
            <circle cx="4.6" cy="11" r="2.1" fill="white" />
            <circle cx="11.4" cy="11" r="2.1" fill="white" />
          </svg>
        </IconShell>
      );
    case 'notion':
      return (
        <IconShell className={className} background="#FFFFFF">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <path
              d="M4.2 3.2h6.3c.4 0 .7.2.9.5l1.2 2v7.1c0 .5-.4.9-.9.9H5.1c-.4 0-.7-.2-.9-.5L3 11.2V4.1c0-.5.4-.9 1.2-.9Z"
              stroke="#111"
              strokeWidth="1.1"
              fill="none"
            />
            <path d="M6 4.8v6.4M6 4.8h3.2c.7 0 1.1.4 1.1 1v5.4" stroke="#111" strokeWidth="1.1" />
          </svg>
        </IconShell>
      );
    case 'sentry':
      return (
        <IconShell className={className} background="#362D59">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <path
              d="M8.9 3.2c.4-.7 1.4-.7 1.8 0l4 7.1c.4.7-.1 1.6-.9 1.6H12l-2.6-4.7L8 9.2l1.4 2.7H3.2c-.8 0-1.3-.9-.9-1.6l2.5-4.4c.3-.6 1.1-.7 1.6-.2L8 7.3l.9-4.1Z"
              fill="#A575F5"
            />
          </svg>
        </IconShell>
      );
    case 'axiom':
      return (
        <IconShell className={className} background="#1A1A1A">
          <svg viewBox="0 0 16 16" className="size-3 ring-1 ring-white/15" fill="none">
            <path d="M8 2.8 13.2 13H10.7L8 7.4 5.3 13H2.8L8 2.8Z" fill="white" />
            <path d="M6.2 13h3.6L8 9.6 6.2 13Z" fill="#1A1A1A" />
          </svg>
        </IconShell>
      );
    case 'datadog':
      return (
        <IconShell className={className} background="#632CA6">
          <svg viewBox="0 0 16 16" className="size-3" fill="none">
            <path
              d="M8.1 2.6c2.8 0 4.7 1.7 4.7 4.4 0 1.5-.6 2.7-1.6 3.5-.4.3-.3.9.2 1.1 1.1.4 2 .7 2 .7s-.8.4-2 .7c-.5.1-.6.7-.2 1 1 .8 1.6 2 1.6 3.5 0 .3 0 .5-.1.8H3.4c-.1-.3-.1-.5-.1-.8 0-1.5.6-2.7 1.6-3.5.4-.3.3-.9-.2-1-1.2-.3-2-.7-2-.7s.9-.3 2-.7c.5-.2.6-.8.2-1.1-1-.8-1.6-2-1.6-3.5 0-2.7 1.9-4.4 4.6-4.4Z"
              fill="white"
            />
            <circle cx="6.4" cy="7.1" r="0.9" fill="#632CA6" />
            <circle cx="9.7" cy="7.1" r="0.9" fill="#632CA6" />
          </svg>
        </IconShell>
      );
    default:
      return null;
  }
}
