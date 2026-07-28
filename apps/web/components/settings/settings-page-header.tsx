import { cn } from '@/lib/utils';

export function SettingsPageHeader({
  title,
  description,
  className,
}: {
  title: string;
  description?: string;
  className?: string;
}) {
  return (
    <header className={cn('mb-8', className)}>
      <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">{title}</h1>
      {description ? (
        <p className="text-muted-foreground mt-1.5 max-w-2xl text-sm leading-relaxed">
          {description}
        </p>
      ) : null}
    </header>
  );
}
