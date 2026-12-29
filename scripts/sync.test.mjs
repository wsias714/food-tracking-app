import test from "node:test";
import assert from "node:assert/strict";

test("food logged while the sync waits on a backup is kept", async () => {
  const entry = (id) => ({ id, name: id });
  const snap = (changedAt, ids) => ({ v: 1, profile: { name: "J" }, targets: {}, plan: null, foods: [], meals: [], log: { d: { entries: ids.map(entry) } }, meta: { changedAt, tomb: {} } });
  const saved = { "berry-dbx-refresh": "r", "berry-synced-once": "1" };
  let uploaded;
  Object.assign(globalThis, {
    localStorage: { getItem: (k) => saved[k] ?? null, setItem: (k, v) => { saved[k] = v; }, removeItem: (k) => { delete saved[k]; } },
    window: { addEventListener() {}, dispatchEvent() {} }, document: { addEventListener() {} },
    state: snap("2026-11-01T10:00:00Z", ["e1"]), uiState: {}, saveNow() {}, render() {}, editing: () => false,
    fetch: async (url, opts) => {
      const arg = JSON.parse(opts.headers?.["Dropbox-API-Arg"] || "null");
      if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "t", expires_in: 3600 });
      if (url.endsWith("/files/download")) return new Response(JSON.stringify(snap("2026-11-01T09:00:00Z", ["e2"])), { headers: { "dropbox-api-result": '{"rev":"1"}' } });
      if (url.endsWith("/files/list_folder")) return Response.json({ entries: [] });
      if (arg.path.startsWith("/backups/")) state.log.d.entries.push(entry("e3"));
      else uploaded = JSON.parse(opts.body);
      return Response.json({ size: 1 });
    },
  });
  const { syncNow, status } = await import("../berry/sync.js");
  await syncNow();
  assert.equal(status.error, "");
  for (const data of [state, uploaded]) assert.deepEqual(data.log.d.entries.map((x) => x.id), ["e1", "e2", "e3"]);
});

test("a revoked login is flagged for reconnect, a busy Dropbox is not, and the log is left alone", async () => {
  const { syncNow, status } = await import("../berry/sync.js");
  const before = JSON.stringify(state);
  const reply = (code, body) => { globalThis.fetch = async () => new Response(body, { status: code }); };
  // the dropbox module keeps the access token from the test above, so the first refusal comes from the API
  reply(503, "busy");
  await syncNow();
  assert.equal(status.expired, false);
  reply(401, '{"error_summary":"expired_access_token/"}');
  await syncNow();
  assert.equal(status.expired, true);
  assert.equal(status.error, "Dropbox sign-in expired.");
  assert.equal(JSON.stringify(state), before);
});

test("food logged while the upload is on its way goes up right after", async () => {
  const { syncNow } = await import("../berry/sync.js");
  const uploads = [];
  globalThis.fetch = async (url, opts) => {
    const arg = JSON.parse(opts.headers?.["Dropbox-API-Arg"] || "null");
    if (url.endsWith("/oauth2/token")) return Response.json({ access_token: "t", expires_in: 3600 });
    if (url.endsWith("/files/download")) return new Response(JSON.stringify(uploads.at(-1) ?? { log: {}, meta: {} }), { headers: { "dropbox-api-result": '{"rev":"1"}' } });
    if (url.endsWith("/files/list_folder")) return Response.json({ entries: [] });
    if (arg?.path === "/data.json") {
      uploads.push(JSON.parse(opts.body));
      if (uploads.length === 1) { state.log.d.entries.push({ id: "e4", name: "e4" }); await syncNow(); }
    }
    return Response.json({ size: 1 });
  };
  await syncNow();
  await new Promise((r) => setTimeout(r, 800));
  assert.deepEqual(uploads.at(-1).log.d.entries.map((x) => x.id), ["e1", "e2", "e3", "e4"]);
});
