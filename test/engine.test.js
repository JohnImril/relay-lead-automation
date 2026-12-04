import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { request } from "node:http";
import { createEngine, classifierFromEnv, ProviderError } from "../src/core.js";
import { makeServer } from "../src/server.js";
const lead = {
  name: "Demo Avery",
  email: "avery@example.com",
  message: "API integration",
  budget: 2500,
};
test("duplicates and conflicting keys do not duplicate lead or notification", async (t) => {
  const engine = createEngine();
  t.after(engine.close);
  const first = engine.submit(lead, "test-key-001");
  assert.equal(first.status, 202);
  assert.deepEqual(engine.submit(lead, "test-key-001"), {
    status: 200,
    id: first.id,
    duplicate: true,
  });
  assert.equal(
    engine.submit({ ...lead, budget: 1 }, "test-key-001").status,
    409,
  );
  await Promise.all([engine.tick(), engine.tick()]);
  await engine.tick();
  assert.equal(engine.snapshot().leads.length, 1);
  assert.equal(engine.snapshot().notifications, 1);
  assert.equal(engine.snapshot().leads[0].category, "priority");
});
test("validation rejects unexpected fields, non-synthetic email and missing keys without retaining PII", (t) => {
  const entries = [];
  const engine = createEngine({ log: (e) => entries.push(e) });
  t.after(engine.close);
  for (const payload of [
    { ...lead, email: "rejected@example.invalid" },
    { ...lead, extra: true },
    { ...lead, budget: -1 },
    {},
  ])
    assert.equal(engine.submit(payload, "test-key-002").status, 400);
  assert.equal(engine.submit(lead, "").status, 400);
  assert.equal(engine.snapshot().leads.length, 0);
  assert.ok(!JSON.stringify(entries).includes("Avery"));
});
test("transient mock failure waits for backoff, succeeds once and retains classification", async (t) => {
  let time = 1000;
  let calls = 0;
  const engine = createEngine({
    now: () => time,
    classify: async () => {
      calls++;
      return "qualified";
    },
  });
  t.after(engine.close);
  engine.submit({ ...lead, scenario: "retry" }, "test-key-003");
  await engine.tick();
  assert.equal(engine.snapshot().leads[0].state, "retrying");
  await engine.tick();
  assert.equal(engine.snapshot().leads[0].attempts, 1);
  time += 1000;
  await engine.tick();
  assert.equal(engine.snapshot().leads[0].state, "completed");
  assert.equal(calls, 1);
  assert.equal(engine.snapshot().notifications, 1);
});
test("provider failure exhausts three attempts with exponential backoff", async (t) => {
  let time = 0;
  const engine = createEngine({
    now: () => time,
    classify: async () => {
      throw new ProviderError("provider_http_error", true);
    },
  });
  t.after(engine.close);
  engine.submit(lead, "test-key-004");
  await engine.tick();
  time = 1000;
  await engine.tick();
  assert.equal(engine.snapshot().leads[0].next_at, 3000);
  time = 3000;
  await engine.tick();
  assert.equal(engine.snapshot().leads[0].state, "failed");
  assert.equal(engine.snapshot().leads[0].attempts, 3);
  assert.equal(engine.snapshot().notifications, 0);
});
test("permanent failure is not retried and arbitrary exception text is not exposed", async (t) => {
  const engine = createEngine({
    classify: async () => {
      throw Error("secret customer@example.com");
    },
  });
  t.after(engine.close);
  engine.submit(lead, "test-key-005");
  await engine.tick();
  await engine.tick();
  assert.equal(engine.snapshot().leads[0].attempts, 1);
  assert.equal(engine.snapshot().leads[0].state, "failed");
  assert.ok(!JSON.stringify(engine.snapshot()).includes("secret"));
});
test("queued and interrupted work survive reopening the database", async () => {
  const directory = mkdtempSync(join(tmpdir(), "relay-test-"));
  const path = join(directory, "db.sqlite");
  try {
    const first = createEngine({ path });
    first.submit(lead, "test-key-006");
    first.close();
    const db = new DatabaseSync(path);
    db.exec("UPDATE leads SET state='running',attempts=1");
    db.close();
    const second = createEngine({ path });
    try {
      await second.tick();
      assert.equal(second.snapshot().leads[0].state, "completed");
      assert.equal(second.snapshot().leads[0].attempts, 2);
    } finally {
      second.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
test("public demo cannot call OpenAI even if credentials and provider are set", async () => {
  const classify = classifierFromEnv(
    {
      PUBLIC_DEMO: "true",
      CLASSIFIER: "openai",
      OPENAI_API_KEY: "test",
      OPENAI_MODEL: "test",
    },
    () => {
      throw Error("network must not run");
    },
  );
  assert.equal(await classify(lead), "priority");
  assert.throws(() =>
    classifierFromEnv({ PUBLIC_DEMO: "false", CLASSIFIER: "openai" }),
  );
});
test("optional OpenAI adapter handles HTTP failures and invalid output", async () => {
  const env = {
    PUBLIC_DEMO: "false",
    CLASSIFIER: "openai",
    OPENAI_API_KEY: "test",
    OPENAI_MODEL: "test",
  };
  for (const [status, transient] of [
    [429, true],
    [503, true],
    [401, false],
  ]) {
    await assert.rejects(
      classifierFromEnv(env, async () => new Response("", { status }))(lead),
      (e) => e instanceof ProviderError && e.transient === transient,
    );
  }
  await assert.rejects(
    classifierFromEnv(env, async () =>
      Response.json({ choices: [{ message: { content: "unexpected" } }] }),
    )(lead),
    /provider_invalid_output/,
  );
  assert.equal(
    await classifierFromEnv(env, async () =>
      Response.json({ choices: [{ message: { content: "qualified" } }] }),
    )(lead),
    "qualified",
  );
});
test("HTTP authentication, validation, limits, idempotency and redacted dashboard", async (t) => {
  const engine = createEngine();
  const token = "test-token-very-long-for-tests";
  const server = makeServer(engine, token);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    engine.close();
  });
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
    "Idempotency-Key": "http-key-001",
  };
  assert.equal(
    (await fetch(url + "/api/leads", { method: "POST" })).status,
    401,
  );
  assert.equal(
    (await fetch(url + "/api/leads", { method: "POST", headers, body: "{" }))
      .status,
    400,
  );
  assert.equal(
    (
      await fetch(url + "/api/leads", {
        method: "POST",
        headers,
        body: JSON.stringify({ ...lead, message: "x".repeat(9000) }),
      })
    ).status,
    413,
  );
  assert.equal(
    (
      await fetch(url + "/api/leads", {
        method: "POST",
        headers,
        body: JSON.stringify(lead),
      })
    ).status,
    202,
  );
  assert.equal(
    (
      await fetch(url + "/api/leads", {
        method: "POST",
        headers,
        body: JSON.stringify(lead),
      })
    ).status,
    200,
  );
  await engine.tick();
  const response = await fetch(url + "/api/status");
  const text = await response.text();
  assert.ok(!text.includes("avery@example.com"));
  assert.ok(!text.includes("Demo Avery"));
  assert.ok(text.includes("completed"));
  assert.equal((await fetch(url)).status, 200);
});

test("urgent rules, source, type and detailed timeline reflect persisted workflow", async (t) => {
  const engine = createEngine();
  t.after(engine.close);
  const result = engine.submit(
    {
      name: "Demo Morgan",
      email: "morgan@example.com",
      source: "referral",
      message: "Urgent API integration ASAP",
    },
    "urgent-key-001",
  );
  await engine.tick();
  const detail = engine.detail(result.id);
  assert.equal(detail.priority, "High");
  assert.equal(detail.type, "Automation");
  assert.equal(detail.source, "referral");
  assert.equal(detail.receipt.lead_id, result.id);
  assert.deepEqual(
    detail.events.map((e) => e.kind),
    [
      "validated",
      "accepted",
      "attempt_started",
      "classified",
      "mock_notified",
      "completed",
    ],
  );
  assert.equal(engine.snapshot(true).leads[0].name, "Demo Morgan");
});

test("reset refuses active processing, then atomically clears only demo records", async (t) => {
  let release;
  const engine = createEngine({
    classify: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  });
  t.after(engine.close);
  engine.submit(lead, "reset-key-001");
  const processing = engine.tick();
  assert.equal(engine.reset().status, 409);
  release("priority");
  await processing;
  assert.equal(engine.reset().status, 200);
  assert.equal(engine.snapshot().leads.length, 0);
  assert.equal(engine.snapshot().notifications, 0);
  assert.equal(engine.snapshot().events[0].kind, "demo_reset");
});

test("HTTP browser session uses real intake, rejects CSRF and supports details/reset", async (t) => {
  const engine = createEngine();
  const server = makeServer(engine, "test-webhook-secret");
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    engine.close();
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await fetch(base + "/api/dashboard")).status, 401);
  assert.equal(
    (
      await fetch(base + "/api/session", {
        headers: { Origin: "https://evil.example" },
      })
    ).status,
    403,
  );
  const badHostStatus = await new Promise((resolve, reject) => {
    const req = request(
      base + "/api/session",
      { headers: { Host: "evil.example" } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });
  assert.equal(badHostStatus, 403);
  const session = await fetch(base + "/api/session");
  const cookie = session.headers.get("set-cookie").split(";")[0];
  const { csrf } = await session.json();
  assert.ok(session.headers.get("set-cookie").includes("HttpOnly"));
  assert.ok(session.headers.get("set-cookie").includes("SameSite=Strict"));
  const headers = {
    Cookie: cookie,
    Origin: base,
    "X-CSRF-Token": csrf,
    "Content-Type": "application/json",
    "Idempotency-Key": "browser-key-001",
  };
  assert.equal(
    (
      await fetch(base + "/api/leads", {
        method: "POST",
        headers: { ...headers, "X-CSRF-Token": "wrong" },
        body: JSON.stringify(lead),
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await fetch(base + "/api/leads", {
        method: "POST",
        headers: { ...headers, Origin: "https://evil.example" },
        body: JSON.stringify(lead),
      })
    ).status,
    403,
  );
  const accepted = await fetch(base + "/api/leads", {
    method: "POST",
    headers,
    body: JSON.stringify(lead),
  });
  assert.equal(accepted.status, 202);
  const { id } = await accepted.json();
  await engine.tick();
  const dashboard = await (
    await fetch(base + "/api/dashboard", { headers: { Cookie: cookie } })
  ).json();
  assert.equal(dashboard.leads[0].state, "completed");
  const detail = await (
    await fetch(base + "/api/leads/" + id, { headers: { Cookie: cookie } })
  ).json();
  assert.equal(detail.lead.email, lead.email);
  assert.ok(detail.events.some((e) => e.kind === "mock_notified"));
  assert.equal(
    (
      await fetch(base + "/api/reset", {
        method: "POST",
        headers: {
          Authorization: "Bearer test-webhook-secret",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ confirm: "reset-demo-data" }),
      })
    ).status,
    401,
  );
  assert.equal(
    (await fetch(base + "/api/reset", { method: "POST", headers, body: "{}" }))
      .status,
    400,
  );
  assert.equal(
    (
      await fetch(base + "/api/reset", {
        method: "POST",
        headers,
        body: JSON.stringify({ confirm: "reset-demo-data" }),
      })
    ).status,
    200,
  );
  assert.equal(engine.snapshot().leads.length, 0);
});

test("completed leads, pending retries and duplicate keys survive restart", async () => {
  const directory = mkdtempSync(join(tmpdir(), "relay-persist-"));
  const path = join(directory, "db.sqlite");
  let time = 0;
  try {
    const engine = createEngine({ path, now: () => time });
    const first = engine.submit(lead, "persist-key-001");
    await engine.tick();
    engine.submit({ ...lead, scenario: "retry" }, "persist-key-002");
    await engine.tick();
    engine.close();
    time = 1000;
    const reopened = createEngine({ path, now: () => time });
    try {
      assert.equal(reopened.detail(first.id).state, "completed");
      assert.equal(reopened.submit(lead, "persist-key-001").duplicate, true);
      await reopened.tick();
      assert.equal(reopened.snapshot().notifications, 2);
      assert.ok(
        reopened.snapshot().leads.every((x) => x.state === "completed"),
      );
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
