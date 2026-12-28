import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { openDatabase } from "./learning.js";
import { baseline, isUpgrade, MAX_CATALOG_BYTES, parseCatalog } from "./catalog.js";

export const CATALOG_URL = "https://raw.githubusercontent.com/sassywares/pinkshift/main/catalog/v1.json";
export type CatalogFetch = (url: string, init: RequestInit) => Promise<Response>;
const DAY = 24 * 60 * 60 * 1000;

async function download(request: CatalogFetch, signal: AbortSignal) {
  const response = await request(CATALOG_URL, { method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal });
  signal.throwIfAborted();
  if (response.status !== 200 || response.redirected || response.url !== CATALOG_URL || !response.body ||
      !/^(?:text\/plain|application\/json)(?:;|$)/i.test(response.headers.get("content-type") ?? "") ||
      Number(response.headers.get("content-length")) > MAX_CATALOG_BYTES) throw new Error("Unexpected catalog response");
  const reader = response.body.getReader();
  const buffer = Buffer.alloc(MAX_CATALOG_BYTES);
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return buffer.subarray(0, size);
      if (size + value.length > buffer.length) throw new Error("Oversized capability catalog");
      buffer.set(value, size);
      size += value.length;
    }
  } finally { reader.releaseLock(); }
}

type Database = Awaited<ReturnType<typeof openDatabase>>;

function exclusive<T>(db: Database, run: (db: Database) => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = run(db);
    db.exec("COMMIT");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** One per routing host. An absent transport means cache-only (offline or delegated). */
export class CatalogRefresh {
  private current = baseline;
  private file: string;
  private nextCheck = 0;
  private scheduled?: ReturnType<typeof setImmediate>;
  private active?: AbortController;

  constructor(private directory: string, private request?: CatalogFetch, private interval = DAY, private deadline = 5000) {
    this.file = join(directory, "catalog-v1.json");
    this.loadCache();
  }

  private loadCache() {
    try {
      const fd = openSync(this.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = fstatSync(fd);
        if (!stat.isFile() || stat.size > MAX_CATALOG_BYTES) return;
        const bytes = Buffer.alloc(stat.size);
        if (readSync(fd, bytes, 0, bytes.length, 0) !== bytes.length) return;
        const cached = parseCatalog(bytes);
        if (isUpgrade(cached, this.current)) this.current = cached;
      } finally { closeSync(fd); }
    } catch { /* absent, unreadable or invalid: retain current snapshot */ }
  }

  snapshot() {
    // SDK disposal need not emit shutdown. Nothing repeats or retains an idle host.
    if (this.request && !this.scheduled && !this.active && Date.now() >= this.nextCheck) {
      this.scheduled = setImmediate(() => {
        this.scheduled = undefined;
        void this.check();
      });
    }
    return this.current;
  }

  stop() {
    this.request = undefined;
    if (this.scheduled) clearImmediate(this.scheduled);
    this.scheduled = undefined;
    this.active?.abort();
  }

  private async check() {
    if (!this.request || this.active) return;
    const controller = this.active = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.deadline);
    timeout.unref();
    let db: Database | undefined;
    try {
      mkdirSync(this.directory, { recursive: true, mode: 0o700 });
      db = await openDatabase(join(this.directory, "catalog-refresh.db"));
      controller.signal.throwIfAborted();
      // Short SQLite write transactions serialize root processes. Never hold a
      // lock over the network or reclaim another process's lock by age.
      db.exec("PRAGMA busy_timeout=0");
      const owner = randomUUID();
      const claimed = exclusive(db, db => {
        db.exec("CREATE TABLE IF NOT EXISTS attempt (id INTEGER PRIMARY KEY, owner TEXT, checked INTEGER)");
        this.loadCache();
        const previous = db.prepare("SELECT checked FROM attempt WHERE id=1").all()[0] as { checked: number } | undefined;
        const now = Date.now();
        if (previous && now < previous.checked + this.interval) {
          this.nextCheck = previous.checked + this.interval;
          return false;
        }
        db.prepare("INSERT OR REPLACE INTO attempt VALUES (1, ?, ?)").run(owner, now);
        this.nextCheck = now + this.interval;
        return true;
      });
      if (!claimed) return;

      const aborted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
      });
      const bytes = await Promise.race([download(this.request, controller.signal), aborted]);
      controller.signal.throwIfAborted();
      const next = parseCatalog(bytes);
      // A suspended process may resume after another host claimed a new TTL.
      // Recheck both ownership and the latest disk version under the same lock
      // that covers the atomic rename.
      exclusive(db, db => {
        this.loadCache();
        const latest = db.prepare("SELECT owner FROM attempt WHERE id=1").all()[0] as { owner: string } | undefined;
        if (latest?.owner !== owner || !isUpgrade(next, this.current)) return;
        const temp = `${this.file}.${owner}.tmp`;
        try {
          writeFileSync(temp, bytes, { flag: "wx", mode: 0o600 });
          renameSync(temp, this.file);
          this.current = next;
        } finally {
          try { unlinkSync(temp); } catch { /* already renamed or not created */ }
        }
      });
    } catch { /* every refresh failure is quiet and non-destructive */ }
    finally {
      clearTimeout(timeout);
      controller.abort();
      this.active = undefined;
      try { db?.close(); } catch { /* optional cache coordination */ }
    }
  }
}
