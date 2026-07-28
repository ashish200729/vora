import Link from 'next/link';

import { Button } from '@/components/ui/button';

export default function NotFound() {
  return (
    <main className="flex min-h-svh items-center justify-center px-6">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">This page does not exist</h1>
        <p className="text-muted-foreground mt-2 text-sm">
          The task or workspace may have been removed, or the link is no longer valid.
        </p>
        <Button className="mt-5" render={<Link href="/" />}>
          Return to Vora
        </Button>
      </div>
    </main>
  );
}
