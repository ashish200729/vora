# Plugins

The API implements a plugin registry for `mcp_stdio` and `mcp_http` records. Plugins may be global or associated with a project and can store endpoint/command configuration, arguments, enabled state, and registered tool metadata.

Available operations:

- Create, list, read, update, and delete plugins.
- Validate a stdio record has a command.
- Test an HTTP record with a five-second server-side GET.
- Register and list tool definitions with JSON input schema and permission category.

Current limits:

- Plugins and registered tools are not connected to `AgentLoop`; runs cannot invoke them.
- Stdio testing validates configuration only and does not launch the command.
- HTTP testing does not perform MCP capability negotiation.
- There is no automatic tool discovery, secret injection, process supervision, or per-plugin network policy.
- Plugin commands/endpoints are trusted-operator inputs. HTTP tests can reach addresses visible to the API service.

Treat this as persistence and management infrastructure, not a complete plugin runtime.
