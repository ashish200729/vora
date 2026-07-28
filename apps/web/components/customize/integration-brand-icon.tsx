import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';
import type { CustomizeIntegrationBrand } from '@/types/customize';

interface IntegrationBrandIconProps {
  brand: CustomizeIntegrationBrand;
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
        'inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg',
        className,
      )}
      style={{ background }}
      aria-hidden
    >
      {children}
    </span>
  );
}

export function IntegrationBrandIcon({ brand, className }: IntegrationBrandIconProps) {
  switch (brand) {
    case 'github':
      return (
        <IconShell className={className} background="#24292F">
          <svg viewBox="0 0 16 16" className="size-4" fill="white">
            <path d="M8 1.2a6.8 6.8 0 0 0-2.15 13.25c.34.06.47-.15.47-.33v-1.16c-1.92.42-2.32-.93-2.32-.93-.31-.8-.76-1.01-.76-1.01-.62-.43.05-.42.05-.42.69.05 1.05.71 1.05.71.61 1.05 1.6.75 1.99.57.06-.44.24-.75.43-.92-1.53-.17-3.14-.77-3.14-3.43 0-.76.27-1.38.71-1.87-.07-.17-.31-.87.07-1.81 0 0 .58-.19 1.9.71a6.5 6.5 0 0 1 3.5 0c1.32-.9 1.9-.71 1.9-.71.38.94.14 1.64.07 1.81.44.49.71 1.1.71 1.87 0 2.67-1.62 3.26-3.16 3.42.25.22.47.64.47 1.29v1.91c0 .18.13.39.47.33A6.8 6.8 0 0 0 8 1.2Z" />
          </svg>
        </IconShell>
      );
    case 'gitlab':
      return (
        <IconShell className={className} background="#FC6D26">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path d="M8 14.5 2.2 8.7h2.1L8 11.4l3.7-2.7h2.1L8 14.5Z" fill="white" />
            <path
              d="m8 1.5 1.6 4.9H14L9.4 8.7 11 13.6 8 11.4 5 13.6l1.6-4.9L2 6.4h4.4L8 1.5Z"
              fill="white"
              fillOpacity="0.9"
            />
          </svg>
        </IconShell>
      );
    case 'slack':
      return (
        <IconShell className={className} background="#4A154B">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path d="M6.6 9.8a1.4 1.4 0 1 1-2.8 0V7.4h2.8v2.4Z" fill="#36C5F0" />
            <path d="M7.4 6.6a1.4 1.4 0 0 1 2.8 0v2.8H7.4V6.6Z" fill="#2EB67D" />
            <path d="M9.4 6.6a1.4 1.4 0 1 1 0-2.8h2.4v2.8H9.4Z" fill="#ECB22E" />
            <path d="M10.2 9.4a1.4 1.4 0 0 1 0 2.8H7.4V9.4h2.8Z" fill="#E01E5A" />
          </svg>
        </IconShell>
      );
    case 'microsoft-teams':
      return (
        <IconShell className={className} background="#464EB8">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <rect x="2.5" y="3" width="5.5" height="5.5" rx="1.2" fill="white" fillOpacity="0.95" />
            <path
              d="M9.5 5.2c1.8 0 3.3 1.5 3.3 3.3S11.3 11.8 9.5 11.8 6.2 10.3 6.2 8.5 7.7 5.2 9.5 5.2Z"
              fill="white"
            />
            <path d="M4 10.2h3.8v2.8H4V10.2Z" fill="white" fillOpacity="0.85" />
          </svg>
        </IconShell>
      );
    case 'notion':
      return (
        <IconShell className={className} background="#FFFFFF">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path
              d="M4.2 3.2h6.3c.4 0 .7.2.9.5l1.2 2v7.1c0 .5-.4.9-.9.9H5.1c-.4 0-.7-.2-.9-.5L3 11.2V4.1c0-.5.4-.9 1.2-.9Z"
              stroke="#111"
              strokeWidth="1.1"
            />
            <path d="M6 4.8v6.4M6 4.8h3.2c.7 0 1.1.4 1.1 1v5.4" stroke="#111" strokeWidth="1.1" />
          </svg>
        </IconShell>
      );
    case 'linear':
      return (
        <IconShell className={className} background="#5E6AD2">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path
              d="M12.8 9.2 6.8 3.2A5.4 5.4 0 0 0 3.2 9.8l6 6a5.4 5.4 0 0 0 3.6-6.6Z"
              fill="white"
            />
          </svg>
        </IconShell>
      );
    case 'sentry':
      return (
        <IconShell className={className} background="#362D59">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path
              d="M8.9 3.2c.4-.7 1.4-.7 1.8 0l4 7.1c.4.7-.1 1.6-.9 1.6H12l-2.6-4.7L8 9.2l1.4 2.7H3.2c-.8 0-1.3-.9-.9-1.6l2.5-4.4c.3-.6 1.1-.7 1.6-.2L8 7.3l.9-4.1Z"
              fill="#A575F5"
            />
          </svg>
        </IconShell>
      );
    case 'datadog':
      return (
        <IconShell className={className} background="#632CA6">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path
              d="M8.1 2.6c2.8 0 4.7 1.7 4.7 4.4 0 1.5-.6 2.7-1.6 3.5-.4.3-.3.9.2 1.1 1.1.4 2 .7 2 .7s-.8.4-2 .7c-.5.1-.6.7-.2 1 1 .8 1.6 2 1.6 3.5 0 .3 0 .5-.1.8H3.4c-.1-.3-.1-.5-.1-.8 0-1.5.6-2.7 1.6-3.5.4-.3.3-.9-.2-1-1.2-.3-2-.7-2-.7s.9-.3 2-.7c.5-.2.6-.8.2-1.1-1-.8-1.6-2-1.6-3.5 0-2.7 1.9-4.4 4.6-4.4Z"
              fill="white"
            />
            <circle cx="6.4" cy="7.1" r="0.9" fill="#632CA6" />
            <circle cx="9.7" cy="7.1" r="0.9" fill="#632CA6" />
          </svg>
        </IconShell>
      );
    case 'generic':
    default:
      return (
        <IconShell className={className} background="#52525B">
          <svg viewBox="0 0 16 16" className="size-4" fill="none">
            <path
              d="M5 3.5v3M11 3.5v3M4 6.5h8v1A4 4 0 0 1 8 11.5a4 4 0 0 1-4-4v-1Z"
              stroke="white"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
            <path d="M8 11.5v2" stroke="white" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </IconShell>
      );
  }
}
