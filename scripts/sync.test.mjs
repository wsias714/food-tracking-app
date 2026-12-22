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
    state: snap("2026-11-01T10:00:00Z", ["e1"]), uiState: {}, saveNow() {}, render() {},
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
