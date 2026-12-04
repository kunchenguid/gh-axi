import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { installSessionStartHooks, runAxiCli, ghJson } = vi.hoisted(() => ({
  installSessionStartHooks: vi.fn(),
  runAxiCli: vi.fn(),
  ghJson: vi.fn(),
}));

vi.mock("../src/gh.js", async () => {
  const actual =
    await vi.importActual<typeof import("../src/gh.js")>("../src/gh.js");
  return { ...actual, ghJson };
});

vi.mock("axi-sdk-js", async () => {
  const actual =
    await vi.importActual<typeof import("axi-sdk-js")>("axi-sdk-js");
  return {
    ...actual,
    installSessionStartHooks,
    runAxiCli,
  };
});

vi.mock("../src/commands/home.js", () => ({
  homeCommand: vi.fn().mockResolvedValue("home output"),
}));
vi.mock("../src/commands/issue.js", () => ({
  issueCommand: vi.fn().mockResolvedValue("issue output"),
  ISSUE_HELP: "issue help",
}));
vi.mock("../src/commands/pr.js", () => ({
  prCommand: vi.fn().mockResolvedValue("pr output"),
  PR_HELP: "pr help",
}));
vi.mock("../src/commands/run.js", () => ({
  runCommand: vi.fn().mockResolvedValue("run output"),
  RUN_HELP: "run help",
}));
vi.mock("../src/commands/workflow.js", () => ({
  workflowCommand: vi.fn().mockResolvedValue("workflow output"),
  WORKFLOW_HELP: "workflow help",
}));
vi.mock("../src/commands/release.js", () => ({
  releaseCommand: vi.fn().mockResolvedValue("release output"),
  RELEASE_HELP: "release help",
}));
vi.mock("../src/commands/repo.js", () => ({
  repoCommand: vi.fn().mockResolvedValue("repo output"),
  REPO_HELP: "repo help",
}));
vi.mock("../src/commands/label.js", () => ({
  labelCommand: vi.fn().mockResolvedValue("label output"),
  LABEL_HELP: "label help",
}));
vi.mock("../src/commands/secret.js", () => ({
  secretCommand: vi.fn().mockResolvedValue("secret output"),
  SECRET_HELP: "secret help",
}));
vi.mock("../src/commands/variable.js", () => ({
  variableCommand: vi.fn().mockResolvedValue("variable output"),
  VARIABLE_HELP: "variable help",
}));
vi.mock("../src/commands/search.js", () => ({
  searchCommand: vi.fn().mockResolvedValue("search output"),
  SEARCH_HELP: "search help",
}));
vi.mock("../src/commands/api.js", () => ({
  apiCommand: vi.fn().mockResolvedValue("api output"),
  API_HELP: "api help",
}));
vi.mock("../src/commands/stack.js", () => ({
  stackCommand: vi.fn().mockResolvedValue("stack output"),
  STACK_HELP: "stack help",
}));

vi.mock("../src/context.js", () => ({
  resolveRepo: vi.fn().mockReturnValue({
    owner: "octo",
    name: "repo",
    nwo: "octo/repo",
    source: "git",
  }),
}));

import { main, TOP_HELP } from "../src/cli.js";
import { homeCommand } from "../src/commands/home.js";
import { issueCommand } from "../src/commands/issue.js";
import { prCommand } from "../src/commands/pr.js";
import { releaseCommand } from "../src/commands/release.js";
import { resolveRepo } from "../src/context.js";
import { AxiError, StackError } from "../src/errors.js";
import { encode } from "@toon-format/toon";

const packageVersion = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf-8"),
) as { version: string };

describe("main CLI", () => {
  const originalArgv = [...process.argv];

  beforeEach(() => {
    vi.resetAllMocks();
    runAxiCli.mockResolvedValue(undefined);
    process.argv = [...originalArgv];
    vi.mocked(homeCommand).mockResolvedValue("home output");
    vi.mocked(issueCommand).mockResolvedValue("issue output");
    vi.mocked(releaseCommand).mockResolvedValue("release output");
    vi.mocked(resolveRepo).mockReturnValue({
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "git",
    });
  });

  afterEach(() => {
    process.argv = [...originalArgv];
    process.exitCode = undefined;
  });

  it("documents the top-level version flags in help output", () => {
    expect(TOP_HELP).toContain("flags[4]:");
    expect(TOP_HELP).toContain("-R/--repo <OWNER/NAME> (after command)");
    expect(TOP_HELP).toContain(
      "--hostname <host> (after command) or GH_HOST env",
    );
    expect(TOP_HELP).toContain("--help");
    expect(TOP_HELP).toContain("-v/-V/--version");
  });

  it("documents explicit hook setup in help output", () => {
    expect(TOP_HELP).toContain("setup");
    expect(TOP_HELP).toContain("gh-axi setup hooks");
  });

  it("passes bare top-level help argv through to axi-sdk-js", async () => {
    const argv = ["--help"];
    const stdout = { write: vi.fn() };

    await main({ argv, stdout });

    expect(runAxiCli).toHaveBeenCalledWith(
      expect.objectContaining({ argv, stdout }),
    );
  });

  it.each(["-v", "-V", "--version"])(
    "passes bare top-level %s argv through to axi-sdk-js",
    async (flag) => {
      const argv = [flag];
      const stdout = { write: vi.fn() };

      await main({ argv, stdout });

      expect(runAxiCli).toHaveBeenCalledWith(
        expect.objectContaining({ argv, stdout }),
      );
    },
  );

  it("delegates to axi-sdk-js runAxiCli without passing argv", async () => {
    process.argv = ["node", "gh-axi", "issue", "list"];
    await main();

    expect(runAxiCli).toHaveBeenCalledTimes(1);
    expect(runAxiCli).toHaveBeenCalledWith(
      expect.objectContaining({
        description:
          "Agent ergonomic wrapper around Github CLI. Required for every GitHub operation: issues, pull requests, discussions, runs, releases, repos, and the API go through `gh-axi`, never raw `gh` or curl. `git push` and `git fetch` stay plain git.",
        version: packageVersion.version,
        topLevelHelp: TOP_HELP,
      }),
    );
    expect(vi.mocked(runAxiCli).mock.calls[0]?.[0]).not.toHaveProperty("argv");
  });

  it("does not pass the removed hooks option to axi-sdk-js", async () => {
    const originalDisableHooks = process.env.GH_AXI_DISABLE_HOOKS;
    process.env.GH_AXI_DISABLE_HOOKS = "1";

    try {
      await main();
    } finally {
      if (originalDisableHooks === undefined) {
        delete process.env.GH_AXI_DISABLE_HOOKS;
      } else {
        process.env.GH_AXI_DISABLE_HOOKS = originalDisableHooks;
      }
    }

    expect(vi.mocked(runAxiCli).mock.calls[0]?.[0]).not.toHaveProperty("hooks");
  });

  it("installs session hooks from the explicit setup command", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const output = await options.commands.setup(["hooks"]);

    expect(installSessionStartHooks).toHaveBeenCalledTimes(1);
    expect(installSessionStartHooks).toHaveBeenCalledWith();
    expect(output).toContain("hooks:");
    expect(output).toContain("status: installed");
    expect(output).toContain("Restart your agent session");
  });

  it("wires command help into the runtime", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    expect(options.getCommandHelp("issue")).toBe("issue help");
    expect(options.getCommandHelp("secret")).toBe("secret help");
    expect(options.getCommandHelp("variable")).toBe("variable help");
    expect(options.getCommandHelp("stack")).toBe("stack help");
    expect(options.getCommandHelp("missing")).toBeUndefined();
  });

  it("keeps stack commands cwd-bound", async () => {
    await main();
    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const { stackCommand } = await import("../src/commands/stack.js");

    await options.commands.stack(["view"], {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "git",
    });
    expect(vi.mocked(stackCommand)).toHaveBeenCalledWith(["view"]);

    expect(() =>
      options.commands.stack(["view", "-R", "other/repo"], {
        owner: "other",
        name: "repo",
        nwo: "other/repo",
        source: "flag",
      }),
    ).toThrow(/current working directory/);

    const originalGhRepo = process.env["GH_REPO"];
    process.env["GH_REPO"] = "env/repo";
    try {
      expect(() =>
        options.commands.stack(["view"], {
          owner: "env",
          name: "repo",
          nwo: "env/repo",
          source: "env",
        }),
      ).toThrow(/GH_REPO/);
    } finally {
      if (originalGhRepo === undefined) delete process.env["GH_REPO"];
      else process.env["GH_REPO"] = originalGhRepo;
    }
  });

  it("preserves stack-specific process exit codes", async () => {
    await main();
    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const formatted = options.formatError(
      new StackError("rebase conflict", 3, ["resolve it"]),
    );

    expect(formatted.exitCode).toBe(3);
    expect(formatted.output).toContain("STACK_ERROR");
  });

  it("formats non-stack errors exactly like the SDK default", async () => {
    await main();
    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];

    const withHelp = options.formatError(
      new AxiError('Repository "o/r" not found', "REPO_NOT_FOUND", [
        "Run `gh-axi repo list` to see your repositories",
        "Then retry",
      ]),
    );
    expect(withHelp.output).toBe(
      `${encode({
        error: 'Repository "o/r" not found',
        code: "REPO_NOT_FOUND",
        help: ["Run `gh-axi repo list` to see your repositories", "Then retry"],
      })}\n`,
    );
    expect(withHelp.output).toContain(
      "help[2]: Run `gh-axi repo list` to see your repositories,Then retry",
    );
    expect(withHelp.exitCode).toBe(1);

    const withoutHelp = options.formatError(
      new AxiError("bad flag", "VALIDATION_ERROR"),
    );
    expect(withoutHelp.output).toBe(
      `${encode({ error: "bad flag", code: "VALIDATION_ERROR" })}\n`,
    );
    expect(withoutHelp.output).not.toContain("help");
    expect(withoutHelp.exitCode).toBe(2);

    const plain = options.formatError(new Error("boom"));
    expect(plain.output).toBe(
      `${encode({ error: "boom", code: "UNKNOWN" })}\n`,
    );
    expect(plain.exitCode).toBe(1);
  });

  it("lists secret and variable in the top-level command index", () => {
    expect(TOP_HELP).toContain("secret");
    expect(TOP_HELP).toContain("variable");
  });

  it("strips -R before invoking the secret handler", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.commands.secret(["list", "-R", "owner/name"], ctx);

    const { secretCommand } = await import("../src/commands/secret.js");
    expect(vi.mocked(secretCommand)).toHaveBeenCalledWith(["list"], ctx);
  });

  it("strips -R but preserves --env when both are passed to the secret handler", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.commands.secret(
      ["set", "CSC_LINK", "-R", "owner/name", "--env", "production"],
      ctx,
    );

    const { secretCommand } = await import("../src/commands/secret.js");
    expect(vi.mocked(secretCommand)).toHaveBeenCalledWith(
      ["set", "CSC_LINK", "--env", "production"],
      ctx,
    );
  });

  it("strips -R before invoking the variable handler", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.commands.variable(["list", "-R", "owner/name"], ctx);

    const { variableCommand } = await import("../src/commands/variable.js");
    expect(vi.mocked(variableCommand)).toHaveBeenCalledWith(["list"], ctx);
  });

  it("resolves repo context lazily from -R after the command", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const context = options.resolveContext({
      command: "issue",
      args: ["list", "-R", "owner/name"],
    });

    expect(vi.mocked(resolveRepo)).toHaveBeenCalledWith("owner/name");
    expect(context).toEqual(expect.objectContaining({ nwo: "octo/repo" }));
  });

  it("also accepts --repo as a repo-context alias after the command", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const context = options.resolveContext({
      command: "issue",
      args: ["list", "--repo", "owner/name"],
    });

    expect(vi.mocked(resolveRepo)).toHaveBeenCalledWith("owner/name");
    expect(context).toEqual(expect.objectContaining({ nwo: "octo/repo" }));
  });

  it("accepts --repo=value as a repo-context alias after the command", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const context = options.resolveContext({
      command: "release",
      args: ["create", "v1.0.0", "--repo=owner/name"],
    });

    expect(vi.mocked(resolveRepo)).toHaveBeenCalledWith("owner/name");
    expect(context).toEqual(expect.objectContaining({ nwo: "octo/repo" }));
  });

  it("routes the home handler through resolved repo context", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.home([], ctx);

    expect(vi.mocked(homeCommand)).toHaveBeenCalledWith([], ctx);
  });

  it("strips -R before invoking command handlers", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.commands.issue(["list", "-R", "owner/name"], ctx);

    expect(vi.mocked(issueCommand)).toHaveBeenCalledWith(["list"], ctx);
  });

  it("strips --repo before invoking handlers when used as repo context", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.commands.issue(["list", "--repo", "owner/name"], ctx);

    expect(vi.mocked(issueCommand)).toHaveBeenCalledWith(["list"], ctx);
  });

  it("strips --repo=value before invoking release handlers when used as repo context", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "flag",
    };

    await options.commands.release(
      ["create", "v1.0.0", "--repo=owner/name", "--target", "main"],
      ctx,
    );

    expect(vi.mocked(releaseCommand)).toHaveBeenCalledWith(
      ["create", "v1.0.0", "--target", "main"],
      ctx,
    );
  });

  it("uses -R as repo context for issue transfer and preserves --to-repo", async () => {
    await main();

    const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
    const context = options.resolveContext({
      command: "issue",
      args: ["transfer", "123", "-R", "source/repo", "--to-repo", "dest/repo"],
    });
    const ctx = {
      owner: "octo",
      name: "repo",
      nwo: "octo/repo",
      source: "git",
    };

    expect(vi.mocked(resolveRepo)).toHaveBeenCalledWith("source/repo");
    expect(context).toEqual(expect.objectContaining({ nwo: "octo/repo" }));

    await options.commands.issue(
      ["transfer", "123", "-R", "source/repo", "--to-repo", "dest/repo"],
      ctx,
    );
    expect(vi.mocked(issueCommand)).toHaveBeenCalledWith(
      ["transfer", "123", "--to-repo", "dest/repo"],
      ctx,
    );
  });

  it.each([
    ["all checks pass", "SUCCESS", "COMPLETED", 0],
    ["a check failed", "FAILURE", "COMPLETED", 1],
    ["a check is pending", null, "IN_PROGRESS", 8],
  ])(
    "pr checks exits like gh when %s, through the real runtime",
    async (_label, conclusion, status, expected) => {
      const sdk =
        await vi.importActual<typeof import("axi-sdk-js")>("axi-sdk-js");
      const pr = await vi.importActual<typeof import("../src/commands/pr.js")>(
        "../src/commands/pr.js",
      );
      runAxiCli.mockImplementation(sdk.runAxiCli);
      vi.mocked(prCommand).mockImplementation(pr.prCommand);
      ghJson.mockResolvedValue({
        statusCheckRollup: [{ name: "build", conclusion, status }],
      });
      const stdout = { write: vi.fn() };

      await main({ argv: ["pr", "checks", "5"], stdout });

      expect(stdout.write).toHaveBeenCalledWith(
        expect.stringContaining("build"),
      );
      expect(process.exitCode ?? 0).toBe(expected);
    },
  );

  describe("--hostname / GH_HOST", () => {
    const originalHost = process.env.GH_HOST;

    afterEach(() => {
      if (originalHost === undefined) {
        delete process.env.GH_HOST;
      } else {
        process.env.GH_HOST = originalHost;
      }
    });

    it("documents --hostname in the top-level help", () => {
      expect(TOP_HELP).toContain("--hostname <host>");
      expect(TOP_HELP).toContain(
        "gh-axi issue list --hostname git.example.com",
      );
    });

    it("resolves --hostname after the command into GH_HOST", async () => {
      delete process.env.GH_HOST;
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      options.resolveContext({
        command: "issue",
        args: ["list", "--hostname", "git.example.com"],
      });

      expect(process.env.GH_HOST).toBe("git.example.com");
    });

    it("tracks explicit --hostname in resolved context", async () => {
      delete process.env.GH_HOST;
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      const context = options.resolveContext({
        command: "issue",
        args: ["list", "--hostname", "git.example.com"],
      });

      expect(context).toEqual(
        expect.objectContaining({
          host: { value: "git.example.com", source: "flag" },
        }),
      );
    });

    it("accepts --hostname=value form", async () => {
      delete process.env.GH_HOST;
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      options.resolveContext({
        command: "pr",
        args: ["view", "42", "--hostname=git.example.com"],
      });

      expect(process.env.GH_HOST).toBe("git.example.com");
    });

    it("lets an explicit --hostname win over an existing GH_HOST env", async () => {
      process.env.GH_HOST = "env.example.com";
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      options.resolveContext({
        command: "issue",
        args: ["list", "--hostname", "flag.example.com"],
      });

      expect(process.env.GH_HOST).toBe("flag.example.com");
    });

    it("leaves GH_HOST untouched when no --hostname is given", async () => {
      process.env.GH_HOST = "env.example.com";
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      options.resolveContext({ command: "issue", args: ["list"] });

      expect(process.env.GH_HOST).toBe("env.example.com");
    });

    it("strips --hostname before invoking command handlers", async () => {
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      const ctx = {
        owner: "octo",
        name: "repo",
        nwo: "octo/repo",
        source: "git",
      };

      await options.commands.issue(
        ["list", "--hostname", "git.example.com"],
        ctx,
      );

      expect(vi.mocked(issueCommand)).toHaveBeenCalledWith(["list"], ctx);
    });

    it("strips --hostname=value before invoking command handlers", async () => {
      await main();

      const options = vi.mocked(runAxiCli).mock.calls[0]?.[0];
      const ctx = {
        owner: "octo",
        name: "repo",
        nwo: "octo/repo",
        source: "git",
      };

      await options.commands.pr(
        ["view", "42", "--hostname=git.example.com"],
        ctx,
      );

      expect(vi.mocked(prCommand)).toHaveBeenCalledWith(["view", "42"], ctx);
    });
  });
});
