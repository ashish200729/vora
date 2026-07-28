# Automations

Automations store a project, trigger type, trigger configuration, concurrency policy, task template, enabled state, and next run time.

## Implemented behavior

- `POST /api/v1/automations/:id/run` manually creates a task, queued run, execution record, and outbox event.
- The worker scans due automations once per minute.
- Cron scheduling uses five UTC fields and supports `*`, ranges, lists, and steps.
- `skip_if_running` records a skipped fire.
- `replace_existing` requests cancellation of active automation runs.
- Execution history is queryable through the API.

`taskTemplate.prompt` is required when an automation fires. `title` defaults to the automation name and `mode` defaults to `build`.

## Current limits

Although `manual`, `cron`, `webhook`, and `github_event` are accepted trigger values, there are no inbound webhook or GitHub-event HTTP routes. Only manual invocation and due records with a valid cron expression are operational.

`allow` and `queue` currently have no distinct scheduler handling. Cron expressions do not support seconds, names, macros, time zones, or advanced day semantics. Scheduling is minute-granularity UTC.

Automation-created runs use the same project workspace, model, verification, approval, patch, and optional GitHub draft-PR flow as manually created runs. The automation task template must still provide a valid mode and any project/provider prerequisites that mode requires.
