# Model providers

Vora supports bring-your-own-key (BYOK) model providers through the Customize UI and `/api/v1/providers` API.

## Recommended: OpenAI-compatible BYOK

1. Open **Customize** → **Add provider** (or Discover → OpenAI Compatible).
2. Enter:
   - Display name
   - Base URL (for example `https://api.openai.com/v1`, `https://api.groq.com/openai/v1`, or a local gateway)
   - API key
3. Save. Vora encrypts the key with `VORA_MASTER_KEY`, stores the provider, and discovers models from `GET {baseUrl}/models`.
4. Use **Test** and **Refresh models** from provider settings.
5. Start a task and pick a discovered model from the composer.

Bare host URLs automatically receive a `/v1` suffix. Custom paths such as `/openai/v1` are preserved.

## API

```http
POST /api/v1/providers
{
  "name": "My gateway",
  "providerType": "openai_compatible",
  "baseUrl": "https://api.example.com/v1",
  "apiKey": "sk-...",
  "enabled": true,
  "discoverModels": true
}
```

- `apiKey` is write-only. Responses expose `hasApiKey` and never return the secret.
- Rotating a key: `PATCH /api/v1/providers/:id` with a new `apiKey`.
- Models: `GET /api/v1/providers/:id/models` or `POST .../models/refresh`.
- Connection test: `POST /api/v1/providers/:id/test`.

Supported registry types: `openai`, `anthropic`, `google`, `openai_compatible`, `ollama`, `fake`.

## Worker resolution order

1. If `VORA_USE_FAKE_MODEL=true`, use the deterministic fake provider.
2. Otherwise, if the run selects a `providerModelId`, load that provider from PostgreSQL (decrypting its secret) and use it.
3. Otherwise fall back to `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `GOOGLE_API_KEY`.
4. Otherwise fail the run with a configuration error.

The fake provider is never selected implicitly. Set `VORA_USE_FAKE_MODEL=true` only for an
intentional deterministic smoke test.

## Security

- Keys are AES-256-GCM encrypted at rest.
- Private/loopback provider URLs are blocked unless `VORA_ALLOW_PRIVATE_PROVIDER_URLS=true` (enabled by default in local development for Ollama and local gateways).
- Never put API keys in the browser beyond the create/update form; listing endpoints return metadata only.
