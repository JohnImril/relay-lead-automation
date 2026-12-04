# Relay — Lead Automation Demo

Relay is an interactive workspace for submitting synthetic leads and following them from intake to a recorded outcome. It demonstrates authenticated webhooks, input validation, SQLite persistence, idempotency, and automatic retries. It is a personal engineering demo. Follow-up notifications are simulated and recorded as local receipts.

![Relay lead operations workspace](docs/screenshots/dashboard.jpg)

[Mobile workspace](docs/screenshots/mobile.jpg) · [Retry timeline](docs/screenshots/retry-details.jpg) · [Public demo readiness](docs/public-demo.md)

## Run locally

From the repository root, with Node.js 24.14 or newer:

```sh
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000) if the browser does not open automatically. Use `npm start` to run the server without opening a browser. Press Ctrl+C to stop it. A local `.env` is optional. Copy [the example](.env.example) if you need a different port or want to set a private webhook token.

1. On a fresh database, click **Run Demo**. Six API requests produce four leads, one duplicate response, and one validation rejection.
2. Open **Demo Taylor** to see a simulated failure, a three-second retry, and completion on the second attempt. **Demo Casey** demonstrates a permanent failure. **Demo Morgan** demonstrates high priority.
3. Submit a fictional lead using an `@example.com` email. Use **Automation activity** to inspect validation, retry, and completion events.
4. Use **Reset Demo Data** to clear the local demo database when you are ready to start over.

## Architecture

```text
Browser form / Run Demo            External webhook
Session cookie + CSRF              Bearer token
                       \          /
                         POST /api/leads
                                  |
                 Zod validation + idempotency
                                  |
                       SQLite + persisted queue
                                  |
             Single worker → classification → mock receipt
                                  |
                    Dashboard + workflow timeline
```

- **Intake.** The browser sends an authenticated, same-origin request. Webhook clients use a private bearer token and JSON requests. The API enforces a strict payload schema and an 8 KiB body limit.
- **Idempotency.** The API compares the supplied key and a hash of the normalized payload. A new key returns `202`. Replaying the same key and payload returns `200` with the existing lead ID. Reusing a key with a different payload returns `409`. A new key creates a new lead, even for the same email address.
- **Retries.** A single worker processes the persisted queue. Transient failures can retry after three and six seconds up to a total of three attempts. Permanent failures stop immediately. The worker reuses a saved classification on retry and recovers interrupted work after restart.
- **Persistence.** SQLite stores leads, attempts, retry schedules, activity, and mock receipts in `data/leads.sqlite`. A successful receipt and its completed state are committed together. The dashboard shows the latest 100 leads and 100 events, while lead details show their workflow history.
- **Classification and delivery.** Rules-based classification is the default. An optional OpenAI classifier is for private local use and requires explicit opt-in. The app never sends email or writes to a CRM.

### Webhook contract

Send `POST /api/leads` with `Content-Type: application/json`, `Authorization: Bearer <your-local-token>`, and an `Idempotency-Key` of 8–100 letters, digits, underscores, or hyphens. Reuse that key and the same payload for retries. For a local smoke test, run `npm run demo` in a second terminal while Relay is running.

```json
{
  "name": "Demo Avery",
  "email": "avery@example.com",
  "source": "webhook",
  "message": "Please help automate our lead intake.",
  "scenario": "success"
}
```

Accepted sources are `website`, `referral`, `campaign`, and `webhook`. Set `scenario` to `retry` or `failure` to simulate a temporary or permanent notification failure. For local use, Relay generates a secret in `data/webhook-token.txt` if `WEBHOOK_TOKEN` is absent. Keep it out of client code and version control.

## Development

```sh
npm run format:check
npm test
```

Run `npm run format` to apply Prettier. The test suite covers HTTP authentication, input validation, idempotency, retry backoff, persistence, workflow details, and reset. The GitHub Actions workflow runs installation, formatting checks, and tests on pull requests and pushes to `main`.

- `src/core.js` — validation, workflow engine, SQLite, and classifier adapters.
- `src/server.js` — HTTP routes, browser session, webhook authentication, and worker startup.
- `public/` — browser UI, API client, demo scenarios, and presentation helpers.
- `test/` — engine and HTTP integration tests.

## Hosted demo status

Relay currently listens on loopback and is designed for local use. The browser session and SQLite database are shared within one server process. An unrestricted public deployment requires visitor isolation, bounded resources, and a deployment-specific access policy. See the [public demo readiness notes](docs/public-demo.md) for the release checks and hosting options.
