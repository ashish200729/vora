import { SettingsMobileNav, SettingsSidebar } from '@/components/settings/settings-sidebar';

export function SettingsShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background text-foreground flex h-svh overflow-hidden">
      <div className="hidden w-56 shrink-0 md:block lg:w-60">
        <SettingsSidebar />
      </div>

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <SettingsMobileNav />
        <main className="flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
