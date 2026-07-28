'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SidebarIcon } from '@phosphor-icons/react';

import { AppSidebar } from '@/components/layout/app-sidebar';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';

interface AppShellProps {
  children: React.ReactNode;
}

const SIDEBAR_WIDTH = 280;
const EDGE_TRIGGER_WIDTH = 12;
const MOBILE_EDGE_TRIGGER_WIDTH = 20;
const CLOSE_DELAY_MS = 280;

function MainContent({ children }: { children: React.ReactNode }) {
  return (
    <main className="bg-background flex h-full min-h-0 flex-col overflow-hidden">{children}</main>
  );
}

export function AppShell({ children }: AppShellProps) {
  const isMobile = useIsMobile();
  const [isPinned, setIsPinned] = useState(true);
  const [isHoverOpen, setIsHoverOpen] = useState(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isDocked = isPinned && !isMobile;
  const edgeTriggerWidth = isMobile ? MOBILE_EDGE_TRIGGER_WIDTH : EDGE_TRIGGER_WIDTH;

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const openHoverSidebar = useCallback(() => {
    if (isDocked) {
      return;
    }

    clearCloseTimer();
    setIsHoverOpen(true);
  }, [clearCloseTimer, isDocked]);

  const scheduleCloseHoverSidebar = useCallback(() => {
    if (isDocked) {
      return;
    }

    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => {
      setIsHoverOpen(false);
    }, CLOSE_DELAY_MS);
  }, [clearCloseTimer, isDocked]);

  const handleToggleSidebar = useCallback(() => {
    clearCloseTimer();

    if (isDocked) {
      setIsPinned(false);
      setIsHoverOpen(false);
      return;
    }

    setIsPinned(true);
    setIsHoverOpen(false);
  }, [clearCloseTimer, isDocked]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

  useEffect(() => {
    if (!isHoverOpen || isDocked) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsHoverOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHoverOpen, isDocked]);

  if (isDocked) {
    return (
      <div className="bg-background h-svh overflow-hidden">
        <ResizablePanelGroup orientation="horizontal" className="h-full">
          <ResizablePanel
            id="sidebar"
            defaultSize="22%"
            minSize="16%"
            maxSize="32%"
            className="min-w-0"
          >
            <div className="bg-sidebar text-sidebar-foreground h-full">
              <AppSidebar onToggle={handleToggleSidebar} pinned />
            </div>
          </ResizablePanel>

          <ResizableHandle />

          <ResizablePanel id="main" defaultSize="78%" minSize="50%" className="min-w-0">
            <MainContent>{children}</MainContent>
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
    );
  }

  const isHoverVisible = isHoverOpen;

  return (
    <div className="bg-background relative h-svh overflow-hidden">
      {!isHoverVisible ? (
        <button
          type="button"
          aria-label="Open sidebar"
          className="bg-background/90 text-muted-foreground hover:text-foreground focus-visible:ring-ring fixed left-3 top-3 z-20 inline-flex size-8 items-center justify-center rounded-lg border shadow-sm backdrop-blur-sm transition-colors focus-visible:outline-none focus-visible:ring-2"
          onClick={openHoverSidebar}
        >
          <SidebarIcon className="size-4" />
        </button>
      ) : null}

      {/* Left-edge trigger — active only in hover mode */}
      <div
        aria-hidden
        className="fixed left-0 top-0 z-50 h-full"
        style={{ width: edgeTriggerWidth }}
        onMouseEnter={openHoverSidebar}
        onTouchStart={openHoverSidebar}
      />

      {/* Floating sidebar for hover mode */}
      <aside
        aria-hidden={!isHoverVisible}
        inert={!isHoverVisible}
        className={cn(
          'bg-sidebar text-sidebar-foreground border-sidebar-border fixed left-0 top-0 z-40 h-full border-r shadow-2xl',
          'transition-transform duration-200 ease-out will-change-transform',
          isHoverVisible ? 'translate-x-0' : 'pointer-events-none -translate-x-full',
        )}
        style={{ width: SIDEBAR_WIDTH }}
        onMouseEnter={openHoverSidebar}
        onMouseLeave={scheduleCloseHoverSidebar}
        onTouchStart={openHoverSidebar}
      >
        <AppSidebar onToggle={handleToggleSidebar} pinned={false} />
      </aside>

      {isHoverVisible ? (
        <button
          type="button"
          aria-label="Close sidebar"
          className="fixed inset-0 z-30 bg-black/20 transition-opacity duration-200"
          onMouseEnter={scheduleCloseHoverSidebar}
          onClick={scheduleCloseHoverSidebar}
        />
      ) : null}

      <div className="relative z-10 h-full">
        <MainContent>{children}</MainContent>
      </div>
    </div>
  );
}
