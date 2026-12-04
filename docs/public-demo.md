# Public demo readiness

The source code can be reviewed on GitHub. The current application is a single-user local demo and should stay on loopback until hosted-mode controls are in place. Keep the Node.js worker and SQLite for the hosted version.

| Surface | Current behavior | Public release requirement |
| --- | --- | --- |
| Run Demo and manual intake | Both issue real writes. Session issuance is shared and repeated demo runs create new batches. | Scope each visitor's workflow, dashboard, activity, and replay keys. Apply limits to creation and demo runs. Prefer predefined synthetic inputs on anonymous access. |
| Reset Demo Data | Browser requests require a session, CSRF token, and same-origin request. Reset clears all records in the process's SQLite database. | Reset only the requesting visitor's workspace. Keep an administrative global reset separate. |
| Webhook | Bearer authentication and idempotency are already implemented. The local browser can submit to the same intake path using its session. | Keep bearer tokens server-side. Disable external webhook access in the anonymous demo, or expose it separately with credentials and scoped storage. |
| Rate and resources | Requests have an 8 KiB body cap and a ten-second request timeout. Dashboard output is capped, but the queue, database, and event history can grow. | Add per-visitor and global throttles, a maximum queued workload, quotas for retained leads and events, expiry for demo workspaces, and bounded worker and disk usage. |
| Notifications | Follow-ups only produce SQLite mock receipts. The classifier can make a real external API call in private opt-in mode. | Enforce deterministic classification and omit provider credentials from the hosted environment. |
| Exposure | The server binds to loopback and checks a localhost Host and Origin. It has no HTTPS deployment configuration. | Terminate TLS at a trusted proxy, explicitly configure the allowed origin, and use secure session cookies. Keep health and status responses private or minimal. |

A practical next step is a hosted mode with a server-issued workspace identifier and a separate SQLite database per workspace, with finite lifetimes and workspace limits. Another option is to allocate an isolated instance and database to each invited reviewer. Establish the following before opening anonymous access:

- Two separate browser sessions can run concurrent demos. Each sees only its own leads, activity, receipts, and details.
- Resetting one workspace leaves the other workspace intact, even if it has a retry pending.
- Anonymous or unauthorized requests cannot access webhook credentials, cross-workspace records, or the administrative reset.
- Load limits return a bounded response and keep the demo responsive. Expiry reclaims storage even if a visitor never resets.
- Restart preserves active, unexpired demo data and resumes queued retries. The fixed test scenarios emit only mock receipts.

## Hosting options

Use one long-running Node.js process and a persistent volume mounted at the application's `data/` directory. Confirm restart behavior, backup and retention policy, and platform limits before enabling public access. Managed platforms may need an explicit host and port configuration to route traffic into the application.

| Option | Why it fits | Cost notes |
| --- | --- | --- |
| [Railway](https://railway.com/pricing) | Managed Node.js service with [persistent volumes](https://docs.railway.com/volumes/reference). Easiest starting point for a single-instance deployment. | Hobby has a USD 5 minimum with usage above the included amount billed separately. Free-plan limits make it suitable for an experiment. |
| [Fly.io](https://fly.io/pricing/) | One Machine with an attached volume. Supports a single-process deployment and configurable lifecycle. | Compute, storage and egress are metered. Published storage pricing is USD 0.15 per provisioned GB per month. |
| [Render](https://render.com/pricing) | Managed service with a [persistent disk](https://render.com/docs/disks). | A persistent disk requires a paid service. The free web service filesystem is ephemeral. |

Use a private or invited deployment first if reviewer access is needed before hosted-mode isolation is implemented. Each reviewer needs a separate workspace or instance for concurrent use.
