'use client';

import { GithubLogoIcon, PlusIcon } from '@phosphor-icons/react';
import { useCallback, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { ChatComposer } from '@/components/chat/composer/chat-composer';
import { ChatWelcome } from '@/components/chat/welcome/chat-welcome';
import { ProjectConfigDialog } from '@/components/projects/project-config-dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { AUTO_MODEL_ID, useChatComposer } from '@/hooks/use-chat-composer';
import { ApiError } from '@/lib/api/client';
import { useStartTask } from '@/lib/api/hooks';
import type { ChatQuickAction, ChatSubmitPayload } from '@/types/chat';

interface ChatHomeViewProps {
  onSubmit?: (payload: ChatSubmitPayload) => void | Promise<void>;
  githubResult?: 'connected' | 'cancelled' | 'permissions' | 'error';
}

export function ChatHomeView({ onSubmit, githubResult }: ChatHomeViewProps) {
  const router = useRouter();
  const startTask = useStartTask();
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [projectDialogOpen, setProjectDialogOpen] = useState(Boolean(githubResult));
  const [projectDialogTab, setProjectDialogTab] = useState<'github' | 'manual'>('github');
  const handleSubmit = useCallback(
    async (payload: ChatSubmitPayload) => {
      setSubmitError(null);
      try {
        if (onSubmit) {
          await onSubmit(payload);
          return;
        }
        const { task } = await startTask.mutateAsync({
          projectId: payload.repositoryId,
          prompt: payload.message,
          providerModelId: payload.modelId === AUTO_MODEL_ID ? undefined : payload.modelId,
          pluginIds: payload.pluginIds,
          skillIds: payload.skillIds,
          mode: payload.mode,
        });
        router.push(`/tasks/${task.id}`);
      } catch (error) {
        setSubmitError(
          error instanceof ApiError
            ? error.code === 'PROJECT_REQUIRED'
              ? 'Select a repository before starting the task.'
              : error.message
            : 'The task could not be started. Please try again.',
        );
        throw error;
      }
    },
    [onSubmit, router, startTask],
  );
  const composer = useChatComposer({ onSubmit: handleSubmit, requireRepository: true });

  useEffect(() => {
    if (githubResult) window.history.replaceState(null, '', '/tasks/new');
  }, [githubResult]);

  const handleActionSelect = useCallback(
    (action: ChatQuickAction) => {
      composer.applyPrompt(action.prompt, action.mode);
      composer.focusInput();
    },
    [composer],
  );

  const hasProjects = Boolean(composer.projectsQuery.data?.length);

  return (
    <div className="flex h-full min-h-0 flex-col">
      {composer.projectsQuery.isLoading ? (
        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center gap-4 px-6">
          <Skeleton className="mx-auto h-8 w-64" />
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      ) : composer.projectsQuery.isError ? (
        <div className="m-auto max-w-md px-6 text-center">
          <h1 className="text-lg font-semibold">Vora could not load your repositories</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            Check the API connection, then retry. No task was started.
          </p>
          <Button
            type="button"
            variant="outline"
            className="mt-4"
            onClick={() => void composer.projectsQuery.refetch()}
          >
            Try again
          </Button>
        </div>
      ) : !hasProjects ? (
        <div className="m-auto w-full max-w-lg px-6 text-center">
          <div className="bg-muted mx-auto flex size-11 items-center justify-center rounded-xl">
            <GithubLogoIcon className="size-5" weight="fill" />
          </div>
          <h1 className="mt-5 text-xl font-semibold tracking-tight">Start with a repository</h1>
          <p className="text-muted-foreground mx-auto mt-2 max-w-md text-sm leading-relaxed">
            Connect GitHub and choose a repository, or add a local Git working tree. Vora keeps
            every task, run, and follow-up bound to that codebase.
          </p>
          <Button
            type="button"
            className="mt-6"
            onClick={() => {
              setProjectDialogTab('github');
              setProjectDialogOpen(true);
            }}
          >
            <GithubLogoIcon className="size-4" weight="fill" />
            Connect GitHub
          </Button>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground mx-auto mt-3 flex items-center gap-1.5 text-xs transition-colors"
            onClick={() => {
              setProjectDialogTab('manual');
              setProjectDialogOpen(true);
            }}
          >
            <PlusIcon className="size-3.5" />
            Or add a local or remote repository
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-1 flex-col items-center justify-end overflow-y-auto px-4 pb-8 pt-6 sm:px-8 sm:pb-10 sm:pt-8">
            <ChatWelcome
              onActionSelect={handleActionSelect}
              repositoryName={composer.selectedRepository?.name}
            />
          </div>

          <div className="shrink-0 px-4 pb-5 sm:px-8 sm:pb-6">
            {submitError ? (
              <p role="alert" className="text-destructive mx-auto mb-2 max-w-3xl px-3 text-xs">
                {submitError}
              </p>
            ) : null}
            {!composer.repositoryId && composer.message.trim() ? (
              <p className="text-muted-foreground mx-auto mb-2 max-w-3xl px-3 text-xs">
                Select a repository to start this task.
              </p>
            ) : null}
            <ChatComposer
              composer={composer}
              onAddRepository={() => {
                setProjectDialogTab('github');
                setProjectDialogOpen(true);
              }}
            />
            {composer.modelsQuery.isSuccess && (composer.modelsQuery.data?.length ?? 0) === 0 ? (
              <p className="text-muted-foreground mx-auto mt-2 max-w-3xl px-3 text-center text-[11px]">
                Automatic uses a model key configured on the worker.{' '}
                <Link href="/customize" className="text-foreground underline underline-offset-2">
                  Add a model provider
                </Link>
                .
              </p>
            ) : null}
          </div>
        </>
      )}
      {projectDialogOpen ? (
        <ProjectConfigDialog
          open
          initialTab={projectDialogTab}
          oauthResult={githubResult}
          onOpenChange={setProjectDialogOpen}
          onProjectSelected={(project) => {
            composer.setRepositoryId(project.id);
            composer.focusInput();
          }}
        />
      ) : null}
    </div>
  );
}
