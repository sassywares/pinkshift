import { readFileSync } from "node:fs";

export const MAX_CATALOG_BYTES = 128 * 1024;
export const levels = ["routine", "everyday", "demanding"] as const;
export type Level = typeof levels[number];
const domains = ["general", "coding", "visual"] as const;
export type Domain = typeof domains[number];
export interface Profile extends Record<Domain, Level | null> {
  provider: string;
  id: string;
  fast: boolean; // Positive vendor signal; false means no claim, not slow.
  source: "codex" | "registry";
  benchmarks: { name: string; percent: number; source: "astra" }[];
}
export interface Catalog {
  schema: 1;
  version: number;
  sources: Record<"codex" | "registry" | "astra", string>;
  models: Profile[];
}

function fields(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function validProfile(row: unknown): row is Profile {
  if (!fields(row, ["provider", "id", ...domains, "fast", "source", "benchmarks"]) ||
      row.provider !== "openai-codex" || typeof row.id !== "string" || !/^[a-z0-9][a-z0-9._-]{0,95}$/.test(row.id) ||
      typeof row.fast !== "boolean" || (row.source !== "codex" && row.source !== "registry") ||
      !domains.every(key => row[key] === null || levels.some(level => level === row[key])) ||
      domains.every(key => row[key] === null) || !Array.isArray(row.benchmarks)) return false;
  // Schema 1 admits only these published coding metrics, not arbitrary score fields.
  if (row.id !== "gpt-6.3-astra") return row.benchmarks.length === 0;
  const published = new Map([["Terminal-Bench 4.1", 67.3], ["FrontierCode-AA 2.0", 48.4]]);
  return row.coding === "demanding" && row.benchmarks.length === published.size &&
    row.benchmarks.every(item => fields(item, ["name", "percent", "source"]) && item.source === "astra" &&
      typeof item.name === "string" && published.get(item.name) === item.percent && published.delete(item.name));
}

export function parseCatalog(bytes: Uint8Array): Catalog {
  if (bytes.byteLength > MAX_CATALOG_BYTES) throw new Error("Oversized capability catalog");
  const data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!fields(data, ["schema", "version", "sources", "models"]) || data.schema !== 1 ||
      typeof data.version !== "number" || !Number.isSafeInteger(data.version) || data.version < 1 ||
      !fields(data.sources, ["codex", "registry", "astra"]) ||
      data.sources.codex !== "https://developers.openai.com/codex/models" ||
      data.sources.registry !== "https://raw.githubusercontent.com/openai/codex/main/codex-rs/models-manager/models.json" ||
      data.sources.astra !== "https://openai.com/index/introducing-gpt-6-3-astra/" ||
      !Array.isArray(data.models) || !data.models.length || data.models.length > 256 ||
      !data.models.every(validProfile) || new Set(data.models.map(row => row.id)).size !== data.models.length) {
    throw new Error("Invalid capability catalog");
  }
  return { schema: 1, version: data.version, sources: data.sources as Catalog["sources"], models: data.models };
}

// Pi loads the extension from src/, independently of the session's working directory.
export const baseline = parseCatalog(readFileSync(new URL("../catalog/v1.json", import.meta.url)));

export function isUpgrade(next: Catalog, current: Catalog): boolean {
  return next.version > current.version && current.models.every(old => next.models.some(row =>
    row.provider === old.provider && row.id === old.id));
}
