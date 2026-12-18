import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const cli = fileURLToPath(new URL("../dist/bin/gh-axi.js", import.meta.url));

it("preserves truncated API stdout and exits successfully with a broken stderr pipe", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gh-axi-truncation-"));
  try {
    const gh = join(dir, "gh");
    writeFileSync(
      gh,
      '#!/usr/bin/env node\nprocess.stdout.write("x".repeat(4500));\n',
      {
        mode: 0o755,
      },
    );

    const child = spawn(
      process.execPath,
      [cli, "api", "/repos/octo/repo", "--jq", ".body"],
      {
        cwd: dir,
        env: { PATH: process.env.PATH, HOME: dir, GH_BIN: gh },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stderr.destroy();
    let stdout = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    const [exitCode] = await once(child, "close");

    expect(stdout).toBe("x".repeat(4000) + "... (truncated)\n");
    expect(exitCode).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
