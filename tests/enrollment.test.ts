import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Component, visibleWidth } from "@earendil-works/pi-tui";
import pinkshift from "../src/index.ts";

const scratch = "/tmp/sassywares/scratch";
const previousDir = process.env.PI_CODING_AGENT_DIR;
const down = "\x1b[B", up = "\x1b[A", enter = "\r", esc = "\x1b";
const success = "You’re all set. Let’s get to work.";
let dir: string;

afterEach(() => {
  if (previousDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = previousDir;
  rmSync(dir, { recursive: true, force: true });
});

function fixture(providers: string[], saved?: string[]) {
  mkdirSync(scratch, { recursive: true });
  dir = mkdtempSync(join(scratch, "enrollment-"));
  process.env.PI_CODING_AGENT_DIR = dir;
  const path = join(dir, "pinkshift", "config.json");
  if (saved) {
    mkdirSync(join(dir, "pinkshift"));
    writeFileSync(path, JSON.stringify({ providers: saved }));
  }
  const available = [
    ...providers.map(provider => ({ provider, api: "fake" })),
    { provider: "virtual-only", api: "pi-virtual" },
    { provider: "unconfigured", api: "fake" },
  ];
  const modelRegistry = {
    getAll: () => [...available, { provider: "catalog-only", api: "fake" }],
    getAvailable: () => available,
    hasConfiguredAuth: (model: { provider: string }) => model.provider !== "unconfigured",
  };
  let command!: Function;
  pinkshift({ on() {}, registerVirtualModel() {}, registerCommand(name: string, options: { handler: Function }) {
    if (name === "pinkshift") command = options.handler;
  } } as never);
  const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
  function open(args = "", mode = "tui") {
    let component!: Component;
    const notices: string[] = [];
    const calls = { opened: 0, renders: 0 };
    const ui = {
      notify: (message: string) => notices.push(message),
      custom: (factory: Function) => new Promise(resolve => {
        calls.opened++;
        component = factory({ requestRender() { calls.renders++; } }, theme, {}, resolve);
      }),
    };
    const closed = command(args, { mode, hasUI: true, modelRegistry, ui });
    return {
      closed, calls, notices,
      view: (width = 80) => component.render(width).join("\n"),
      press(...keys: string[]) { for (const key of keys) component.handleInput!(key); },
    };
  }
  return { open, path, read: () => readFileSync(path, "utf8") };
}

test("one configured-provider checklist toggles in place and Enter saves the checked IDs once", async () => {
  const f = fixture(["beta", "alpha", "beta"]);
  const dialog = f.open();
  const first = dialog.view();
  expect(first.match(/\[ \] \w+/g)).toEqual(["[ ] alpha", "[ ] beta"]);
  for (const hint of ["Space", "Enter", "Esc"]) expect(first).toContain(hint);
  dialog.press(" ", down, " ");
  expect(dialog.calls.renders).toBeGreaterThanOrEqual(3);
  expect(dialog.view()).toContain("[✓] alpha\n→ [✓] beta");
  dialog.press(up, " ");
  expect(dialog.view()).toContain("→ [ ] alpha\n  [✓] beta");
  expect(existsSync(f.path)).toBe(false);
  dialog.press(" ", enter);
  await dialog.closed;
  expect(dialog.calls.opened).toBe(1);
  expect(dialog.notices).toEqual([success]);
  expect(JSON.parse(f.read())).toEqual({ providers: ["alpha", "beta"] });
});

test("the checklist explains Auto and unchecked provider routes even at narrow widths", async () => {
  const dialog = fixture(["alpha", "beta"], ["alpha"]).open();
  for (const width of [80, 24]) {
    const view = dialog.view(width);
    expect(view).toContain("[ ] beta");
    expect(view.replace(/\s+/g, " ")).toContain(
      "These choices only affect Auto. You can still see and select Pinkshift routes for unchecked providers.",
    );
    for (const line of view.split("\n")) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  }
  dialog.press(esc);
  await dialog.closed;
});

test("Space keeps the scrolled viewport and checked rows; Escape discards all edits", async () => {
  const f = fixture(Array.from({ length: 20 }, (_, i) => `team-${10 + i}-模型`), ["team-10-模型"]);
  const original = f.read();
  const dialog = f.open("enroll");
  dialog.press(" ", ...Array(12).fill(down));
  const before = dialog.view();
  expect(before).not.toContain("team-10");
  expect(before).toContain("→ [ ] team-22");
  dialog.press(" ");
  expect(dialog.view()).toBe(before.replace("→ [ ] team-22", "→ [✓] team-22").replace("0/20", "1/20"));
  for (const line of dialog.view(15).split("\n")) expect(visibleWidth(line)).toBeLessThanOrEqual(15);
  dialog.press(...Array(12).fill(up));
  expect(dialog.view()).toContain("→ [ ] team-10");
  dialog.press(esc);
  await dialog.closed;
  expect(dialog.notices).toEqual([]);
  expect(f.read()).toBe(original);
});

test("narrow checklists reveal the full focused ID when providers share a long prefix", async () => {
  const prefix = "team-模型-production-";
  const first = prefix + "east", second = prefix + "west";
  const dialog = fixture([first, second]).open();
  for (const [focused, other] of [[first, second], [second, first]]) {
    const lines = dialog.view(15).split("\n");
    for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(15);
    expect(lines.join("")).toContain(focused);
    expect(lines.join("")).not.toContain(other);
    expect(dialog.view().split(focused)).toHaveLength(2);
    dialog.press(down);
  }
  dialog.press(esc);
  await dialog.closed;
});

test("unchecking removes a provider without displaying or forgetting disconnected IDs", async () => {
  const f = fixture(["online"], ["offline", "online"]);
  const dialog = f.open();
  expect(dialog.view()).toContain("[✓] online");
  expect(dialog.view()).not.toContain("offline");
  expect(dialog.view()).toContain("1 unavailable");
  dialog.press(" ", enter);
  await dialog.closed;
  expect(JSON.parse(f.read())).toEqual({ providers: ["offline"] });
});

test("no available providers or no terminal leaves enrollment untouched", async () => {
  const f = fixture([], ["offline"]);
  const original = f.read();
  for (const [mode, message] of [["tui", "No providers available"], ["rpc", "interactive terminal"]]) {
    const dialog = f.open("", mode);
    await dialog.closed;
    expect(dialog.calls.opened).toBe(0);
    expect(dialog.notices[0]).toContain(message);
    expect(f.read()).toBe(original);
  }
});

test("a stale checklist cannot restore a revoked provider and releases its own lock", async () => {
  const f = fixture(["alpha"], ["alpha"]);
  const stale = f.open();
  const current = f.open();
  current.press(" ", enter);
  await current.closed;
  expect(current.notices).toEqual([success]);
  stale.press(enter);
  await stale.closed;
  expect(stale.notices).toHaveLength(1);
  expect(stale.notices[0]).toContain("changed while this dialog was open");
  expect(JSON.parse(f.read())).toEqual({ providers: [] });
  expect(existsSync(`${f.path}.lock`)).toBe(false);
});

test("a competing save keeps its lock and enrollment", async () => {
  const f = fixture(["alpha"], []);
  const original = f.read();
  const dialog = f.open();
  mkdirSync(`${f.path}.lock`);
  dialog.press(" ", enter);
  await dialog.closed;
  expect(dialog.notices).toHaveLength(1);
  expect(dialog.notices[0]).toContain("being saved elsewhere");
  expect(f.read()).toBe(original);
  expect(existsSync(`${f.path}.lock`)).toBe(true);
});
