import { afterEach, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Pinkshift's resume hints live outside of Pi's agent directory. */
export function isolatedHome() {
  let previous: string | undefined;
  let agent: string | undefined;
  let home: string;
  beforeEach(() => {
    previous = process.env.HOME;
    agent = process.env.PI_CODING_AGENT_DIR;
    home = mkdtempSync(join(tmpdir(), "pinkshift-home-"));
    process.env.HOME = home;
    process.env.PI_CODING_AGENT_DIR = join(home, "agent");
  });
  afterEach(() => {
    if (previous === undefined) delete process.env.HOME; else process.env.HOME = previous;
    if (agent === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = agent;
    rmSync(home, { recursive: true, force: true });
  });
}
