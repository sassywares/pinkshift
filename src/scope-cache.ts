import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const namespace = "sassywares";
export const generalId = "pinkshift";
export const legacyNamespace = "pinkshift";
export const legacyGeneralId = "pinkshift-auto";

export function scopedId(provider: string) {
  // Preserve existing scope encodings. In particular, `auto` is a physical provider too.
  const reserved = provider === "auto" || provider.startsWith("provider-");
  return reserved ? `pinkshift-provider-${provider}` : `pinkshift-${provider}`;
}

const limit = 64;
function publicId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/.test(value) && !value.startsWith("pinkshift-child-");
}

function directory(path: string, create: boolean, mask: number) {
  if (create) {
    try { mkdirSync(path, { mode: 0o700 }); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const stat = lstatSync(path);
  return stat.isDirectory() && (!process.getuid || (stat.uid === process.getuid() && !(stat.mode & mask)));
}

// Bound the actual read, not just the file size observed before opening it.
function read(path: string, max: number, privateFile = false) {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > max || (privateFile && process.getuid &&
          (stat.uid !== process.getuid() || stat.nlink !== 1 || stat.mode & 0o077))) return;
      const bytes = Buffer.alloc(max + 1);
      const size = readSync(fd, bytes, 0, bytes.length, 0);
      if (size === stat.size) return JSON.parse(bytes.toString("utf8", 0, size));
    } finally { closeSync(fd); }
  } catch { /* A hint is optional, including on a read-only or untrusted filesystem. */ }
}

function defaultRouter(agent: string) {
  const settings = read(join(agent, "settings.json"), 512 * 1024);
  const id = settings?.defaultModel;
  const provider = settings?.defaultProvider;
  if (typeof provider !== "string" || typeof id !== "string") return;
  const alternate = /^sassywares-general(?:-(?:[2-9]|[1-9]\d{1,5}))?$/.test(provider);
  if (alternate && id === generalId) return { provider, id, scope: undefined, collision: true };
  if (!alternate && provider !== namespace && provider !== legacyNamespace) return;
  const compact = id.replace(/^provider-/, "");
  if (compact.startsWith("pinkshift-child-") || (provider === legacyNamespace && compact !== id)) return;
  const scope = compact.replace(/^pinkshift-(?:provider-)?/, "");
  if (publicId(scope) && scopedId(scope) === compact) return { provider, id, scope, collision: alternate || compact !== id };
}

/** Provider IDs only, never proof of authentication, enrollment or project permission. */
export function scopeCache(agent: string, home = process.env.HOME || homedir()) {
  const base = join(home, ".sassywares");
  const dir = join(base, "pinkshift");
  const safe = (create: boolean) => directory(base, create, 0o022) && directory(dir, create, 0o077);
  const key = createHash("sha256").update(resolve(agent)).digest("hex");
  const path = join(dir, `${key}.json`);
  let cached: string[] | undefined;
  try {
    const ids = safe(false) && read(path, 8192, true);
    if (Array.isArray(ids) && ids.length <= limit && ids.every(publicId)) cached = ids;
  } catch { /* First run or inaccessible cache. */ }
  const enrolled = read(join(agent, "pinkshift", "config.json"), 64 * 1024)?.providers;
  const saved = defaultRouter(agent);
  const hints = [saved?.scope, ...(cached ?? []), ...(Array.isArray(enrolled) ? enrolled : [])];
  return {
    providers: [...new Set(hints.filter(publicId))].slice(0, limit),
    // Only an exact canonical default identifies a collision alias. Provider
    // history alone doesn't identify which namespaces or IDs were occupied.
    collisionDefault: saved?.collision ? saved : undefined,
    update(providers: string[], selected?: string) {
      const live = providers.filter(publicId).sort();
      const history = cached ?? [];
      const priority = selected && (live.includes(selected) || history.includes(selected)) ? [selected] : [];
      const ids = [...new Set([...priority, ...live, ...history])].slice(0, limit);
      if (cached && history.length === ids.length && ids.every((id, i) => history[i] === id)) return;
      try {
        if (!safe(true)) return;
        const temp = join(dir, `${randomUUID()}.tmp`);
        const fd = openSync(temp, "wx", 0o600);
        try {
          try { writeFileSync(fd, JSON.stringify(ids) + "\n"); } finally { closeSync(fd); }
          renameSync(temp, path);
          cached = ids;
        } catch { unlinkSync(temp); }
      } catch { /* Cache failures must never break Pi startup or the picker. */ }
    },
  };
}
