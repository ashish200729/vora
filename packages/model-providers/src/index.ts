import { AnthropicProvider, type AnthropicProviderConfig } from './anthropic.js';
import { FakeProvider, type FakeProviderConfig } from './fake.js';
import { GoogleProvider, type GoogleProviderConfig } from './google.js';
import { OllamaProvider, type OllamaProviderConfig } from './ollama.js';
import {
  OpenAICompatibleProvider,
  type OpenAICompatibleProviderConfig,
  OpenAIProvider,
  type OpenAIProviderConfig,
} from './openai.js';
import type { ModelProvider } from './types.js';

export * from './anthropic.js';
export * from './errors.js';
export * from './fake.js';
export * from './google.js';
export * from './ollama.js';
export * from './openai.js';
export * from './retry.js';
export * from './types.js';

export type ModelProviderConfig =
  | ({ provider: 'openai' } & OpenAIProviderConfig)
  | ({ provider: 'anthropic' } & AnthropicProviderConfig)
  | ({ provider: 'google' } & GoogleProviderConfig)
  | ({ provider: 'openai_compatible' } & OpenAICompatibleProviderConfig)
  | ({ provider: 'ollama' } & OllamaProviderConfig)
  | ({ provider: 'fake' } & FakeProviderConfig);

export function createModelProvider(config: ModelProviderConfig): ModelProvider {
  switch (config.provider) {
    case 'openai':
      return new OpenAIProvider(config);
    case 'anthropic':
      return new AnthropicProvider(config);
    case 'google':
      return new GoogleProvider(config);
    case 'openai_compatible':
      return new OpenAICompatibleProvider(config);
    case 'ollama':
      return new OllamaProvider(config);
    case 'fake':
      return new FakeProvider(config);
  }
}
