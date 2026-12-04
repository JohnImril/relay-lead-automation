import { parseEnv } from "node:util";
import { readFileSync } from "node:fs";
let file = {};
try {
  file = parseEnv(readFileSync(".env", "utf8"));
} catch {}
const env = { ...file, ...process.env };
if (!env.WEBHOOK_TOKEN || env.WEBHOOK_TOKEN.startsWith("replace-"))
  env.WEBHOOK_TOKEN = readFileSync("data/webhook-token.txt", "utf8").trim();
const base = `http://127.0.0.1:${env.PORT || 3000}`;
const prefix = `demo-${Date.now()}`;
const lead = {
  name: "Demo Avery",
  email: "avery@example.com",
  message: "Automate our synthetic API workflow",
  budget: 2500,
  scenario: "success",
};
async function send(label, payload, key) {
  const response = await fetch(`${base}/api/leads`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.WEBHOOK_TOKEN}`,
      "Idempotency-Key": key,
    },
    body: JSON.stringify(payload),
  });
  console.log(label, response.status, await response.json());
}
await send("Normal", lead, `${prefix}-normal`);
await send("Duplicate", lead, `${prefix}-normal`);
await send("Key conflict", { ...lead, budget: 100 }, `${prefix}-normal`);
await send(
  "Transient failure",
  { ...lead, budget: 500, scenario: "retry" },
  `${prefix}-retry`,
);
await send(
  "Permanent failure",
  { ...lead, scenario: "failure" },
  `${prefix}-failure`,
);
await send(
  "Invalid payload",
  { ...lead, email: "invalid" },
  `${prefix}-invalid`,
);
await new Promise((resolve) => setTimeout(resolve, 5000));
const summary = await (await fetch(`${base}/api/status`)).json();
console.log(
  "Final counts:",
  summary.counts,
  "Mock receipts:",
  summary.notifications,
);
