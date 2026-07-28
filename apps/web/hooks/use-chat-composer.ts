'use client';

import { useCallback, useMemo, useRef, useState } from 'react';

import { useModels, useProjects } from '@/lib/api/hooks';
import type { TaskMode } from '@/lib/api/types';
import type { ChatComposerState, ChatSubmitPayload } from '@/types/chat';

export const AUTO_MODEL_ID = 'auto';

interface UseChatComposerOptions {
  initialRepositoryId?: string | null;
  initialModelId?: string;
  requireRepository?: boolean;
  onSubmit?: (payload: ChatSubmitPayload) => void | Promise<void>;
}

export function useChatComposer(options: UseChatComposerOptions = {}) {
  const {
    initialRepositoryId = null,
    initialModelId = AUTO_MODEL_ID,
    requireRepository = false,
    onSubmit,
  } = options;
  const projectsQuery = useProjects();
  const modelsQuery = useModels();

  const [message, setMessage] = useState('');
  const [selectedRepositoryId, setRepositoryIdState] = useState<string | null>(initialRepositoryId);
  const repositoryId = selectedRepositoryId ?? initialRepositoryId;
  const [modelId, setModelId] = useState(initialModelId);
  const [mode, setMode] = useState<TaskMode | undefined>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submitLockRef = useRef(false);

  const repositories = useMemo(
    () =>
      (projectsQuery.data ?? []).map((project) => ({
        id: project.id,
        name: project.name,
        slug: project.slug,
      })),
    [projectsQuery.data],
  );
  const models = useMemo(
    () => [
      { id: AUTO_MODEL_ID, label: 'Automatic', provider: 'Configured worker default' },
      ...(modelsQuery.data ?? []).map((model) => ({
        id: model.id,
        label: model.displayName,
        provider: model.provider.name,
      })),
    ],
    [modelsQuery.data],
  );

  const resolvedModelId = models.some((model) => model.id === modelId)
    ? modelId
    : (models[0]?.id ?? '');

  const setRepositoryId = useCallback((id: string | null) => {
    setRepositoryIdState(id);
  }, []);

  const selectedRepository = useMemo(
    () => repositories.find((repository) => repository.id === repositoryId) ?? null,
    [repositories, repositoryId],
  );

  const selectedModel = useMemo(
    () => models.find((model) => model.id === resolvedModelId),
    [models, resolvedModelId],
  );

  const canSubmit =
    message.trim().length > 0 &&
    !!selectedModel &&
    (!requireRepository || Boolean(selectedRepository)) &&
    !isSubmitting;

  const state: ChatComposerState = {
    message,
    repositoryId,
    modelId: resolvedModelId,
    mode,
  };

  const submit = useCallback(async () => {
    const trimmedMessage = message.trim();
    if (!trimmedMessage || submitLockRef.current) {
      return;
    }

    const payload: ChatSubmitPayload = {
      message: trimmedMessage,
      repositoryId,
      modelId: resolvedModelId,
      mode,
      pluginIds: [],
    };

    submitLockRef.current = true;
    setIsSubmitting(true);

    try {
      await onSubmit?.(payload);
      setMessage('');
    } catch {
      // The owning view presents the API error and keeps the draft intact.
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  }, [message, mode, resolvedModelId, onSubmit, repositoryId]);

  const applyPrompt = useCallback((prompt: string, nextMode?: TaskMode) => {
    setMessage(prompt);
    setMode(nextMode);
  }, []);

  const focusInput = useCallback(() => {
    requestAnimationFrame(() => {
      document.getElementById('chat-composer-input')?.focus();
    });
  }, []);

  return {
    message,
    setMessage,
    repositoryId,
    setRepositoryId,
    modelId: resolvedModelId,
    setModelId,
    mode,
    setMode,
    repositories,
    models,
    projectsQuery,
    modelsQuery,
    requireRepository,
    selectedRepository,
    selectedModel,
    canSubmit,
    isSubmitting,
    state,
    submit,
    applyPrompt,
    focusInput,
  };
}

export type UseChatComposerReturn = ReturnType<typeof useChatComposer>;
