export function createApi(onSession) {
  let csrf = "";

  async function connect() {
    const response = await fetch("/api/session");
    if (!response.ok) throw Error("Cannot establish local session.");
    const config = await response.json();
    csrf = config.csrf;
    onSession(config);
  }
  async function api(path, { method = "GET", body, key } = {}, recover = true) {
    if (!csrf) await connect();
    let response;
    try {
      response = await fetch(path, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": csrf,
          ...(key ? { "Idempotency-Key": key } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw Error(
        "Server unavailable. Keep the server running with npm run dev. Retry safely with the same form data.",
      );
    }
    if (response.status === 401 && recover) {
      await connect();
      return api(path, { method, body, key }, false);
    }
    const data = await response.json();
    return { status: response.status, ...data };
  }

  return api;
}
