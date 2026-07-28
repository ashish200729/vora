# Source control

Vora supports a first-class GitHub connection for repository discovery, private clone access,
branch pushes, and draft pull requests. Local, GitLab, HTTPS, and SSH repositories can also be
added manually.

## Connect GitHub

1. In **New Task**, choose **Connect GitHub**. The same flow is available from the repository
   selector, **Codebase → Add repository**, and **Customize → GitHub**.
2. Vora redirects to GitHub's OAuth authorization page. Sign in to GitHub if needed and approve the
   requested repository and profile scopes.
3. GitHub redirects back to Vora. Vora verifies the signed state, exchanges the temporary code
   server-side, and revalidates the GitHub identity.
4. Search the verified account's accessible repositories and import one. Vora stores the repository
   source, binds the encrypted credential, and queues its first index.

Users never create or paste personal access tokens. The OAuth credential is encrypted with
`VORA_MASTER_KEY`, is never returned by the API, and remains server-side. Git receives it through a
temporary ask-pass process environment; it is not embedded in clone URLs, command arguments,
repository configuration, or helper files.

## Configure the OAuth app

Create an OAuth App in GitHub and set its authorization callback URL to:

`https://your-vora-origin.example/api/v1/integrations/github/oauth/callback`

Then configure `VORA_WEB_URL`, `VORA_GITHUB_CLIENT_ID`, and
`VORA_GITHUB_CLIENT_SECRET` on the API. `VORA_WEB_URL` must be the public browser origin, not the
internal Compose service name. `VORA_GITHUB_OAUTH_CALLBACK_URL` is optional when the callback is the
default path above. The OAuth client secret is API-only and must never be exposed through a
`NEXT_PUBLIC_` variable.

## Reconnect and disconnect

Reconnecting verifies and encrypts the new OAuth credential before replacing the old one, then
rebinds existing GitHub repository sources to the new credential. Disconnecting deletes the
encrypted credential and clears it from GitHub sources through the database foreign key. Existing
project history remains available, but private clone and publish operations require reconnection.

## GitHub Enterprise Server

Set `VORA_GITHUB_API_URL` to the server's REST API origin and `VORA_GITHUB_WEB_URL` to its web
origin before starting the API. The defaults are `https://api.github.com` and
`https://github.com`.

## Task binding

New coding tasks require an explicit repository selection in the web app. Once a task is created,
its repository context is locked for all follow-up runs. The backend retains no-repository
`explore` and `custom` task compatibility for API clients and older tasks.
