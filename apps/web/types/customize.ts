export type CustomizeScope = 'self' | 'team';

export type CustomizeKindFilter = 'all' | 'plugin' | 'mcp' | 'skill';

export type CustomizeIntegrationKind = 'plugin' | 'mcp' | 'skill';

export type CustomizeIntegrationStatus = 'connected' | 'available' | 'coming-soon';

export type CustomizeIntegrationBrand =
  | 'github'
  | 'gitlab'
  | 'slack'
  | 'microsoft-teams'
  | 'notion'
  | 'linear'
  | 'sentry'
  | 'datadog'
  | 'generic';

export interface CustomizeRepository {
  id: string;
  label: string;
}

export interface CustomizeIntegration {
  id: string;
  name: string;
  description?: string;
  category: string;
  kind: CustomizeIntegrationKind;
  brand: CustomizeIntegrationBrand;
  status: CustomizeIntegrationStatus;
  verified?: boolean;
  connectedAccount?: string;
  scope: CustomizeScope;
  /** Empty means all repositories. */
  repositoryIds: string[];
  readOnly?: boolean;
}
