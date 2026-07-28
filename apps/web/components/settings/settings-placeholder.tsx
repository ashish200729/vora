import { SettingsPageHeader } from '@/components/settings/settings-page-header';

export function SettingsPlaceholder({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <SettingsPageHeader title={title} description={description} />
      <div className="border-border bg-card rounded-xl border px-5 py-10 text-center">
        <p className="text-muted-foreground text-sm">
          This section is ready for configuration. Content will land here as settings ship.
        </p>
      </div>
    </div>
  );
}
