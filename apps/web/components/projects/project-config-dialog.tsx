'use client';

import {
  CheckCircleIcon,
  GitBranchIcon,
  GithubLogoIcon,
  MagnifyingGlassIcon,
  ShieldCheckIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';
import { useId, useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ApiError } from '@/lib/api/client';
import {
  useCreateProject,
  useDisconnectGitHub,
  useGitHubConnection,
  useGitHubRepositories,
  useImportGitHubRepository,
  useProjects,
  useValidateProjectSource,
} from '@/lib/api/hooks';
import type { Project, ProjectSourceType } from '@/lib/api/types';
import { cn } from '@/lib/utils';

interface ProjectConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onProjectSelected?: (project: Project) => void;
  initialTab?: 'github' | 'manual';
  oauthResult?: 'connected' | 'cancelled' | 'permissions' | 'error';
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120);
}

function sourceLabel(type: ProjectSourceType): string {
  return type === 'local' ? 'Absolute folder path' : 'Repository URL';
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError
    ? error.message
    : error instanceof Error
      ? error.message
      : fallback;
}

export function ProjectConfigDialog({
  open,
  onOpenChange,
  onProjectSelected,
  initialTab = 'github',
  oauthResult,
}: ProjectConfigDialogProps) {
  const projects = useProjects();
  const connection = useGitHubConnection();
  const repositories = useGitHubRepositories(Boolean(connection.data?.connected));
  const disconnectGitHub = useDisconnectGitHub();
  const importRepository = useImportGitHubRepository();
  const createProject = useCreateProject();
  const validateSource = useValidateProjectSource();
  const [tab, setTab] = useState(initialTab);
  const [search, setSearch] = useState('');
  const [sourceType, setSourceType] = useState<ProjectSourceType>('local');
  const [remoteUrl, setRemoteUrl] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [defaultBranch, setDefaultBranch] = useState('');
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [error, setError] = useState<string | null>(() => {
    if (oauthResult === 'cancelled') return 'GitHub authorization was cancelled. Nothing changed.';
    if (oauthResult === 'permissions') {
      return 'Repository access was not granted. Authorize the requested GitHub permissions to continue.';
    }
    if (oauthResult === 'error') {
      return 'GitHub could not be connected. Start the authorization again.';
    }
    return null;
  });
  const [status, setStatus] = useState<string | null>(null);
  const typeId = useId();
  const sourceId = useId();
  const nameId = useId();
  const slugId = useId();
  const branchId = useId();
  const searchId = useId();
  const busy =
    createProject.isPending ||
    validateSource.isPending ||
    disconnectGitHub.isPending ||
    importRepository.isPending;

  const importedNames = useMemo(
    () =>
      new Map(
        (projects.data ?? []).map((project) => {
          const github = project.settings.github as { fullName?: unknown } | undefined;
          return [typeof github?.fullName === 'string' ? github.fullName : project.name, project];
        }),
      ),
    [projects.data],
  );
  const filteredRepositories = useMemo(() => {
    const normalized = search.trim().toLowerCase();
    if (!normalized) return repositories.data?.items ?? [];
    return (repositories.data?.items ?? []).filter(
      (repository) =>
        repository.fullName.toLowerCase().includes(normalized) ||
        repository.description?.toLowerCase().includes(normalized),
    );
  }, [repositories.data?.items, search]);

  const close = () => {
    if (!busy) onOpenChange(false);
  };

  const importFromGitHub = async (fullName: string) => {
    setError(null);
    try {
      const result = await importRepository.mutateAsync(fullName);
      onProjectSelected?.(result.project);
      onOpenChange(false);
    } catch (caught) {
      setError(errorMessage(caught, 'The repository could not be imported.'));
    }
  };

  const submitManual = async () => {
    setError(null);
    setStatus('Validating repository…');
    try {
      const normalizedName = name.trim();
      const normalizedSlug = slugify(slug || normalizedName);
      if (!normalizedName) throw new Error('Project name is required');
      if (!normalizedSlug) throw new Error('Project slug is required');
      if (!remoteUrl.trim()) throw new Error(`${sourceLabel(sourceType)} is required`);

      await validateSource.mutateAsync({
        type: sourceType,
        remoteUrl: remoteUrl.trim(),
        defaultBranch: defaultBranch.trim() || undefined,
      });
      setStatus('Adding repository…');
      const project = await createProject.mutateAsync({
        name: normalizedName,
        slug: normalizedSlug,
        defaultBranch: defaultBranch.trim() || undefined,
        source: {
          type: sourceType,
          remoteUrl: remoteUrl.trim(),
          defaultBranch: defaultBranch.trim() || undefined,
        },
      });
      onProjectSelected?.(project);
      onOpenChange(false);
    } catch (caught) {
      setStatus(null);
      setError(errorMessage(caught, 'The repository could not be added.'));
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="overflow-hidden p-0 sm:max-w-2xl" showCloseButton>
        <DialogHeader className="border-border/70 border-b px-6 pb-4 pt-6">
          <DialogTitle>Add a repository</DialogTitle>
          <DialogDescription>
            Connect GitHub to choose from repositories you can access, or add another Git source.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} onValueChange={setTab} className="min-h-0 gap-0">
          <div className="border-border/70 border-b px-6">
            <TabsList variant="line" className="h-10">
              <TabsTrigger value="github" className="gap-2 px-3">
                <GithubLogoIcon className="size-4" weight="fill" />
                GitHub
              </TabsTrigger>
              <TabsTrigger value="manual" className="px-3">
                Local or remote
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="github" className="min-h-[390px]">
            {connection.isLoading ? (
              <div className="space-y-3 p-6">
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : connection.isError ? (
              <div className="mx-auto flex min-h-[390px] w-full max-w-md flex-col justify-center px-6 py-8 text-center">
                <WarningCircleIcon className="text-destructive mx-auto size-6" />
                <h3 className="mt-3 text-base font-semibold">GitHub status is unavailable</h3>
                <p className="text-muted-foreground mt-1 text-sm">
                  Vora could not read the saved connection. Check the API and database, then retry.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  className="mx-auto mt-5"
                  onClick={() => void connection.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : connection.data?.connected && connection.data.account ? (
              <div className="flex min-h-[390px] flex-col">
                <div className="border-border/70 flex items-center gap-3 border-b px-6 py-3.5">
                  <div className="bg-muted flex size-9 items-center justify-center rounded-full">
                    <GithubLogoIcon className="size-5" weight="fill" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      Connected as @{connection.data.account.login}
                    </p>
                    <p className="text-muted-foreground text-xs">
                      Authorized with GitHub OAuth. Credentials stay server-side.
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setDisconnectOpen(true)}
                  >
                    Disconnect
                  </Button>
                </div>

                <div className="px-6 pb-3 pt-4">
                  <Label htmlFor={searchId} className="sr-only">
                    Search repositories
                  </Label>
                  <div className="relative">
                    <MagnifyingGlassIcon className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
                    <Input
                      id={searchId}
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Search repositories"
                      className="pl-9"
                    />
                  </div>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-4 sm:max-h-[360px]">
                  {repositories.isLoading ? (
                    <div className="space-y-2 px-3">
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-16 w-full" />
                      <Skeleton className="h-16 w-full" />
                    </div>
                  ) : repositories.isError ? (
                    <div className="mx-3 rounded-lg border border-dashed p-6 text-center">
                      <p className="text-sm font-medium">Repositories could not be loaded</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        Reconnect GitHub if authorization was revoked or organization access
                        changed.
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="mt-4"
                        onClick={() => void repositories.refetch()}
                      >
                        Try again
                      </Button>
                    </div>
                  ) : filteredRepositories.length ? (
                    <div className="space-y-1">
                      {filteredRepositories.map((repository) => {
                        const imported = importedNames.get(repository.fullName);
                        return (
                          <div
                            key={repository.id}
                            className="hover:bg-muted/60 flex items-center gap-3 rounded-lg px-3 py-2.5 transition-colors"
                          >
                            <GitBranchIcon className="text-muted-foreground size-4 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 items-center gap-2">
                                <p className="truncate text-sm font-medium">
                                  {repository.fullName}
                                </p>
                                {repository.private ? (
                                  <Badge variant="outline" className="h-5 text-[10px]">
                                    Private
                                  </Badge>
                                ) : null}
                              </div>
                              <p className="text-muted-foreground truncate text-xs">
                                {repository.description ||
                                  `Default branch: ${repository.defaultBranch}`}
                              </p>
                            </div>
                            <Button
                              type="button"
                              size="sm"
                              variant={imported ? 'outline' : 'default'}
                              disabled={busy}
                              onClick={() => {
                                if (imported) {
                                  onProjectSelected?.(imported);
                                  onOpenChange(false);
                                  return;
                                }
                                void importFromGitHub(repository.fullName);
                              }}
                            >
                              {imported ? 'Use' : 'Import'}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="mx-3 rounded-lg border border-dashed p-8 text-center">
                      <GitBranchIcon className="text-muted-foreground mx-auto size-5" />
                      <p className="mt-2 text-sm font-medium">No repositories found</p>
                      <p className="text-muted-foreground mt-1 text-xs">
                        Check the OAuth app’s organization access, or try another search.
                      </p>
                    </div>
                  )}
                  {repositories.data?.truncated ? (
                    <p className="text-muted-foreground px-3 pt-3 text-[11px]">
                      Showing the 500 most recently updated repositories.
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <div className="mx-auto flex min-h-[390px] w-full max-w-md flex-col justify-center px-6 py-8">
                <div className="bg-muted mb-4 flex size-10 items-center justify-center rounded-lg">
                  <GithubLogoIcon className="size-5" weight="fill" />
                </div>
                <h3 className="text-base font-semibold">
                  {connection.data?.oauthConfigured
                    ? 'Continue with GitHub'
                    : 'GitHub OAuth setup required'}
                </h3>
                <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
                  {connection.data?.oauthConfigured
                    ? 'Sign in on GitHub, approve access once, and return here automatically to choose a repository.'
                    : 'An administrator must configure Vora’s GitHub OAuth app before users can connect.'}
                </p>

                <div className="bg-muted/60 mt-4 flex gap-2 rounded-lg px-3 py-2.5 text-xs leading-relaxed">
                  <ShieldCheckIcon className="mt-0.5 size-3.5 shrink-0" />
                  <p>
                    {connection.data?.oauthConfigured
                      ? 'Vora stores the resulting OAuth credential encrypted on the server. No personal access token is required.'
                      : 'Set VORA_GITHUB_CLIENT_ID and VORA_GITHUB_CLIENT_SECRET on the API, then restart it.'}
                  </p>
                </div>

                {error ? (
                  <p role="alert" className="text-destructive mt-3 text-xs">
                    {error}
                  </p>
                ) : null}

                {connection.data?.oauthConfigured ? (
                  <Button
                    className="mt-5"
                    render={<a href="/api/v1/integrations/github/oauth/start" />}
                  >
                    <GithubLogoIcon className="size-4" weight="fill" />
                    Continue with GitHub
                  </Button>
                ) : (
                  <Button type="button" className="mt-5" disabled>
                    GitHub OAuth is not configured
                  </Button>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent value="manual" className="min-h-[390px] p-6">
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor={typeId}>Source</Label>
                <NativeSelect
                  id={typeId}
                  className="w-full"
                  value={sourceType}
                  disabled={busy}
                  onChange={(event) => {
                    setSourceType(event.target.value as ProjectSourceType);
                    setRemoteUrl('');
                    setError(null);
                    setStatus(null);
                  }}
                >
                  <NativeSelectOption value="local">Local Git repository</NativeSelectOption>
                  <NativeSelectOption value="gitlab">GitLab</NativeSelectOption>
                  <NativeSelectOption value="git_https">Git over HTTPS</NativeSelectOption>
                  <NativeSelectOption value="git_ssh">Git over SSH</NativeSelectOption>
                </NativeSelect>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor={sourceId}>{sourceLabel(sourceType)}</Label>
                <Input
                  id={sourceId}
                  value={remoteUrl}
                  disabled={busy}
                  placeholder={
                    sourceType === 'local'
                      ? '/Users/me/code/project'
                      : sourceType === 'git_ssh'
                        ? 'git@gitlab.com:owner/project.git'
                        : 'https://gitlab.com/owner/project.git'
                  }
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => {
                    const value = event.target.value;
                    setRemoteUrl(value);
                    if (!name.trim()) {
                      const inferred = value
                        .replace(/\/+$/, '')
                        .split(/[/:]/)
                        .at(-1)
                        ?.replace(/\.git$/, '');
                      if (inferred) {
                        setName(inferred);
                        if (!slugTouched) setSlug(slugify(inferred));
                      }
                    }
                  }}
                />
                {sourceType === 'local' ? (
                  <p className="text-muted-foreground text-[11px] leading-snug">
                    The canonical path must be inside <code>VORA_ALLOWED_LOCAL_ROOTS</code>.
                  </p>
                ) : null}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={nameId}>Project name</Label>
                  <Input
                    id={nameId}
                    value={name}
                    disabled={busy}
                    placeholder="My project"
                    onChange={(event) => {
                      setName(event.target.value);
                      if (!slugTouched) setSlug(slugify(event.target.value));
                    }}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={slugId}>Slug</Label>
                  <Input
                    id={slugId}
                    value={slug}
                    disabled={busy}
                    placeholder="my-project"
                    onChange={(event) => {
                      setSlugTouched(true);
                      setSlug(slugify(event.target.value));
                    }}
                  />
                </div>
              </div>

              <div className="grid gap-1.5">
                <Label htmlFor={branchId}>Default branch (optional)</Label>
                <Input
                  id={branchId}
                  value={defaultBranch}
                  disabled={busy}
                  placeholder="Auto-detect"
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setDefaultBranch(event.target.value)}
                />
              </div>

              {error ? (
                <p role="alert" className="text-destructive text-xs">
                  {error}
                </p>
              ) : null}
              {status && !error ? (
                <p role="status" className="text-muted-foreground text-xs">
                  {status}
                </p>
              ) : null}
            </div>

            <DialogFooter className="mt-5">
              <Button type="button" variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button type="button" disabled={busy} onClick={() => void submitManual()}>
                {busy ? 'Adding…' : 'Add repository'}
              </Button>
            </DialogFooter>
          </TabsContent>
        </Tabs>

        {error && connection.data?.connected && tab === 'github' ? (
          <div
            role="alert"
            className={cn(
              'border-border/70 bg-background absolute inset-x-0 bottom-0 border-t px-6 py-2 text-xs',
              'text-destructive',
            )}
          >
            {error}
          </div>
        ) : null}
        {importRepository.isSuccess ? (
          <span className="sr-only" role="status">
            <CheckCircleIcon /> Repository imported
          </span>
        ) : null}
        <AlertDialog open={disconnectOpen} onOpenChange={setDisconnectOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Disconnect GitHub?</AlertDialogTitle>
              <AlertDialogDescription>
                Existing task history stays available, but private clone, push, and pull request
                actions stop working until GitHub is reconnected.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={disconnectGitHub.isPending}>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={disconnectGitHub.isPending}
                onClick={() => {
                  setError(null);
                  void disconnectGitHub
                    .mutateAsync()
                    .then(() => setDisconnectOpen(false))
                    .catch((caught) => {
                      setError(errorMessage(caught, 'GitHub could not be disconnected.'));
                      setDisconnectOpen(false);
                    });
                }}
              >
                {disconnectGitHub.isPending ? 'Disconnecting…' : 'Disconnect'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
