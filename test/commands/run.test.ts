import { readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { decode } from "@toon-format/toon";

vi.mock("../../src/gh.js", () => ({
  ghJson: vi.fn(),
  ghExec: vi.fn(),
  ghRaw: vi.fn(),
}));

import { ghJson, ghExec } from "../../src/gh.js";
import { runCommand, RUN_HELP } from "../../src/commands/run.js";
import { AxiError } from "../../src/errors.js";
import type { RepoContext } from "../../src/context.js";

const mockedGhJson = vi.mocked(ghJson);
const mockedGhExec = vi.mocked(ghExec);

const ctx: RepoContext = {
  owner: "octo",
  name: "repo",
  nwo: "octo/repo",
  source: "flag",
};

describe("runCommand", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe("router", () => {
    it("returns help when --help is passed", async () => {
      const result = await runCommand(["--help"]);
      expect(result).toBe(RUN_HELP);
    });

    it("returns help when no subcommand is given", async () => {
      const result = await runCommand([]);
      expect(result).toBe(RUN_HELP);
    });

    it("returns error for unknown subcommand", async () => {
      const result = await runCommand(["unknown"]);
      expect(result).toContain("Unknown subcommand: unknown");
    });
  });

  describe("list", () => {
    it("returns runs list", async () => {
      mockedGhJson.mockResolvedValue([
        {
          databaseId: 100,
          displayTitle: "CI Build",
          status: "completed",
          conclusion: "success",
          workflowName: "CI",
          headBranch: "main",
          event: "push",
          createdAt: "2024-01-01T00:00:00Z",
        },
        {
          databaseId: 101,
          displayTitle: "Tests",
          status: "in_progress",
          conclusion: null,
          workflowName: "Test",
          headBranch: "dev",
          event: "pull_request",
          createdAt: "2024-01-02T00:00:00Z",
        },
      ]);

      const result = await runCommand(["list"], ctx);

      expect(result).toContain("count: 2");
      expect(result).toContain("CI Build");
      expect(result).toContain("Tests");
    });

    it("uses default compact --json fields when --fields is not passed", async () => {
      mockedGhJson.mockResolvedValue([]);
      await runCommand(["list"], ctx);

      const callArgs = mockedGhJson.mock.calls[0][0] as string[];
      const jsonIdx = callArgs.indexOf("--json");
      const jsonValue = callArgs[jsonIdx + 1];
      expect(jsonValue).not.toContain("headSha");
      expect(jsonValue).not.toContain("number");
      expect(jsonValue).toContain("databaseId");
      expect(jsonValue).toContain("displayTitle");
    });

    it("extends --json and schema when --fields is passed", async () => {
      mockedGhJson.mockResolvedValue([
        {
          databaseId: 100,
          displayTitle: "CI Build",
          status: "completed",
          conclusion: "success",
          workflowName: "CI",
          headBranch: "main",
          event: "push",
          createdAt: "2024-01-01T00:00:00Z",
          headSha: "abc123",
          number: 42,
        },
      ]);

      const result = await runCommand(
        ["list", "--fields", "headSha,number"],
        ctx,
      );

      const callArgs = mockedGhJson.mock.calls[0][0] as string[];
      const jsonIdx = callArgs.indexOf("--json");
      const jsonValue = callArgs[jsonIdx + 1];
      expect(jsonValue).toContain("headSha");
      expect(jsonValue).toContain("number");

      expect(result).toContain("abc123");
    });

    it("throws VALIDATION_ERROR for unknown --fields", async () => {
      await expect(
        runCommand(["list", "--fields", "bogusField"], ctx),
      ).rejects.toThrow(AxiError);

      try {
        await runCommand(["list", "--fields", "bogusField"], ctx);
      } catch (e) {
        expect((e as AxiError).code).toBe("VALIDATION_ERROR");
        expect((e as AxiError).message).toContain("bogusField");
      }
    });
  });

  describe("view", () => {
    it("returns run detail with jobs", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "success",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          { name: "build", status: "completed", conclusion: "success" },
          { name: "test", status: "completed", conclusion: "failure" },
        ],
      });

      const result = await runCommand(["view", "100"], ctx);

      expect(result).toContain("CI Build");
      expect(result).toContain("build");
      expect(result).toContain("test");
    });

    it("omits help suggestions from detail view", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI",
        status: "completed",
        conclusion: "success",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [],
      });
      const result = await runCommand(["view", "100"], ctx);
      expect(result).not.toMatch(/^help\[/m);
    });

    it("includes job databaseId in job listing", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 501,
            name: "build",
            status: "completed",
            conclusion: "success",
            steps: [],
          },
          {
            databaseId: 502,
            name: "test",
            status: "completed",
            conclusion: "failure",
            steps: [],
          },
        ],
      });

      const result = await runCommand(["view", "100"], ctx);

      expect(result).toContain("501");
      expect(result).toContain("502");
    });

    it("shows specific job with steps in job-only mode", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 501,
            name: "build",
            status: "completed",
            conclusion: "success",
            steps: [],
          },
          {
            databaseId: 502,
            name: "test",
            status: "completed",
            conclusion: "failure",
            steps: [
              {
                name: "Set up job",
                number: 1,
                status: "completed",
                conclusion: "success",
              },
              {
                name: "Run tests",
                number: 2,
                status: "completed",
                conclusion: "failure",
              },
              {
                name: "Teardown",
                number: 3,
                status: "completed",
                conclusion: "skipped",
              },
            ],
          },
        ],
      });

      const result = await runCommand(["view", "--job", "502"], ctx);

      // Should show the job detail
      expect(result).toContain("test");
      expect(result).toContain("failure");
      // Should show steps
      expect(result).toContain("Set up job");
      expect(result).toContain("Run tests");
      expect(result).toContain("Teardown");
    });

    it("rejects a job-only view when --conclusion excludes the selected job", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 502,
            name: "test",
            status: "completed",
            conclusion: "failure",
            steps: [],
          },
        ],
      });

      await expect(
        runCommand(["view", "--job", "502", "--conclusion", "success"], ctx),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: "Job 502 does not match conclusion=success",
      });
    });

    it("accepts a trailing run id after --job", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 502,
            name: "test",
            status: "completed",
            conclusion: "failure",
            steps: [],
          },
        ],
      });

      const result = await runCommand(["view", "--job", "502", "100"], ctx);

      expect(mockedGhJson).toHaveBeenCalledWith(
        [
          "run",
          "view",
          "100",
          "--job",
          "502",
          "--json",
          "databaseId,displayTitle,status,conclusion,workflowName,headBranch,createdAt,jobs",
        ],
        ctx,
      );
      expect(result).toContain("test");
    });

    it("accepts job-only view invocations", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 502,
            name: "test",
            status: "completed",
            conclusion: "failure",
            steps: [
              {
                name: "Run tests",
                number: 1,
                status: "completed",
                conclusion: "failure",
              },
            ],
          },
        ],
      });

      const result = await runCommand(["view", "--job", "502"], ctx);

      expect(mockedGhJson).toHaveBeenCalledWith(
        [
          "run",
          "view",
          "--job",
          "502",
          "--json",
          "databaseId,displayTitle,status,conclusion,workflowName,headBranch,createdAt,jobs",
        ],
        ctx,
      );
      expect(result).toContain("Run tests");
    });

    it("accepts combining a run id with --job", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 502,
            name: "test",
            status: "completed",
            conclusion: "failure",
            steps: [],
          },
        ],
      });

      const result = await runCommand(["view", "100", "--job", "502"], ctx);

      expect(mockedGhJson).toHaveBeenCalledWith(
        [
          "run",
          "view",
          "100",
          "--job",
          "502",
          "--json",
          "databaseId,displayTitle,status,conclusion,workflowName,headBranch,createdAt,jobs",
        ],
        ctx,
      );
      expect(result).toContain("test");
    });

    it("throws error when --job references nonexistent job", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [
          {
            databaseId: 501,
            name: "build",
            status: "completed",
            conclusion: "success",
            steps: [],
          },
        ],
      });

      await expect(
        runCommand(["view", "100", "--job", "999"], ctx),
      ).rejects.toThrow(AxiError);
    });

    it("throws error when --job is provided and the run has no jobs", async () => {
      mockedGhJson.mockResolvedValue({
        databaseId: 100,
        displayTitle: "CI Build",
        status: "completed",
        conclusion: "failure",
        workflowName: "CI",
        headBranch: "main",
        createdAt: "2024-01-01T00:00:00Z",
        jobs: [],
      });

      await expect(runCommand(["view", "--job", "999"], ctx)).rejects.toThrow(
        "Job 999 not found in run 100",
      );
    });

    it("rejects --job without a value", async () => {
      await expect(
        runCommand(["view", "100", "--job", "--log"], ctx),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: "Missing value for --job",
      });
      expect(mockedGhExec).not.toHaveBeenCalled();
      expect(mockedGhJson).not.toHaveBeenCalled();
    });

    it("rejects --conclusion without a value", async () => {
      await expect(
        runCommand(["view", "100", "--conclusion", "--job", "502"], ctx),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message: "Missing value for --conclusion",
      });
      expect(mockedGhExec).not.toHaveBeenCalled();
      expect(mockedGhJson).not.toHaveBeenCalled();
    });
  });

  describe("view --attempt", () => {
    const attemptRun = {
      databaseId: 100,
      displayTitle: "CI",
      status: "completed",
      conclusion: "failure",
      workflowName: "CI",
      headBranch: "main",
      createdAt: "2024-01-01T00:00:00Z",
      attempt: 1,
      headSha: "abc123",
      jobs: [{ databaseId: 555, name: "build", status: "completed" }],
    };

    it("forwards --attempt and shows run, attempt and head sha", async () => {
      mockedGhJson.mockResolvedValue(attemptRun);
      const result = await runCommand(["view", "100", "--attempt", "1"], ctx);
      const args = mockedGhJson.mock.calls[0][0];
      expect(args.slice(0, 4)).toEqual(["run", "view", "100", "--attempt"]);
      expect(args[4]).toBe("1");
      expect(args[args.indexOf("--json") + 1]).toContain("attempt,headSha");
      expect(result).toContain("attempt: 1");
      expect(result).toContain("head_sha: abc123");
    });

    it("does not change default output without --attempt", async () => {
      mockedGhJson.mockResolvedValue(attemptRun);
      const result = await runCommand(["view", "100"], ctx);
      const args = mockedGhJson.mock.calls[0][0];
      expect(args).not.toContain("--attempt");
      expect(args[args.indexOf("--json") + 1]).not.toContain("attempt");
      expect(result).not.toContain("head_sha");
    });

    it("fails when gh returns a different attempt", async () => {
      mockedGhJson.mockResolvedValue({ ...attemptRun, attempt: 3 });
      await expect(
        runCommand(["view", "100", "--attempt", "1"], ctx),
      ).rejects.toThrow(
        /Requested attempt 1 of run 100 but gh returned attempt 3/,
      );
    });

    it("rejects invalid or missing --attempt values", async () => {
      for (const bad of ["0", "-1", "abc", "1.5"]) {
        await expect(
          runCommand(["view", "100", `--attempt=${bad}`], ctx),
        ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      }
      await expect(
        runCommand(["view", "100", "--attempt"], ctx),
      ).rejects.toThrow("Missing value for --attempt");
      expect(mockedGhJson).not.toHaveBeenCalled();
    });

    it("rejects a repeated selector before choosing the run ID", async () => {
      for (const argv of [
        ["view", "--attempt", "1", "--attempt", "2", "100"],
        ["view", "--attempt=1", "--attempt", "2", "100"],
        ["view", "--job", "555", "--job", "556", "100"],
        ["view", "--conclusion", "failure", "--conclusion", "success", "100"],
      ]) {
        await expect(runCommand(argv, ctx)).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          message: `${argv[1].split("=")[0]} can be given only once`,
        });
      }
      expect(mockedGhJson).not.toHaveBeenCalled();
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("verifies identity and names run, attempt, head sha and job in log mode", async () => {
      mockedGhJson.mockResolvedValueOnce({ run_id: 100, run_attempt: 1 });
      mockedGhJson.mockResolvedValue(attemptRun);
      mockedGhExec.mockResolvedValue("old failure\n");
      const result = await runCommand(
        ["view", "100", "--log-failed", "--job", "555", "--attempt", "1"],
        ctx,
      );
      expect(mockedGhExec).toHaveBeenCalledWith(
        [
          "run",
          "view",
          "100",
          "--log-failed",
          "--attempt",
          "1",
          "--job",
          "555",
        ],
        ctx,
      );
      expect(result).toContain('run: "100"');
      expect(result).toContain("attempt: 1");
      expect(result).toContain("head_sha: abc123");
      expect(result).toContain('job: "555"');
      expect(result).toContain("old failure");
    });

    it("refuses log output when the returned attempt does not match", async () => {
      mockedGhJson.mockResolvedValue({ ...attemptRun, attempt: 2 });
      await expect(
        runCommand(["view", "100", "--log", "--attempt", "1"], ctx),
      ).rejects.toThrow(/gh returned attempt 2/);
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("refuses log output when the job belongs to a different attempt", async () => {
      mockedGhJson.mockResolvedValueOnce({ run_id: 100, run_attempt: 2 });
      mockedGhJson.mockResolvedValue(attemptRun);
      await expect(
        runCommand(
          ["view", "100", "--log", "--job", "999", "--attempt", "1"],
          ctx,
        ),
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        message:
          "Job 999 belongs to attempt 2 of run 100, not attempt 1 of run 100",
      });
      expect(mockedGhJson.mock.calls[0][0]).toEqual([
        "api",
        "repos/{owner}/{repo}/actions/jobs/999",
      ]);
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("refuses job detail when the job belongs to a different attempt or run", async () => {
      mockedGhJson.mockResolvedValueOnce({ run_id: 100, run_attempt: 2 });
      mockedGhJson.mockResolvedValue(attemptRun);
      await expect(
        runCommand(["view", "100", "--job", "555", "--attempt", "1"], ctx),
      ).rejects.toThrow(/belongs to attempt 2 of run 100, not attempt 1/);
      expect(mockedGhJson).toHaveBeenCalledTimes(1);

      mockedGhJson.mockReset();
      mockedGhJson.mockResolvedValueOnce({ run_id: 200, run_attempt: 1 });
      await expect(
        runCommand(["view", "100", "--job", "555", "--attempt", "1"], ctx),
      ).rejects.toThrow(
        /belongs to attempt 1 of run 200, not attempt 1 of run 100/,
      );
    });

    it("shows job detail when the job matches the requested attempt", async () => {
      mockedGhJson.mockResolvedValueOnce({ run_id: 100, run_attempt: 1 });
      mockedGhJson.mockResolvedValue(attemptRun);
      const result = await runCommand(
        ["view", "100", "--job", "555", "--attempt", "1"],
        ctx,
      );
      expect(result).toContain("attempt: 1");
      expect(result).toContain("build");
    });
  });

  describe("view --log", () => {
    it("wraps log output in TOON envelope", async () => {
      mockedGhExec.mockResolvedValue("build step 1\nbuild step 2\ndone\n");
      const result = await runCommand(["view", "100", "--log"], ctx);
      expect(result).toContain("run_log:");
      expect(result).toContain("mode: log");
      expect(result).toContain("build step 1");
      expect(result).toContain("truncated: false");
    });

    it("wraps log-failed output in TOON envelope", async () => {
      mockedGhExec.mockResolvedValue("error in step 3\n");
      const result = await runCommand(["view", "100", "--log-failed"], ctx);
      expect(result).toContain("run_log:");
      expect(result).toContain("mode: log-failed");
      expect(result).toContain("error in step 3");
    });

    it("accepts combining a run id with --job in log mode", async () => {
      mockedGhExec.mockResolvedValue("job-specific log output\n");

      const result = await runCommand(
        ["view", "100", "--log", "--job", "555"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["run", "view", "100", "--log", "--job", "555"],
        ctx,
      );
      expect(mockedGhJson).not.toHaveBeenCalled();
      expect(result).toContain('run: "100"');
    });

    it("accepts job-only log invocations", async () => {
      mockedGhExec.mockResolvedValue("job-specific log output\n");
      mockedGhJson.mockResolvedValue({ databaseId: 100 });
      const result = await runCommand(["view", "--log", "--job", "555"], ctx);

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["run", "view", "--log", "--job", "555"],
        ctx,
      );
      expect(result).toContain("job-specific log output");
    });

    it("records the resolved run id in job-only log envelopes", async () => {
      mockedGhExec.mockResolvedValue("job-specific log output\n");
      mockedGhJson.mockResolvedValue({ databaseId: 100 });

      const result = await runCommand(["view", "--log", "--job", "555"], ctx);

      expect(mockedGhJson).toHaveBeenCalledWith(
        ["run", "view", "--job", "555", "--json", "databaseId"],
        ctx,
      );
      expect(result).toContain('run: "100"');
      expect(result).not.toContain("run: 555");
    });

    it("falls back to the job id when job-only log run id resolution fails", async () => {
      mockedGhExec.mockResolvedValue("job-specific log output\n");
      mockedGhJson.mockRejectedValue(new Error("transient failure"));

      const result = await runCommand(["view", "--log", "--job", "555"], ctx);

      expect(result).toContain("job-specific log output");
      expect(result).toContain('run: "555"');
    });

    it("keeps the tail of oversized logs and saves the full log to a file", async () => {
      const head = "HEAD-MARKER setup noise\n";
      const tail = "\nnot ok 12 - spawned poll announces the wait TAIL-MARKER";
      const output = head + "x".repeat(25000) + tail;
      mockedGhExec.mockResolvedValue(output);

      const result = await runCommand(
        ["view", "100", "--log-failed", "--job", "555"],
        ctx,
      );

      expect(result).toContain("truncated: true");
      expect(result).toContain(`original_length: ${output.length}`);
      expect(result).toContain("TAIL-MARKER");
      expect(result).not.toContain("HEAD-MARKER");

      const fullLogPath = result.match(/^\s*full_log: "?([^"\n]+)"?$/m)?.[1];
      expect(fullLogPath).toBeDefined();
      expect(fullLogPath).toContain(join(tmpdir(), "gh-axi-logs-"));
      expect(fullLogPath).toContain("100-job-555-log-failed.log");
      expect(result).toContain(`full_log: ${fullLogPath}`);
      expect(result).toContain("help[1]:");
      expect(result).toContain("Output shows the last 20000 of");
      await expect(readFile(fullLogPath!, "utf8")).resolves.toBe(output);
      expect((await stat(dirname(fullLogPath!))).mode & 0o777).toBe(0o700);
      expect((await stat(fullLogPath!)).mode & 0o777).toBe(0o600);
    });

    it("does not save a log file when output fits within the limit", async () => {
      mockedGhExec.mockResolvedValue("short log\n");
      const result = await runCommand(["view", "100", "--log"], ctx);
      expect(result).toContain("truncated: false");
      expect(result).not.toContain("full_log:");
      expect(result).not.toContain("help[");
    });

    it("passes --job to gh CLI in log-failed job-only mode", async () => {
      mockedGhExec.mockResolvedValue("job-specific failure\n");
      mockedGhJson.mockResolvedValue({ databaseId: 100 });
      const result = await runCommand(
        ["view", "--log-failed", "--job", "555"],
        ctx,
      );
      expect(mockedGhExec).toHaveBeenCalledWith(
        ["run", "view", "--log-failed", "--job", "555"],
        ctx,
      );
      expect(result).toContain("job-specific failure");
    });

    it("returns only the requested lines and does not forward --lines to gh", async () => {
      const log = "1 FAIL-EARLY numbered fixture\n2 noise\n3 TAIL-SECRET\n";
      mockedGhExec.mockResolvedValue(log);

      const result = await runCommand(
        ["view", "100", "--log", "--lines", "1-1"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["run", "view", "100", "--log"],
        ctx,
      );
      expect(result).toContain("FAIL-EARLY numbered fixture");
      expect(result).not.toContain("TAIL-SECRET");
      expect(result).not.toContain("2 noise");
      expect(result).toContain("lines_requested: 1-1");
      expect(result).toContain("lines_returned: 1-1");
      expect(result).toContain("line_count: 3");
      expect(result).toContain("truncated: false");
      expect(result).not.toContain("full_log:");
      expect(result).not.toContain("help[");
    });

    it("retrieves an early line from an oversized log without saving the rest", async () => {
      const early = "1 FAIL-EARLY numbered fixture";
      const tail = "9999 TAIL-SECRET fleet marker";
      const middle = Array.from(
        { length: 400 },
        (_, i) => `${i + 2} ${"x".repeat(80)}`,
      ).join("\n");
      const output = `${early}\n${middle}\n${tail}\n`;
      expect(output.length).toBeGreaterThan(20000);
      mockedGhExec.mockResolvedValue(output);

      const ranged = await runCommand(
        ["view", "100", "--log-failed", "--lines", "1-1"],
        ctx,
      );

      expect(ranged).toContain("FAIL-EARLY numbered fixture");
      expect(ranged).not.toContain("TAIL-SECRET");
      expect(ranged).not.toContain("full_log:");
      expect(ranged).toContain("truncated: false");

      mockedGhExec.mockResolvedValue(output);
      const untouched = await runCommand(["view", "100", "--log-failed"], ctx);
      expect(untouched).toContain("TAIL-SECRET");
      expect(untouched).not.toContain("FAIL-EARLY");
      expect(untouched).toContain("full_log:");
      expect(untouched).not.toContain("lines_requested:");
    });

    it.each(["--log", "--verbose", "--log-failed"])(
      "returns a complete oversized diagnostic line with %s --lines",
      async (flag) => {
        const diagnostic = JSON.stringify({ message: "x".repeat(25000) });
        mockedGhExec.mockResolvedValue(
          `setup\nnoise\n${diagnostic}\nexcluded tail\n`,
        );

        const result = await runCommand(
          ["view", "100", flag, "--lines", "3-3"],
          ctx,
        );

        expect(decode(result)).toEqual({
          run_log: {
            run: "100",
            mode: flag === "--log-failed" ? "log-failed" : "log",
            lines_requested: "3-3",
            lines_returned: "3-3",
            line_count: 4,
            output: `${diagnostic}\n`,
            truncated: false,
          },
        });
      },
    );

    it.each(["--log", "--verbose", "--log-failed"])(
      "returns every selected line beyond 20000 characters with %s --lines",
      async (flag) => {
        const first = "a".repeat(12000);
        const second = "b".repeat(12000);
        mockedGhExec.mockResolvedValue(`excluded head\n${first}\n${second}\n`);

        for (const end of [3, 9]) {
          const result = await runCommand(
            ["view", "100", flag, "--lines", `2-${end}`],
            ctx,
          );

          expect(decode(result.split("\nhelp[")[0])).toMatchObject({
            run_log: {
              lines_requested: `2-${end}`,
              lines_returned: "2-3",
              line_count: 3,
              output: `${first}\n${second}\n`,
              truncated: false,
              ...(end === 9 ? { range_clipped: true } : {}),
            },
          });
          expect(result).not.toContain("full_log:");
          expect(result).not.toContain("original_length:");
          expect(result).not.toContain("Narrow --lines");
        }
      },
    );

    it("clips a range that runs past the last line and names what came back", async () => {
      mockedGhExec.mockResolvedValue("1 alpha\n2 beta\n");
      const result = await runCommand(
        ["view", "100", "--log", "--lines=2-9"],
        ctx,
      );
      expect(result).toContain("2 beta");
      expect(result).not.toContain("1 alpha");
      expect(result).toContain("lines_requested: 2-9");
      expect(result).toContain("lines_returned: 2-2");
      expect(result).toContain("line_count: 2");
      expect(result).toContain("range_clipped: true");
      expect(mockedGhExec).toHaveBeenCalledWith(
        ["run", "view", "100", "--log"],
        ctx,
      );
    });

    it("refuses a line range that starts past the end of the log", async () => {
      mockedGhExec.mockResolvedValue("1 only\n");
      await expect(
        runCommand(["view", "100", "--verbose", "--lines", "4-4"], ctx),
      ).rejects.toThrow(/Requested lines 4-4 but the log has 1 line/);
    });

    it("refuses --lines without a log flag and refuses a malformed range", async () => {
      await expect(
        runCommand(["view", "100", "--lines", "1-2"], ctx),
      ).rejects.toThrow(/--lines requires --log, --verbose, or --log-failed/);
      expect(mockedGhExec).not.toHaveBeenCalled();

      await expect(
        runCommand(["view", "100", "--log", "--lines", "5-2"], ctx),
      ).rejects.toThrow(/Invalid --lines 5-2/);
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });

  describe("watch", () => {
    it("wraps watch output in TOON envelope", async () => {
      mockedGhExec.mockResolvedValue("Run completed\n");
      const result = await runCommand(["watch", "100"], ctx);
      expect(result).toContain("run_watch:");
      expect(result).toContain("Run completed");
    });
  });

  describe("cancel", () => {
    it("returns already_completed when run is already completed (idempotent)", async () => {
      mockedGhJson.mockResolvedValue({
        status: "completed",
        conclusion: "success",
      });

      const result = await runCommand(["cancel", "100"], ctx);

      expect(result).toContain("already_completed");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });
});
