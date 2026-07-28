'use client';

import { GearSixIcon, SealCheckIcon, TrashIcon } from '@phosphor-icons/react';

import { IntegrationBrandIcon } from '@/components/customize/integration-brand-icon';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { CustomizeIntegration } from '@/types/customize';

interface IntegrationRowProps {
  integration: CustomizeIntegration;
  onConnect?: (id: string) => void;
  onDisconnect?: (id: string) => void;
  onSettings?: (id: string) => void;
}

export function IntegrationRow({
  integration,
  onConnect,
  onDisconnect,
  onSettings,
}: IntegrationRowProps) {
  const isConnected = integration.status === 'connected';
  const isComingSoon = integration.status === 'coming-soon';

  return (
    <div
      className={cn(
        'border-border/60 flex flex-col gap-3 border-b py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between',
        isComingSoon && 'opacity-70',
      )}
    >
      <div className="flex min-w-0 items-start gap-3">
        <IntegrationBrandIcon brand={integration.brand} />

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-sm font-medium leading-none">{integration.name}</p>
            {integration.verified ? (
              <SealCheckIcon
                className="size-3.5 shrink-0 text-amber-400"
                weight="fill"
                aria-label="Verified"
              />
            ) : null}
          </div>

          {isConnected && integration.connectedAccount ? (
            <p className="text-muted-foreground mt-1.5 truncate text-[13px] leading-none">
              {integration.connectedAccount}
            </p>
          ) : integration.description ? (
            <p className="text-muted-foreground mt-1.5 line-clamp-2 text-[13px] leading-snug">
              {integration.description}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 pl-11 sm:pl-0">
        {isConnected ? (
          <>
            <span className="text-[13px] font-medium text-emerald-500">Connected</span>
            {!integration.readOnly ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => onSettings?.(integration.id)}
                  aria-label={`${integration.name} settings`}
                >
                  <GearSixIcon className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="text-muted-foreground hover:text-destructive"
                  onClick={() => onDisconnect?.(integration.id)}
                  aria-label={`Disconnect ${integration.name}`}
                >
                  <TrashIcon className="size-3.5" />
                </Button>
              </>
            ) : null}
          </>
        ) : isComingSoon ? (
          <span className="text-muted-foreground text-[13px]">Coming soon</span>
        ) : (
          <Button type="button" size="sm" onClick={() => onConnect?.(integration.id)}>
            Connect
          </Button>
        )}
      </div>
    </div>
  );
}
