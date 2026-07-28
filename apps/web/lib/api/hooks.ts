'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { ApiError, api, createIdempotencyKey } from './client';
import type {
  Artifact,
  Automation,
  AutomationExecution,
  CodebaseSearchResult,
  CodebaseTree,
  CreateAutomationInput,
  CreateProviderInput,
  CreateProjectInput,
  CreateRunInput,
  GitHubConnection,
  GitHubImportResult,
  GitHubRepositoryList,
  StartTaskInput,
  StartTaskResponse,
  CreateTaskInput,
  ListResponse,
  Plugin,
  Project,
  ProjectDetail,
  ProjectEnvironment,
  ProjectSourceValidation,
  Provider,
  ProviderModel,
  RepositoryFile,
  RepositoryIndex,
  RepositoryKnowledge,
  RepositorySymbol,
  Run,
  RunApproval,
  SecretMetadata,
  Task,
  TaskMessage,
} from './types';

export const apiKeys = {
  projects: ['projects'] as const,
  project: (id: string) => ['projects', id] as const,
  tasks: ['tasks'] as const,
  task: (id: string) => ['tasks', id] as const,
  messages: (taskId: string) => ['tasks', taskId, 'messages'] as const,
  runs: (taskId?: string) => ['runs', taskId ?? 'all'] as const,
  providers: ['providers'] as const,
  models: ['models'] as const,
  plugins: ['plugins'] as const,
  secrets: ['secrets'] as const,
  environment: (projectId: string) => ['projects', projectId, 'environment'] as const,
  artifacts: (taskId: string) => ['artifacts', taskId] as const,
  approval: (runId: string) => ['runs', runId, 'approval'] as const,
  automations: (projectId?: string) => ['automations', projectId ?? 'all'] as const,
  executions: (automationId: string) => ['automations', automationId, 'executions'] as const,
  codebase: (projectId: string, resource: string, value?: string) =>
    ['codebase', projectId, resource, value ?? ''] as const,
  github: ['integrations', 'github'] as const,
  githubRepositories: ['integrations', 'github', 'repositories'] as const,
};

export function useProjects() {
  return useQuery({
    queryKey: apiKeys.projects,
    queryFn: () => api.get<ListResponse<Project>>('projects').then((data) => data.items),
  });
}

export function useProject(projectId?: string | null) {
  return useQuery({
    queryKey: apiKeys.project(projectId ?? ''),
    queryFn: () => api.get<ProjectDetail>(`projects/${projectId}`),
    enabled: !!projectId,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProjectInput) => api.post<Project>('projects', input),
    onSuccess: (project) => {
      queryClient.setQueryData(apiKeys.project(project.id), project);
      void queryClient.invalidateQueries({ queryKey: apiKeys.projects });
    },
  });
}

export function useValidateProjectSource() {
  return useMutation({
    mutationFn: (source: CreateProjectInput['source']) =>
      api.post<ProjectSourceValidation>('projects/validate', {
        type: source.type,
        remoteUrl: source.remoteUrl,
      }),
  });
}

export function useGitHubConnection() {
  return useQuery({
    queryKey: apiKeys.github,
    queryFn: () => api.get<GitHubConnection>('integrations/github'),
  });
}

export function useDisconnectGitHub() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.delete('integrations/github'),
    onSuccess: () => {
      queryClient.setQueryData<GitHubConnection>(apiKeys.github, {
        connected: false,
        oauthConfigured: true,
        account: null,
        connectedAt: null,
      });
      queryClient.removeQueries({ queryKey: apiKeys.githubRepositories });
      void queryClient.invalidateQueries({ queryKey: apiKeys.projects });
    },
  });
}

export function useGitHubRepositories(enabled = true) {
  return useQuery({
    queryKey: apiKeys.githubRepositories,
    queryFn: () => api.get<GitHubRepositoryList>('integrations/github/repositories'),
    enabled,
    staleTime: 30_000,
  });
}

export function useImportGitHubRepository() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (fullName: string) =>
      api.post<GitHubImportResult>('integrations/github/repositories/import', { fullName }),
    onSuccess: ({ project }) => {
      queryClient.setQueryData(apiKeys.project(project.id), project);
      void queryClient.invalidateQueries({ queryKey: apiKeys.projects });
      void queryClient.invalidateQueries({ queryKey: apiKeys.codebase(project.id, 'index') });
    },
  });
}

export function useTasks(projectId?: string) {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  return useQuery({
    queryKey: [...apiKeys.tasks, projectId ?? 'all'],
    queryFn: () => api.get<ListResponse<Task>>(`tasks${query}`).then((data) => data.items),
  });
}

export function useTask(taskId: string) {
  return useQuery({
    queryKey: apiKeys.task(taskId),
    queryFn: () => api.get<Task>(`tasks/${taskId}`),
  });
}

export function useTaskMessages(taskId: string) {
  return useQuery({
    queryKey: apiKeys.messages(taskId),
    queryFn: () =>
      api.get<ListResponse<TaskMessage>>(`tasks/${taskId}/messages`).then((data) => data.items),
  });
}

export function useTaskRuns(taskId: string) {
  return useQuery({
    queryKey: apiKeys.runs(taskId),
    queryFn: () => api.get<ListResponse<Run>>(`tasks/${taskId}/runs`).then((data) => data.items),
    refetchInterval: (query) => {
      const runs = query.state.data;
      return runs?.some((run) => !['completed', 'failed', 'cancelled'].includes(run.state))
        ? 2_000
        : false;
    },
  });
}

export function useRuns() {
  return useQuery({
    queryKey: apiKeys.runs(),
    queryFn: () => api.get<ListResponse<Run>>('runs').then((data) => data.items),
    refetchInterval: 5_000,
  });
}

export function useCreateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: CreateTaskInput; idempotencyKey: string }) =>
      api.post<Task>('tasks', input, { idempotencyKey }),
    onSuccess: (task) => {
      queryClient.setQueryData(apiKeys.task(task.id), task);
      void queryClient.invalidateQueries({ queryKey: apiKeys.tasks });
    },
  });
}

export function useStartTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      projectId: string | null;
      prompt: string;
      providerModelId?: string;
      pluginIds: string[];
      skillIds?: string[];
      mode?: CreateTaskInput['mode'];
      metadata?: Record<string, unknown>;
    }) => {
      const mode = input.mode ?? (input.projectId ? 'build' : 'explore');
      if (!input.projectId && (mode === 'build' || mode === 'fix' || mode === 'review')) {
        throw new ApiError(
          400,
          'PROJECT_REQUIRED',
          'Select a repository for build, fix, or review tasks.',
        );
      }
      const title = input.prompt.length > 80 ? `${input.prompt.slice(0, 77)}...` : input.prompt;
      return api.post<StartTaskResponse>(
        'tasks/start',
        {
          projectId: input.projectId,
          title,
          prompt: input.prompt,
          mode,
          metadata: {
            ...input.metadata,
            pluginIds: input.pluginIds,
            skillIds: input.skillIds ?? [],
          },
          providerModelId: input.providerModelId || undefined,
          runMetadata: {
            ...input.metadata,
            pluginIds: input.pluginIds,
            skillIds: input.skillIds ?? [],
          },
        } satisfies StartTaskInput,
        { idempotencyKey: createIdempotencyKey('task-start') },
      );
    },
    onSuccess: ({ task }) => {
      queryClient.setQueryData(apiKeys.task(task.id), task);
      void queryClient.invalidateQueries({ queryKey: apiKeys.tasks });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, input }: { taskId: string; input: Partial<CreateTaskInput> }) =>
      api.patch<Task>(`tasks/${taskId}`, input),
    onMutate: async ({ taskId, input }) => {
      await queryClient.cancelQueries({ queryKey: apiKeys.tasks });
      const previous = queryClient.getQueriesData<Task[]>({ queryKey: apiKeys.tasks });
      queryClient.setQueriesData<Task[]>({ queryKey: apiKeys.tasks }, (tasks) =>
        tasks?.map((task) => (task.id === taskId ? { ...task, ...input } : task)),
      );
      queryClient.setQueryData<Task>(apiKeys.task(taskId), (task) =>
        task ? { ...task, ...input } : task,
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      for (const [key, data] of context?.previous ?? []) queryClient.setQueryData(key, data);
    },
    onSettled: (_data, _error, { taskId }) => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.tasks });
      void queryClient.invalidateQueries({ queryKey: apiKeys.task(taskId) });
    },
  });
}

export function useAddMessage(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { content: string; role?: TaskMessage['role']; runId?: string }) =>
      api.post<TaskMessage>(`tasks/${taskId}/messages`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeys.messages(taskId) }),
  });
}

export function useCreateRun(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ input, idempotencyKey }: { input: CreateRunInput; idempotencyKey: string }) =>
      api.post<Run>(`tasks/${taskId}/runs`, input, { idempotencyKey }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeys.runs(taskId) }),
  });
}

export function useRunAction(taskId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      runId,
      action,
      reason,
    }: {
      runId: string;
      action: 'cancel' | 'retry' | 'approve' | 'reject' | 'publish';
      reason?: string;
    }) => api.post<Run>(`runs/${runId}/${action}`, reason ? { reason } : {}),
    onSuccess: (_run, { runId }) => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.runs(taskId) });
      void queryClient.invalidateQueries({ queryKey: apiKeys.approval(runId) });
    },
  });
}

export function usePendingApproval(runId?: string | null) {
  return useQuery({
    queryKey: apiKeys.approval(runId ?? ''),
    queryFn: () => api.get<RunApproval>(`runs/${runId}/approval`),
    enabled: Boolean(runId),
    retry: false,
  });
}

export function useProviders() {
  return useQuery({
    queryKey: apiKeys.providers,
    queryFn: () => api.get<ListResponse<Provider>>('providers').then((data) => data.items),
  });
}

export function useCreateProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateProviderInput) => api.post<Provider>('providers', input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.providers });
      void queryClient.invalidateQueries({ queryKey: apiKeys.models });
      void queryClient.invalidateQueries({ queryKey: apiKeys.secrets });
    },
  });
}

export function useUpdateProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      providerId,
      input,
    }: {
      providerId: string;
      input: Partial<CreateProviderInput>;
    }) => api.patch<Provider>(`providers/${providerId}`, input),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.providers });
      void queryClient.invalidateQueries({ queryKey: apiKeys.models });
      void queryClient.invalidateQueries({ queryKey: apiKeys.secrets });
    },
  });
}

export function useDeleteProvider() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (providerId: string) => api.delete(`providers/${providerId}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.providers });
      void queryClient.invalidateQueries({ queryKey: apiKeys.models });
      void queryClient.invalidateQueries({ queryKey: apiKeys.secrets });
    },
  });
}

export function useTestProvider() {
  return useMutation({
    mutationFn: (providerId: string) =>
      api.post<{ ok: boolean; message?: string }>(`providers/${providerId}/test`, {}),
  });
}

export function useRefreshProviderModels() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (providerId: string) =>
      api
        .post<ListResponse<ProviderModel>>(`providers/${providerId}/models/refresh`, {})
        .then((data) => data.items),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: apiKeys.models });
      void queryClient.invalidateQueries({ queryKey: apiKeys.providers });
    },
  });
}

export function useModels() {
  const providers = useProviders();
  return useQuery({
    queryKey: [...apiKeys.models, ...(providers.data?.map((provider) => provider.id) ?? [])],
    enabled: providers.isSuccess,
    queryFn: async () => {
      const enabledProviders = (providers.data ?? []).filter((provider) => provider.enabled);
      const results = await Promise.allSettled(
        enabledProviders.map(async (provider) => ({
          provider,
          models: await api
            .get<ListResponse<ProviderModel>>(`providers/${provider.id}/models`)
            .then((data) => data.items),
        })),
      );
      return results.flatMap((result) =>
        result.status === 'fulfilled'
          ? result.value.models
              .filter((model) => model.enabled)
              .map((model) => ({ ...model, provider: result.value.provider }))
          : [],
      );
    },
  });
}

export function usePlugins() {
  return useQuery({
    queryKey: apiKeys.plugins,
    queryFn: () => api.get<ListResponse<Plugin>>('plugins').then((data) => data.items),
  });
}

export function useCreatePlugin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: {
      name: string;
      type: Plugin['type'];
      endpoint?: string | null;
      command?: string | null;
      args?: unknown[];
      projectId?: string | null;
      enabled?: boolean;
    }) => api.post<Plugin>('plugins', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeys.plugins }),
  });
}

export function useUpdatePlugin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ pluginId, input }: { pluginId: string; input: Partial<Plugin> }) =>
      api.patch<Plugin>(`plugins/${pluginId}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeys.plugins }),
  });
}

export function useDeletePlugin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (pluginId: string) => api.delete(`plugins/${pluginId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: apiKeys.plugins }),
  });
}

export function useSecrets() {
  return useQuery({
    queryKey: apiKeys.secrets,
    queryFn: () => api.get<ListResponse<SecretMetadata>>('secrets').then((data) => data.items),
  });
}

export function useEnvironment(projectId?: string | null) {
  return useQuery({
    queryKey: apiKeys.environment(projectId ?? ''),
    queryFn: () => api.get<ProjectEnvironment | null>(`projects/${projectId}/environment`),
    enabled: !!projectId,
  });
}

export function useTaskArtifacts(taskId: string) {
  return useQuery({
    queryKey: apiKeys.artifacts(taskId),
    queryFn: () =>
      api
        .get<ListResponse<Artifact>>(`artifacts?taskId=${encodeURIComponent(taskId)}`)
        .then((data) => data.items),
  });
}

export function useCodebaseTree(projectId?: string | null) {
  return useQuery({
    queryKey: apiKeys.codebase(projectId ?? '', 'tree'),
    queryFn: () => api.get<CodebaseTree>(`projects/${projectId}/codebase/tree`),
    enabled: !!projectId,
    retry: false,
  });
}

export function useCodebaseFiles(projectId?: string | null) {
  return useQuery({
    queryKey: apiKeys.codebase(projectId ?? '', 'files'),
    queryFn: () =>
      api
        .get<ListResponse<RepositoryFile>>(`projects/${projectId}/codebase/files`)
        .then((data) => data.items),
    enabled: !!projectId,
    retry: false,
  });
}

export function useCodebaseSearch(projectId: string | null, query: string) {
  return useQuery({
    queryKey: apiKeys.codebase(projectId ?? '', 'search', query),
    queryFn: () =>
      api.get<CodebaseSearchResult>(
        `projects/${projectId}/codebase/search?query=${encodeURIComponent(query)}`,
      ),
    enabled: !!projectId && query.trim().length > 0,
    retry: false,
  });
}

export function useCodebaseSymbols(projectId?: string | null) {
  return useQuery({
    queryKey: apiKeys.codebase(projectId ?? '', 'symbols'),
    queryFn: () =>
      api
        .get<ListResponse<RepositorySymbol>>(`projects/${projectId}/codebase/symbols`)
        .then((data) => data.items),
    enabled: !!projectId,
    retry: false,
  });
}

export function useCodebaseKnowledge(projectId?: string | null) {
  return useQuery({
    queryKey: apiKeys.codebase(projectId ?? '', 'knowledge'),
    queryFn: () =>
      api
        .get<ListResponse<RepositoryKnowledge>>(`projects/${projectId}/codebase/knowledge`)
        .then((data) => data.items),
    enabled: !!projectId,
  });
}

export function useIndexProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) => api.post(`projects/${projectId}/index`, {}),
    onSuccess: (_data, projectId) => {
      void queryClient.invalidateQueries({ queryKey: ['codebase', projectId] });
      void queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'index-status'] });
    },
  });
}

export function useIndexStatus(projectId?: string | null) {
  return useQuery({
    queryKey: ['projects', projectId, 'index-status'],
    queryFn: () =>
      api.get<{
        projectId: string;
        status: string;
        indexedCommit: string | null;
        latest: RepositoryIndex | null;
      }>(`projects/${projectId}/index/status`),
    enabled: !!projectId,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'running' ? 2000 : false;
    },
  });
}

export function useAutomations(projectId?: string) {
  const query = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
  return useQuery({
    queryKey: apiKeys.automations(projectId),
    queryFn: () =>
      api.get<ListResponse<Automation>>(`automations${query}`).then((data) => data.items),
  });
}

export function useCreateAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateAutomationInput) => api.post<Automation>('automations', input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['automations'] }),
  });
}

export function useUpdateAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CreateAutomationInput> }) =>
      api.patch<Automation>(`automations/${id}`, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['automations'] }),
  });
}

export function useDeleteAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.delete(`automations/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['automations'] }),
  });
}

export function useRunAutomation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      api.post<AutomationExecution>(`automations/${id}/run`, { triggerPayload: {} }),
    onSuccess: (_data, id) => {
      void queryClient.invalidateQueries({ queryKey: ['automations'] });
      void queryClient.invalidateQueries({ queryKey: apiKeys.executions(id) });
    },
  });
}

export function useAutomationExecutions(automationId?: string | null) {
  return useQuery({
    queryKey: apiKeys.executions(automationId ?? ''),
    queryFn: () =>
      api
        .get<ListResponse<AutomationExecution>>(`automations/${automationId}/executions`)
        .then((data) => data.items),
    enabled: !!automationId,
  });
}
