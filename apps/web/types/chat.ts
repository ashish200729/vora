import type { Icon } from '@phosphor-icons/react';
import type { TaskMode } from '@/lib/api/types';

export type ChatIcon = Icon;

export interface ChatRepository {
  id: string;
  name: string;
  slug: string;
}

export interface ChatModel {
  id: string;
  label: string;
  provider: string;
}

export type ChatPluginBrand =
  'workos' | 'linear' | 'jira' | 'asana' | 'notion' | 'sentry' | 'axiom' | 'datadog';

export interface ChatPlugin {
  id: string;
  name: string;
  brand: ChatPluginBrand;
  enabled: boolean;
}

export interface ChatQuickAction {
  id: string;
  title: string;
  prompt: string;
  mode: TaskMode;
  icon: ChatIcon;
  iconClassName: string;
}

export interface ChatSubmitPayload {
  message: string;
  repositoryId: string | null;
  modelId: string;
  mode?: TaskMode;
  pluginIds: string[];
}

export interface ChatComposerState {
  message: string;
  repositoryId: string | null;
  modelId: string;
  mode?: TaskMode;
}
