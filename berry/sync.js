// Keeps Berry's data in Dropbox Apps/Berry_app/data.json. localStorage stays the working copy (Berry works offline);
// this module merges with the Dropbox copy on open, on return to the app and a few seconds after each change.
// Runs as a module and talks to the app through its globals (state, saveNow, render, uiState, editing).
import { connected, read, write, list, remove, disconnect, startAuth } from "./dropbox.js";
import { merge, restore, addBack, snapshot } from "./merge.js";

const FILE = "/data.json";
const KEEP_BACKUPS = 5;
let busy = false, again = false, timer = null;
export const status = { text: "", at: null, error: "", expired: false };

const dayStamp = () => new Date().toISOString().slice(0, 10);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const mine = () => snapshot(state);

function adopt(m) {
  state.profile = m.profile; state.targets = m.targets; state.plan = m.plan;
  state.foods = m.foods; state.meals = m.meals; state.log = m.log; state.meta = m.meta;
  saveNow();
}

/** Safety copy of what is about to be replaced, at most one per day; the first ever is kept for good. */
async function backup(text, first) {
  const name = first ? "pre-sync.json" : `${dayStamp()}.json`;
  try { await write(`/backups/${name}`, text, null); } catch (e) { if (!e.conflict) throw e; }
  const dated = (await list("/backups")).map((f) => f.name).filter((n) => /^\d{4}-\d\d-\d\d\.json$/.test(n)).sort();
  for (const n of dated.slice(0, Math.max(0, dated.length - KEEP_BACKUPS))) await remove(`/backups/${n}`);
}

export async function syncNow() {
  if (!connected()) return;
  if (busy) { again = true; return; }   // something changed while this one was on its way: go again after it
  busy = true; status.text = "Syncing…"; status.error = ""; notify();
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const remote = await read(FILE);
      status.expired = false;
      const theirs = remote && JSON.parse(remote.text);
      if (remote) {
        if (!localStorage.getItem("berry-synced-once")) await backup(JSON.stringify(mine()), true);
        else if (!same(merge(mine(), theirs), theirs)) await backup(remote.text, false);
      } else if (state.profile) await backup(JSON.stringify(mine()), true);
      else { status.text = "Nothing to sync yet"; return; }
      // Merge only after the backup's wait on Dropbox, so anything logged during it is kept.
      const next = remote ? merge(mine(), theirs) : mine();
      const changed = !same(next, mine());
      if (changed) { adopt(next); if (!uiState.sheet && !editing()) render(); }   // a redraw erases what is being typed
      if (!remote || !same(next, JSON.parse(remote.text))) {
        try { await write(FILE, JSON.stringify(next), remote ? remote.rev : null); } catch (e) { if (e.conflict && attempt < 2) continue; throw e; }
      }
      localStorage.setItem("berry-synced-once", "1");
      status.at = new Date(); status.text = ""; return;
    }
  } catch (e) {
    if (e.auth) status.expired = true;
    status.error = e.auth && !e.scope ? "Dropbox sign-in expired." : e.scope ? "Dropbox needs permission to read files. Disconnect and connect again." : e.message;
    status.text = navigator.onLine ? "Sync problem" : "Offline; changes are kept on this phone";
  } finally {
    busy = false; notify();
    if (again) { again = false; setTimeout(() => void syncNow(), 500); }
  }
}

/** Called after every save: sync a few seconds after the last change. */
export function kick() { clearTimeout(timer); timer = setTimeout(() => void syncNow(), 4000); }
const notify = () => { try { window.dispatchEvent(new Event("berry-sync")); } catch { /* ignore */ } };
export const connect = startAuth;
export const signOut = () => { disconnect(); status.text = ""; status.error = ""; status.at = null; status.expired = false; notify(); };

window.berrySync = { syncNow, kick, status, connect, signOut, connected, restore, addBack };
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void syncNow(); });
window.addEventListener("online", () => void syncNow());
window.dispatchEvent(new Event("berry-sync-ready"));
