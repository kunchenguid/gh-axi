import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { decode } from "@toon-format/toon";
import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../../src/gh.js", () => ({
  ghJson: vi.fn(),
  ghExec: vi.fn(),
  ghExecWithAttachmentState: vi.fn(),
  ensureAttachmentSupport: vi.fn(),
  ghRaw: vi.fn(),
}));

import {
  ghJson,
  ghExec,
  ghExecWithAttachmentState,
  ensureAttachmentSupport,
  ghRaw,
} from "../../src/gh.js";
import {
  issueCommand,
  ISSUE_HELP,
  SUBISSUE_HELP,
} from "../../src/commands/issue.js";
import { AttachmentMutationError, AxiError } from "../../src/errors.js";
import type { RepoContext } from "../../src/context.js";
import { withPng, withTempDir, TINY_PNG } from "../helpers/media.js";

const mockedGhJson = vi.mocked(ghJson);
const mockedGhExec = vi.mocked(ghExec);
const mockedGhExecWithAttachmentState = vi.mocked(ghExecWithAttachmentState);
const mockedEnsureAttachmentSupport = vi.mocked(ensureAttachmentSupport);
const mockedGhRaw = vi.mocked(ghRaw);

function mockTypeQueryOnce(nodes: Array<{ id: string; name: string }>): void {
  mockedGhRaw.mockResolvedValueOnce({
    stdout: JSON.stringify({
      data: { repository: { issueTypes: { nodes } } },
    }),
    stderr: "",
    exitCode: 0,
  });
}

function mockTypeMutationOnce(): void {
  mockedGhRaw.mockResolvedValueOnce({
    stdout: JSON.stringify({
      data: { updateIssue: { issue: { id: "I_node" } } },
    }),
    stderr: "",
    exitCode: 0,
  });
}

const ctx: RepoContext = {
  owner: "octo",
  name: "repo",
  nwo: "octo/repo",
  source: "flag",
};

function partialAttachmentError(url: string): AttachmentMutationError {
  return new AttachmentMutationError(
    `${url}\n`,
    url,
    new AxiError(
      "--attach second.png: images must be at most 10 MB",
      "VALIDATION_ERROR",
    ),
  );
}

async function withBodyFile<T>(
  body: string,
  fn: (file: string) => Promise<T>,
): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "gh-axi-issue-body-"));
  try {
    const file = join(dir, "body.md");
    writeFileSync(file, body, "utf8");
    return await fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("issueCommand", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe("router", () => {
    it("returns help when --help is passed", async () => {
      const result = await issueCommand(["--help"], ctx);
      expect(result).toContain(ISSUE_HELP);
    });

    it("returns subissue help for subissue --help", async () => {
      const result = await issueCommand(["subissue", "--help"], ctx);
      expect(result).toContain(SUBISSUE_HELP);
      expect(result).not.toContain("usage: gh-axi issue <subcommand>");
    });

    it("returns help when no subcommand is given", async () => {
      const result = await issueCommand([], ctx);
      expect(result).toContain(ISSUE_HELP);
    });

    it("returns error for unknown subcommand (not throw)", async () => {
      const result = await issueCommand(["unknown"], ctx);
      expect(result).toContain("Unknown issue subcommand: unknown");
    });
  });

  describe("list", () => {
    it("rejects unknown flags with a structured error", async () => {
      await expect(issueCommand(["list", "--bogus"], ctx)).rejects.toThrow(
        /unknown flag for gh-axi issue list: --bogus/,
      );
    });

    it("does not reject known list flags (including = form)", async () => {
      mockedGhJson.mockResolvedValueOnce([]);
      const result = await issueCommand(
        ["list", "--state", "closed", "--label", "bug", "--limit=5"],
        ctx,
      );
      expect(result).toContain("issues[0]");
      expect(mockedGhJson).toHaveBeenCalled();
    });

    it("returns list with count", async () => {
      mockedGhJson.mockResolvedValue([
        {
          number: 1,
          title: "Bug report",
          state: "OPEN",
          author: { login: "alice" },
          createdAt: "2024-01-01T00:00:00Z",
        },
        {
          number: 2,
          title: "Feature request",
          state: "OPEN",
          author: { login: "bob" },
          createdAt: "2024-01-02T00:00:00Z",
        },
      ]);

      const result = await issueCommand(["list"], ctx);

      expect(result).toContain("count: 2");
      expect(result).toContain("Bug report");
      expect(result).toContain("Feature request");
    });

    it("uses default compact --json fields when --fields is not passed", async () => {
      mockedGhJson.mockResolvedValue([]);
      await issueCommand(["list"], ctx);

      const callArgs = mockedGhJson.mock.calls[0][0] as string[];
      const jsonIdx = callArgs.indexOf("--json");
      const jsonValue = callArgs[jsonIdx + 1];
      // Default fields should NOT include body, closedAt, etc.
      expect(jsonValue).not.toContain("body");
      expect(jsonValue).not.toContain("closedAt");
      expect(jsonValue).toContain("number");
      expect(jsonValue).toContain("title");
    });

    it("extends --json and schema when --fields is passed", async () => {
      mockedGhJson.mockResolvedValue([
        {
          number: 1,
          title: "Bug",
          state: "OPEN",
          author: { login: "alice" },
          createdAt: "2024-01-01T00:00:00Z",
          body: "details here",
          labels: [{ name: "bug" }],
        },
      ]);

      const result = await issueCommand(
        ["list", "--fields", "body,labels"],
        ctx,
      );

      // The gh --json arg should include the extra fields
      const callArgs = mockedGhJson.mock.calls[0][0] as string[];
      const jsonIdx = callArgs.indexOf("--json");
      const jsonValue = callArgs[jsonIdx + 1];
      expect(jsonValue).toContain("body");
      expect(jsonValue).toContain("labels");

      // Output should contain the extra field data
      expect(result).toContain("details here");
      expect(result).toContain("bug");
    });

    it("counts only filtered issues when --label is applied", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 42 } } }),
        stderr: "",
        exitCode: 0,
      });

      const result = await issueCommand(
        ["list", "--limit", "2", "--label", "ready-for-agent"],
        ctx,
      );

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).toContain("repo:octo/repo");
      expect(searchQuery).toContain("is:issue");
      expect(searchQuery).toContain("is:open");
      expect(searchQuery).toContain("label:ready-for-agent");
      expect(result).toContain("count: 2 of 42 total");
    });

    it("quotes filter values containing spaces", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 7 } } }),
        stderr: "",
        exitCode: 0,
      });

      await issueCommand(
        ["list", "--limit", "2", "--label", "help wanted"],
        ctx,
      );

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).toContain('label:"help wanted"');
    });

    it("counts every label of a comma-separated --label list", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 5 } } }),
        stderr: "",
        exitCode: 0,
      });

      await issueCommand(
        ["list", "--limit", "2", "--label", "bug,gh-licenses"],
        ctx,
      );

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).toContain("label:bug");
      expect(searchQuery).toContain("label:gh-licenses");
      expect(searchQuery).not.toContain("label:bug,gh-licenses");
    });

    it("counts every value of a repeated --label flag", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 4 } } }),
        stderr: "",
        exitCode: 0,
      });

      await issueCommand(
        ["list", "--limit", "2", "--label", "bug", "--label", "help wanted"],
        ctx,
      );

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).toContain("label:bug");
      expect(searchQuery).toContain('label:"help wanted"');
    });

    it("passes the @me sentinel through unquoted", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 8 } } }),
        stderr: "",
        exitCode: 0,
      });

      await issueCommand(["list", "--limit", "2", "--assignee", "@me"], ctx);

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).toContain("assignee:@me");
      expect(searchQuery).not.toContain('assignee:"@me"');
    });

    it("skips the total for a numeric --milestone search cannot match", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);

      const result = await issueCommand(
        ["list", "--limit", "2", "--milestone", "1"],
        ctx,
      );

      expect(mockedGhRaw).not.toHaveBeenCalled();
      expect(result).toContain("count: 2 (showing first 2)");
      expect(result).not.toContain("total");
    });

    it("skips the total for a filter value containing a double quote", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);

      const result = await issueCommand(
        ["list", "--limit", "2", "--label", 'needs "design" input'],
        ctx,
      );

      expect(mockedGhRaw).not.toHaveBeenCalled();
      expect(result).toContain("count: 2 (showing first 2)");
      expect(result).not.toContain("total");
    });

    it("carries assignee, author and milestone into the filtered total", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 3 } } }),
        stderr: "",
        exitCode: 0,
      });

      await issueCommand(
        [
          "list",
          "--limit",
          "2",
          "--assignee",
          "octocat",
          "--author",
          "hubot",
          "--milestone",
          "v1.0",
        ],
        ctx,
      );

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).toContain("assignee:octocat");
      expect(searchQuery).toContain("author:hubot");
      expect(searchQuery).toContain("milestone:v1.0");
    });

    it("uses the exact repository total when no filter is applied", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({
          data: { repository: { issues: { totalCount: 978 } } },
        }),
        stderr: "",
        exitCode: 0,
      });

      const result = await issueCommand(["list", "--limit", "2"], ctx);

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const query = gqlArgs.join(" ");
      expect(query).toContain("repository(");
      expect(query).toContain("issues(states:[OPEN])");
      expect(query).not.toContain("search(");
      expect(result).toContain("count: 2 of 978 total");
    });

    it("omits the states argument for an unfiltered --state all total", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "CLOSED" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({
          data: { repository: { issues: { totalCount: 1200 } } },
        }),
        stderr: "",
        exitCode: 0,
      });

      const result = await issueCommand(
        ["list", "--limit", "2", "--state", "all"],
        ctx,
      );

      const query = (mockedGhRaw.mock.calls[0][0] as string[]).join(" ");
      expect(query).toContain("issues { totalCount }");
      expect(query).not.toContain("states:");
      expect(result).toContain("count: 2 of 1200 total");
    });

    it("omits the total rather than guessing when the count lookup fails", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "OPEN" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: "",
        stderr: "boom",
        exitCode: 1,
      });

      const result = await issueCommand(
        ["list", "--limit", "2", "--label", "bug"],
        ctx,
      );

      expect(result).toContain("count: 2 (showing first 2)");
      expect(result).not.toContain("total");
    });

    it("drops the state qualifier when --state all is requested", async () => {
      mockedGhJson.mockResolvedValue([
        { number: 1, title: "A", state: "OPEN" },
        { number: 2, title: "B", state: "CLOSED" },
      ]);
      mockedGhRaw.mockResolvedValue({
        stdout: JSON.stringify({ data: { search: { issueCount: 9 } } }),
        stderr: "",
        exitCode: 0,
      });

      await issueCommand(
        ["list", "--limit", "2", "--state", "all", "--label", "bug"],
        ctx,
      );

      const gqlArgs = mockedGhRaw.mock.calls[0][0] as string[];
      const searchQuery = gqlArgs.find((a) => a.startsWith("q="));
      expect(searchQuery).not.toContain("is:open");
      expect(searchQuery).not.toContain("is:closed");
    });

    it("throws VALIDATION_ERROR for unknown --fields", async () => {
      await expect(
        issueCommand(["list", "--fields", "nonexistent"], ctx),
      ).rejects.toThrow(AxiError);

      try {
        await issueCommand(["list", "--fields", "nonexistent"], ctx);
      } catch (e) {
        expect((e as AxiError).code).toBe("VALIDATION_ERROR");
        expect((e as AxiError).message).toContain("nonexistent");
      }
    });
  });

  describe("view", () => {
    it("returns detail", async () => {
      mockedGhJson.mockResolvedValue({
        number: 42,
        title: "Critical bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "Some issue body",
      });

      const result = await issueCommand(["view", "42"], ctx);

      expect(result).toContain("42");
      expect(result).toContain("Critical bug");
      expect(result).toContain("open");
      expect(result).toContain("alice");
    });

    it("includes issueType in the --json field list and renders type", async () => {
      mockedGhJson.mockResolvedValue({
        number: 42,
        title: "Critical bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "Some issue body",
        issueType: { name: "Bug" },
      });

      const result = await issueCommand(["view", "42"], ctx);

      const callArgs = mockedGhJson.mock.calls[0][0] as string[];
      const jsonIdx = callArgs.indexOf("--json");
      expect(callArgs[jsonIdx + 1]).toContain("issueType");
      expect(result).toContain("type: Bug");
    });

    it("renders type as none when no issueType is set", async () => {
      mockedGhJson.mockResolvedValue({
        number: 42,
        title: "Critical bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "Some issue body",
        issueType: null,
      });

      const result = await issueCommand(["view", "42"], ctx);
      expect(result).toContain("type: none");
    });

    it("falls back when gh does not support the issueType field", async () => {
      mockedGhJson.mockRejectedValueOnce(
        new AxiError('unknown JSON field: "issueType"', "UNKNOWN"),
      );
      mockedGhJson.mockResolvedValueOnce({
        number: 42,
        title: "Critical bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "Some issue body",
      });

      const result = await issueCommand(["view", "42"], ctx);
      expect(result).toContain("Critical bug");
      expect(result).not.toContain("type: none");
    });

    it("omits help suggestions from detail view", async () => {
      mockedGhJson.mockResolvedValue({
        number: 42,
        title: "Bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "body",
      });
      const result = await issueCommand(["view", "42"], ctx);
      expect(result).not.toMatch(/^help\[/m);
    });

    it("truncates comment bodies over 800 chars by default", async () => {
      const longBody = "a".repeat(1000);
      mockedGhJson.mockResolvedValue({
        number: 42,
        title: "Bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "body",
        comments: [
          {
            author: { login: "bob" },
            createdAt: "2024-01-02T00:00:00Z",
            body: longBody,
          },
        ],
      });

      const result = await issueCommand(["view", "42", "--comments"], ctx);

      expect(result).toContain("truncated");
      expect(result).not.toContain(longBody);
    });

    it("returns the complete comment body with --full --comments", async () => {
      const longBody = "a".repeat(1000);
      mockedGhJson.mockResolvedValue({
        number: 42,
        title: "Bug",
        state: "OPEN",
        author: { login: "alice" },
        createdAt: "2024-01-01T00:00:00Z",
        body: "body",
        comments: [
          {
            author: { login: "bob" },
            createdAt: "2024-01-02T00:00:00Z",
            body: longBody,
          },
        ],
      });

      const result = await issueCommand(
        ["view", "42", "--full", "--comments"],
        ctx,
      );

      expect(result).toContain(longBody);
      expect(result).not.toContain("... (truncated");
    });
  });

  describe("create", () => {
    it("requires --title", async () => {
      await expect(issueCommand(["create"], ctx)).rejects.toThrow(AxiError);
    });

    it("requires a body with a VALIDATION_ERROR before calling gh", async () => {
      const err = await issueCommand(
        ["create", "--title", "No body"],
        ctx,
      ).catch((e: unknown) => e);

      expect(err).toBeInstanceOf(AxiError);
      expect((err as AxiError).code).toBe("VALIDATION_ERROR");
      expect((err as AxiError).message).toContain("--body");
      expect(mockedGhExec).not.toHaveBeenCalled();
      expect(mockedGhJson).not.toHaveBeenCalled();
    });

    it("documents that a body is required in create help", async () => {
      const help = await issueCommand(["--help"], ctx);

      expect(help).toContain(
        "--body <text> or --body-file <path> (one required unless --attach is given)",
      );
    });

    it("returns created issue", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "New issue",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
      });

      const result = await issueCommand(
        ["create", "--title", "New issue", "--body", "b"],
        ctx,
      );

      expect(result).toContain("99");
      expect(result).toContain("New issue");
      expect(mockedGhExec).toHaveBeenCalledWith(
        expect.arrayContaining(["issue", "create", "--title", "New issue"]),
        ctx,
      );
    });

    it("applies --type via graphql mutation and renders the type", async () => {
      // 1) resolve type
      mockTypeQueryOnce([
        { id: "T_task", name: "Task" },
        { id: "T_feat", name: "Feature" },
      ]);
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "New",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
        id: "I_node99",
      });
      // 2) apply mutation
      mockTypeMutationOnce();

      const result = await issueCommand(
        ["create", "--title", "New", "--body", "b", "--type", "Task"],
        ctx,
      );

      expect(result).toContain("type: Task");

      // Verify resolve query was issued
      const resolveCall = mockedGhRaw.mock.calls.find((c) =>
        (c[0] as string[]).some(
          (a) => typeof a === "string" && a.includes("issueTypes"),
        ),
      );
      expect(resolveCall).toBeDefined();

      // Verify mutation was issued with issue node ID and type id
      const mutationCall = mockedGhRaw.mock.calls.find((c) =>
        (c[0] as string[]).some(
          (a) => typeof a === "string" && a.includes("updateIssue"),
        ),
      );
      expect(mutationCall).toBeDefined();
      const flat = (mutationCall![0] as string[]).join(" ");
      expect(flat).toContain("I_node99");
      expect(flat).toContain("T_task");
    });

    it("matches --type case-insensitively", async () => {
      mockTypeQueryOnce([{ id: "T_task", name: "Task" }]);
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "New",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
        id: "I_node99",
      });
      mockTypeMutationOnce();

      const result = await issueCommand(
        ["create", "--title", "New", "--body", "b", "--type", "task"],
        ctx,
      );

      expect(result).toContain("type: Task");
    });

    it("rejects unknown --type with a hint listing supported types", async () => {
      mockTypeQueryOnce([
        { id: "T_task", name: "Task" },
        { id: "T_feat", name: "Feature" },
        { id: "T_bug", name: "Bug" },
      ]);

      await expect(
        issueCommand(
          ["create", "--title", "X", "--body", "b", "--type", "Bogus"],
          ctx,
        ),
      ).rejects.toThrow(AxiError);

      mockTypeQueryOnce([
        { id: "T_task", name: "Task" },
        { id: "T_feat", name: "Feature" },
        { id: "T_bug", name: "Bug" },
      ]);

      try {
        await issueCommand(
          ["create", "--title", "X", "--body", "b", "--type", "Bogus"],
          ctx,
        );
      } catch (e) {
        expect((e as AxiError).code).toBe("VALIDATION_ERROR");
        expect((e as AxiError).message).toContain("Task");
        expect((e as AxiError).message).toContain("Feature");
        expect((e as AxiError).message).toContain("Bug");
      }
      // No gh issue create should have been called when type resolution fails
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("rejects --type without a value", async () => {
      await expect(
        issueCommand(["create", "--title", "X", "--type"], ctx),
      ).rejects.toThrow(AxiError);
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("forwards --blocked-by and --blocking to gh issue create", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "Blocked issue",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "Blocked issue",
          "--body",
          "b",
          "--blocked-by",
          "200",
          "--blocked-by",
          "https://github.com/octo/repo/issues/201",
          "--blocking",
          "300,301",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "create",
        "--title",
        "Blocked issue",
        "--body",
        "b",
        "--blocked-by",
        "200",
        "--blocked-by",
        "https://github.com/octo/repo/issues/201",
        "--blocking",
        "300,301",
      ]);
    });

    it("rejects a dangling --blocked-by on create", async () => {
      await expect(
        issueCommand(
          ["create", "--title", "X", "--body", "b", "--blocked-by"],
          ctx,
        ),
      ).rejects.toThrow("--blocked-by requires a value");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("passes all repeated --label flags to gh issue create (two labels)", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "Multi-label issue",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "Multi-label issue",
          "--body",
          "b",
          "--label",
          "enhancement",
          "--label",
          "ready-for-agent",
        ],
        ctx,
      );

      const callArgs = mockedGhExec.mock.calls[0][0] as string[];
      expect(callArgs.filter((a) => a === "--label")).toHaveLength(2);
      expect(callArgs).toContain("enhancement");
      expect(callArgs).toContain("ready-for-agent");
    });

    it("passes all repeated --label flags to gh issue create (three labels)", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/100\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 100,
        title: "Triple-label issue",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/100",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "Triple-label issue",
          "--body",
          "b",
          "--label",
          "bug",
          "--label",
          "enhancement",
          "--label",
          "good first issue",
        ],
        ctx,
      );

      const callArgs = mockedGhExec.mock.calls[0][0] as string[];
      expect(callArgs.filter((a) => a === "--label")).toHaveLength(3);
      expect(callArgs).toContain("bug");
      expect(callArgs).toContain("enhancement");
      expect(callArgs).toContain("good first issue");
    });

    it("still passes a single --label flag correctly (no regression)", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/101\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 101,
        title: "Single-label issue",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/101",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "Single-label issue",
          "--body",
          "b",
          "--label",
          "bug",
        ],
        ctx,
      );

      const callArgs = mockedGhExec.mock.calls[0][0] as string[];
      expect(callArgs.filter((a) => a === "--label")).toHaveLength(1);
      expect(callArgs).toContain("bug");
    });
  });

  describe("list and create with repeatable flags", () => {
    it("passes all repeated --label filters to gh issue list", async () => {
      mockedGhJson.mockResolvedValue([]);

      await issueCommand(["list", "--label", "bug", "--label", "chore"], ctx);

      expect(mockedGhJson.mock.calls[0][0]).toEqual([
        "issue",
        "list",
        "--json",
        "number,title,state,author,createdAt",
        "--limit",
        "30",
        "--label",
        "bug",
        "--label",
        "chore",
      ]);
    });

    it("passes all repeated --project flags to gh issue create", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/102\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 102,
        title: "T",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/102",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "T",
          "--body",
          "b",
          "--project",
          "Roadmap",
          "--project",
          "Q3",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "create",
        "--title",
        "T",
        "--body",
        "b",
        "--project",
        "Roadmap",
        "--project",
        "Q3",
      ]);
    });

    it("rejects an empty --label value instead of dropping it", async () => {
      await expect(issueCommand(["list", "--label="], ctx)).rejects.toThrow(
        "--label requires a value",
      );
      expect(mockedGhJson).not.toHaveBeenCalled();
    });

    it.each(["--assignee", "--author", "--milestone"])(
      "rejects an empty %s filter instead of listing unfiltered",
      async (flag) => {
        for (const argv of [
          ["list", `${flag}=`],
          ["list", `${flag}=  `],
          ["list", flag],
        ]) {
          const err = await issueCommand(argv, ctx).catch((e: unknown) => e);
          expect(err).toBeInstanceOf(AxiError);
          expect((err as AxiError).code).toBe("VALIDATION_ERROR");
          expect((err as AxiError).message).toBe(`${flag} requires a value`);
        }
        expect(mockedGhJson).not.toHaveBeenCalled();
      },
    );

    it("still forwards non-empty single-value list filters", async () => {
      mockedGhJson.mockResolvedValue([]);

      await issueCommand(
        ["list", "--assignee=octocat", "--author", "hubot", "--milestone=v1"],
        ctx,
      );

      const ghArgs = mockedGhJson.mock.calls[0][0];
      expect(ghArgs).toEqual(
        expect.arrayContaining([
          "--assignee",
          "octocat",
          "--author",
          "hubot",
          "--milestone",
          "v1",
        ]),
      );
    });
  });

  describe("edit with repeatable flags", () => {
    function mockEditedIssue(): void {
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValue({
        number: 276,
        title: "X",
        state: "OPEN",
        labels: [],
        assignees: [],
        id: "I_node276",
      });
    }

    it("passes all repeated --add-label flags to gh issue edit", async () => {
      mockEditedIssue();

      await issueCommand(
        ["edit", "276", "--add-label", "bug", "--add-label", "ready-for-agent"],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "edit",
        "276",
        "--add-label",
        "bug",
        "--add-label",
        "ready-for-agent",
      ]);
    });

    it("forwards the blocked-by and blocking add/remove flags to gh issue edit", async () => {
      mockEditedIssue();

      await issueCommand(
        [
          "edit",
          "276",
          "--add-blocked-by",
          "200",
          "--add-blocked-by",
          "201",
          "--remove-blocked-by",
          "202",
          "--add-blocking",
          "300",
          "--remove-blocking",
          "https://github.com/octo/repo/issues/301",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "edit",
        "276",
        "--add-blocked-by",
        "200",
        "--add-blocked-by",
        "201",
        "--remove-blocked-by",
        "202",
        "--add-blocking",
        "300",
        "--remove-blocking",
        "https://github.com/octo/repo/issues/301",
      ]);
    });

    it("passes all repeated --remove-label flags to gh issue edit", async () => {
      mockEditedIssue();

      await issueCommand(
        [
          "edit",
          "276",
          "--remove-label",
          "needs-triage",
          "--remove-label",
          "needs-info",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "edit",
        "276",
        "--remove-label",
        "needs-triage",
        "--remove-label",
        "needs-info",
      ]);
    });

    it("applies adds and removes together without dropping any", async () => {
      mockEditedIssue();

      await issueCommand(
        [
          "edit",
          "276",
          "--add-label",
          "bug",
          "--add-label",
          "ready-for-agent",
          "--remove-label",
          "needs-triage",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "edit",
        "276",
        "--add-label",
        "bug",
        "--add-label",
        "ready-for-agent",
        "--remove-label",
        "needs-triage",
      ]);
    });

    it("passes all repeated assignee flags to gh issue edit", async () => {
      mockEditedIssue();

      await issueCommand(
        [
          "edit",
          "276",
          "--add-assignee",
          "octocat",
          "--add-assignee",
          "hubot",
          "--remove-assignee",
          "monalisa",
          "--remove-assignee",
          "ghost",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "edit",
        "276",
        "--add-assignee",
        "octocat",
        "--add-assignee",
        "hubot",
        "--remove-assignee",
        "monalisa",
        "--remove-assignee",
        "ghost",
      ]);
    });

    it("still passes a single --add-label correctly (no regression)", async () => {
      mockEditedIssue();

      await issueCommand(["edit", "276", "--add-label", "bug"], ctx);

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "edit",
        "276",
        "--add-label",
        "bug",
      ]);
    });

    it("rejects a dangling --add-label instead of editing nothing", async () => {
      mockEditedIssue();

      await expect(
        issueCommand(["edit", "276", "--add-label"], ctx),
      ).rejects.toThrow("--add-label requires a value");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });

  describe("create with repeatable flags", () => {
    it("passes all repeated --assignee flags to gh issue create", async () => {
      mockedGhExec.mockResolvedValue("https://github.com/o/r/issues/276\n");
      mockedGhJson.mockResolvedValue({
        number: 276,
        title: "T",
        state: "OPEN",
        url: "https://github.com/o/r/issues/276",
        id: "I_node276",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "T",
          "--body",
          "b",
          "--assignee",
          "octocat",
          "--assignee",
          "hubot",
        ],
        ctx,
      );

      expect(mockedGhExec.mock.calls[0][0]).toEqual([
        "issue",
        "create",
        "--title",
        "T",
        "--body",
        "b",
        "--assignee",
        "octocat",
        "--assignee",
        "hubot",
      ]);
    });
  });

  describe("edit with --type", () => {
    it("applies --type via graphql mutation", async () => {
      // 1) resolve type
      mockTypeQueryOnce([
        { id: "T_task", name: "Task" },
        { id: "T_feat", name: "Feature" },
      ]);
      mockedGhJson.mockResolvedValue({
        number: 10,
        title: "X",
        state: "OPEN",
        labels: [],
        assignees: [],
        id: "I_node10",
      });
      // 2) apply mutation
      mockTypeMutationOnce();

      const result = await issueCommand(
        ["edit", "10", "--type", "Feature"],
        ctx,
      );

      expect(result).toContain("type: Feature");
      // No `gh issue edit` should be invoked when only --type is provided
      expect(mockedGhExec).not.toHaveBeenCalled();

      const mutationCall = mockedGhRaw.mock.calls.find((c) =>
        (c[0] as string[]).some(
          (a) => typeof a === "string" && a.includes("updateIssue"),
        ),
      );
      expect(mutationCall).toBeDefined();
      const flat = (mutationCall![0] as string[]).join(" ");
      expect(flat).toContain("I_node10");
      expect(flat).toContain("T_feat");
    });

    it("clears the type when --no-type is passed", async () => {
      mockedGhJson.mockResolvedValue({
        number: 10,
        title: "X",
        state: "OPEN",
        labels: [],
        assignees: [],
        id: "I_node10",
      });
      mockTypeMutationOnce();

      await issueCommand(["edit", "10", "--no-type"], ctx);

      const mutationCall = mockedGhRaw.mock.calls.find((c) =>
        (c[0] as string[]).some(
          (a) => typeof a === "string" && a.includes("updateIssue"),
        ),
      );
      expect(mutationCall).toBeDefined();
      const flat = (mutationCall![0] as string[]).join(" ");
      // null literal embedded directly in the mutation
      expect(flat).toContain("issueTypeId:null");
    });

    it("does not clear type after a non-attach edit fails", async () => {
      mockedGhExec.mockRejectedValue(
        new AxiError("label does not exist", "VALIDATION_ERROR"),
      );

      await expect(
        issueCommand(
          ["edit", "10", "--no-type", "--add-label", "missing"],
          ctx,
        ),
      ).rejects.toThrow("label does not exist");

      expect(mockedGhJson).not.toHaveBeenCalled();
      expect(mockedGhRaw).not.toHaveBeenCalled();
    });

    it("rejects --type without a value", async () => {
      await expect(issueCommand(["edit", "10", "--type"], ctx)).rejects.toThrow(
        AxiError,
      );
      expect(mockedGhJson).not.toHaveBeenCalled();
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });

  describe("--body-file", () => {
    const markdownBody = "steps\n```sh\necho ok\n```\nIt's reproducible.";

    it("uses file contents for issue create", async () => {
      await withBodyFile(markdownBody, async (file) => {
        mockedGhExec.mockResolvedValue(
          "https://github.com/octo/repo/issues/99\n",
        );
        mockedGhJson.mockResolvedValue({
          number: 99,
          title: "New issue",
          state: "OPEN",
          url: "https://github.com/octo/repo/issues/99",
        });

        await issueCommand(
          ["create", "--title", "New issue", "--body-file", file],
          ctx,
        );

        expect(mockedGhExec).toHaveBeenCalledWith(
          ["issue", "create", "--title", "New issue", "--body", markdownBody],
          ctx,
        );
      });
    });

    it("uses file contents for issue edit", async () => {
      await withBodyFile(markdownBody, async (file) => {
        mockedGhExec.mockResolvedValue("");
        mockedGhJson.mockResolvedValue({
          number: 99,
          title: "New issue",
          state: "OPEN",
          labels: [],
          assignees: [],
        });

        await issueCommand(["edit", "99", "--body-file", file], ctx);

        expect(mockedGhExec).toHaveBeenCalledWith(
          ["issue", "edit", "99", "--body", markdownBody],
          ctx,
        );
      });
    });

    it("uses file contents for issue comment", async () => {
      await withBodyFile(markdownBody, async (file) => {
        mockedGhExec.mockResolvedValue("");
        mockedGhJson.mockResolvedValue({
          comments: [
            {
              author: { login: "alice" },
              body: markdownBody,
              createdAt: "2026-01-01T00:00:00Z",
            },
          ],
        });

        await issueCommand(["comment", "99", "--body-file", file], ctx);

        expect(mockedGhExec).toHaveBeenCalledWith(
          ["issue", "comment", "99", "--body", markdownBody],
          ctx,
        );
      });
    });

    it.each([
      [
        ["create", "--title", "Large issue"],
        ["issue", "create", "--title", "Large issue"],
      ],
      [
        ["edit", "99"],
        ["issue", "edit", "99"],
      ],
      [
        ["comment", "99"],
        ["issue", "comment", "99"],
      ],
    ])(
      "forwards a 35000-character body for %j through a temporary file that holds the body and is removed",
      async (args, prefix) => {
        const largeBody = "x".repeat(35_000);
        await withBodyFile(largeBody, async (file) => {
          let bodyFile = "";
          let bodyFileContent = "";
          mockedGhExec.mockImplementation(async (ghArgs: string[]) => {
            bodyFile = ghArgs[ghArgs.indexOf("--body-file") + 1];
            bodyFileContent = readFileSync(bodyFile, "utf-8");
            return "https://github.com/octo/repo/issues/99\n";
          });
          mockedGhJson.mockResolvedValue({
            number: 99,
            title: "Large issue",
            state: "OPEN",
            url: "https://github.com/octo/repo/issues/99",
            labels: [],
            assignees: [],
            comments: [],
          });

          await issueCommand([...args, "--body-file", file], ctx);

          expect(mockedGhExec.mock.calls[0][0]).toEqual([
            ...prefix,
            "--body-file",
            bodyFile,
          ]);
          expect(bodyFile).not.toBe(file);
          expect(bodyFileContent).toBe(largeBody);
          expect(existsSync(bodyFile)).toBe(false);
        });
      },
    );
  });

  describe("reopen", () => {
    it("forwards --comment to gh issue reopen", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "closed" });
      mockedGhJson.mockResolvedValueOnce({ number: 10, state: "open" });
      mockedGhExec.mockResolvedValue("");

      const result = await issueCommand(
        ["reopen", "10", "--comment", "Reopened: the fix regressed"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "reopen", "10", "--comment", "Reopened: the fix regressed"],
        ctx,
      );
      expect(result).toContain("open");
    });

    it("says --comment was not posted when the issue is already open", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhJson.mockResolvedValueOnce({ number: 10, state: "open" });

      const result = await issueCommand(
        ["reopen", "10", "--comment", "x"],
        ctx,
      );

      expect(result).toContain("Already open");
      expect(result).toContain("--comment not applied");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });

  describe("close", () => {
    it("returns already closed when issue is already closed (idempotent)", async () => {
      // First call: check current state
      mockedGhJson.mockResolvedValueOnce({ state: "closed" });
      // Second call: fetch for display
      mockedGhJson.mockResolvedValueOnce({ number: 10, state: "closed" });

      const result = await issueCommand(["close", "10"], ctx);

      expect(result).toContain("closed");
      expect(result).toContain("Already closed");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("says --comment was not posted when the issue is already closed", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "closed" });
      mockedGhJson.mockResolvedValueOnce({ number: 10, state: "closed" });

      const result = await issueCommand(
        ["close", "10", "--comment", "Fixed upstream"],
        ctx,
      );

      expect(result).toContain("Already closed");
      expect(result).toContain("--comment not applied");
      expect(result).toContain("issue comment");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("names every close option it did not apply on an already closed issue", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "closed" });
      mockedGhJson.mockResolvedValueOnce({ number: 10, state: "closed" });

      const result = await issueCommand(
        ["close", "10", "--reason", "not_planned"],
        ctx,
      );

      expect(result).toContain("--reason not applied");
      expect(result).not.toContain("--comment");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it('normalizes documented not_planned to gh\'s "not planned" (separated form)', async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({ number: 42, state: "closed" });

      await issueCommand(["close", "42", "--reason", "not_planned"], ctx);

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "close", "42", "--reason", "not planned"],
        ctx,
      );
    });

    it('normalizes documented not_planned to gh\'s "not planned" (equals form)', async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({ number: 42, state: "closed" });

      await issueCommand(["close", "42", "--reason=not_planned"], ctx);

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "close", "42", "--reason", "not planned"],
        ctx,
      );
    });

    it("passes completed through unchanged", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({ number: 42, state: "closed" });

      await issueCommand(["close", "42", "--reason", "completed"], ctx);

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "close", "42", "--reason", "completed"],
        ctx,
      );
    });

    it("keeps the plain close output unchanged (no state_reason)", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({ number: 42, state: "CLOSED" });

      const result = await issueCommand(["close", "42"], ctx);

      expect(mockedGhJson).toHaveBeenLastCalledWith(
        ["issue", "view", "42", "--json", "number,state"],
        ctx,
      );
      expect(result).toContain("state: closed");
      expect(result).not.toContain("state_reason");
      expect(result).not.toContain("duplicate_of");
    });

    it("forwards --duplicate-of to gh and reports state_reason and duplicate_of", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({
        number: 42,
        state: "CLOSED",
        stateReason: "DUPLICATE",
      });

      const result = await issueCommand(
        ["close", "42", "--duplicate-of", "17"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "close", "42", "--duplicate-of", "17"],
        ctx,
      );
      expect(mockedGhJson).toHaveBeenLastCalledWith(
        ["issue", "view", "42", "--json", "number,state,stateReason"],
        ctx,
      );
      expect(result).toContain("state: closed");
      expect(result).toContain("state_reason: duplicate");
      expect(result).toContain("duplicate_of: 17");
    });

    it("forwards an equals-form --duplicate-of URL unchanged", async () => {
      const url = "https://github.com/octo/other/issues/9";
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({
        number: 42,
        state: "CLOSED",
        stateReason: "DUPLICATE",
      });

      const result = await issueCommand(
        ["close", "42", `--duplicate-of=${url}`, "--comment", "dupe"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "close", "42", "--duplicate-of", url, "--comment", "dupe"],
        ctx,
      );
      expect(result).toContain(url);
    });

    it("accepts --duplicate-of together with --reason duplicate", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({
        number: 42,
        state: "CLOSED",
        stateReason: "DUPLICATE",
      });

      await issueCommand(
        ["close", "42", "--reason", "duplicate", "--duplicate-of", "17"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        [
          "issue",
          "close",
          "42",
          "--reason",
          "duplicate",
          "--duplicate-of",
          "17",
        ],
        ctx,
      );
    });

    it("passes --reason duplicate through and reports state_reason without duplicate_of", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({
        number: 42,
        state: "CLOSED",
        stateReason: "DUPLICATE",
      });

      const result = await issueCommand(
        ["close", "42", "--reason", "duplicate"],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "close", "42", "--reason", "duplicate"],
        ctx,
      );
      expect(result).toContain("state_reason: duplicate");
      expect(result).not.toContain("duplicate_of");
    });

    it.each([["completed"], ["not_planned"]])(
      "rejects --duplicate-of with --reason %s before any gh call",
      async (reason) => {
        await expect(
          issueCommand(
            ["close", "42", "--reason", reason, "--duplicate-of", "17"],
            ctx,
          ),
        ).rejects.toThrow(
          "--duplicate-of can only be used with --reason duplicate",
        );
        expect(mockedGhJson).not.toHaveBeenCalled();
        expect(mockedGhExec).not.toHaveBeenCalled();
      },
    );

    it.each([
      [["--duplicate-of"]],
      [["--duplicate-of="]],
      [["--duplicate-of", " "]],
      [["--duplicate-of", "--comment", "hi"]],
      [["--duplicate-of", "--reason", "duplicate"]],
      [["--duplicate-of", "--duplicate-of", "17"]],
      [["--duplicate-of", "17", "--duplicate-of="]],
      [["--duplicate-of", "17", "--duplicate-of"]],
    ])(
      "rejects a missing or blank --duplicate-of value (%j) before any gh call",
      async (flagArgs) => {
        await expect(
          issueCommand(["close", "42", ...flagArgs], ctx),
        ).rejects.toThrow("--duplicate-of requires an issue number or URL");
        expect(mockedGhJson).not.toHaveBeenCalled();
        expect(mockedGhExec).not.toHaveBeenCalled();
      },
    );

    it.each([
      [
        ["--comment", "--duplicate-of", "17"],
        "--comment requires a value; got --duplicate-of, which is a flag. Use --comment=<value> for a dash-leading value.",
      ],
      [
        ["--reason", "--comment", "hi"],
        "--reason requires a value; got --comment, which is a flag. Use --reason=<value> for a dash-leading value.",
      ],
    ])(
      "rejects a close flag in another flag's value position (%j) before any gh call",
      async (flagArgs, message) => {
        await expect(
          issueCommand(["close", "42", ...flagArgs], ctx),
        ).rejects.toThrow(message);
        expect(mockedGhJson).not.toHaveBeenCalled();
        expect(mockedGhExec).not.toHaveBeenCalled();
      },
    );

    it("ignores a trailing --comment with no value and still closes", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({ number: 42, state: "closed" });

      await issueCommand(["close", "42", "--comment"], ctx);

      expect(mockedGhExec).toHaveBeenCalledWith(["issue", "close", "42"], ctx);
    });

    it.each([
      [["--duplicate-of", "17", "42"]],
      [["--duplicate-of=17", "42"]],
      [["--reason", "duplicate", "--duplicate-of", "17", "42"]],
    ])(
      "closes the positional issue, not the flag value, when flags come first (%j)",
      async (flagArgs) => {
        mockedGhJson.mockResolvedValueOnce({ state: "open" });
        mockedGhExec.mockResolvedValue("");
        mockedGhJson.mockResolvedValueOnce({
          number: 42,
          state: "CLOSED",
          stateReason: "DUPLICATE",
        });

        await issueCommand(["close", ...flagArgs], ctx);

        expect(mockedGhJson).toHaveBeenNthCalledWith(
          1,
          ["issue", "view", "42", "--json", "state"],
          ctx,
        );
        const closeArgv = mockedGhExec.mock.calls[0][0];
        expect(closeArgv.slice(0, 3)).toEqual(["issue", "close", "42"]);
        expect(closeArgv).toContain("--duplicate-of");
        expect(closeArgv[closeArgv.indexOf("--duplicate-of") + 1]).toBe("17");
      },
    );

    it.each([
      [["--duplicate-of", "17", "--duplicate-of", "18"]],
      [["--duplicate-of=17", "--duplicate-of", "18"]],
    ])(
      "rejects a repeated --duplicate-of (%j) before any gh call",
      async (flagArgs) => {
        await expect(
          issueCommand(["close", "42", ...flagArgs], ctx),
        ).rejects.toThrow("--duplicate-of may only be given once");
        expect(mockedGhJson).not.toHaveBeenCalled();
        expect(mockedGhExec).not.toHaveBeenCalled();
      },
    );

    it("forwards comment text that looks like a --duplicate-of option as the comment", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "open" });
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValueOnce({
        number: 42,
        state: "CLOSED",
        stateReason: "DUPLICATE",
      });

      await issueCommand(
        [
          "close",
          "42",
          "--duplicate-of",
          "17",
          "--comment",
          "--duplicate-of=17",
        ],
        ctx,
      );

      expect(mockedGhExec).toHaveBeenCalledWith(
        [
          "issue",
          "close",
          "42",
          "--duplicate-of",
          "17",
          "--comment",
          "--duplicate-of=17",
        ],
        ctx,
      );
    });

    it("stays idempotent for an already-closed issue with --duplicate-of", async () => {
      mockedGhJson.mockResolvedValueOnce({ state: "closed" });
      mockedGhJson.mockResolvedValueOnce({ number: 42, state: "closed" });

      const result = await issueCommand(
        ["close", "42", "--duplicate-of", "17"],
        ctx,
      );

      expect(result).toContain("Already closed");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });

  describe("lock", () => {
    it("returns already locked when issue is already locked (idempotent)", async () => {
      mockedGhJson.mockResolvedValue({ locked: true, state: "OPEN" });

      const result = await issueCommand(["lock", "10"], ctx);

      expect(result).toContain("Already locked");
      expect(mockedGhExec).not.toHaveBeenCalled();
    });
  });

  describe("transfer", () => {
    it("requires --to-repo", async () => {
      await expect(issueCommand(["transfer", "10"], ctx)).rejects.toThrow(
        AxiError,
      );
    });

    it("transfers to the destination repo provided by --to-repo", async () => {
      mockedGhExec.mockResolvedValue("");
      mockedGhJson.mockResolvedValue({
        number: 10,
        url: "https://github.com/dest/repo/issues/10",
      });

      const result = await issueCommand(
        ["transfer", "10", "--to-repo", "dest/repo"],
        ctx,
      );

      expect(result).toContain("dest/repo/issues/10");
      expect(mockedGhExec).toHaveBeenCalledWith(
        ["issue", "transfer", "10", "dest/repo"],
        ctx,
      );
      expect(mockedGhJson).toHaveBeenCalledWith([
        "issue",
        "view",
        "10",
        "--json",
        "number,url",
        "--repo",
        "dest/repo",
      ]);
    });

    it("builds the fallback URL on the configured host when the follow-up view fails", async () => {
      const originalHost = process.env.GH_HOST;
      process.env.GH_HOST = "git.example.com";
      try {
        mockedGhExec.mockResolvedValue("");
        mockedGhJson.mockRejectedValue(new AxiError("nope", "NOT_FOUND"));

        const result = await issueCommand(
          ["transfer", "10", "--to-repo", "dest/repo"],
          ctx,
        );

        expect(result).toContain("https://git.example.com/dest/repo/issues/10");
      } finally {
        if (originalHost === undefined) {
          delete process.env.GH_HOST;
        } else {
          process.env.GH_HOST = originalHost;
        }
      }
    });

    it("builds the fallback URL on github.com by default", async () => {
      const originalHost = process.env.GH_HOST;
      delete process.env.GH_HOST;
      try {
        mockedGhExec.mockResolvedValue("");
        mockedGhJson.mockRejectedValue(new AxiError("nope", "NOT_FOUND"));

        const result = await issueCommand(
          ["transfer", "10", "--to-repo", "dest/repo"],
          ctx,
        );

        expect(result).toContain("https://github.com/dest/repo/issues/10");
      } finally {
        if (originalHost === undefined) {
          delete process.env.GH_HOST;
        } else {
          process.env.GH_HOST = originalHost;
        }
      }
    });
  });

  describe("view --fields", () => {
    it("selects blockedBy and blocking as TOON with complete values", async () => {
      mockedGhJson.mockResolvedValue({
        blockedBy: [{ number: 7, title: "Upstream fix", state: "OPEN" }],
        blocking: [],
      });

      const result = await issueCommand(
        ["view", "42", "--fields", " blockedBy,blocking,blockedBy "],
        ctx,
      );

      expect(mockedGhJson).toHaveBeenCalledTimes(1);
      expect(mockedGhJson.mock.calls[0][0]).toEqual([
        "issue",
        "view",
        "42",
        "--json",
        "blockedBy,blocking",
      ]);
      expect(decode(result)).toEqual({
        issue: {
          blockedBy: [{ number: 7, title: "Upstream fix", state: "OPEN" }],
          blocking: [],
        },
      });
    });

    it("returns a selected body longer than the default truncation limit in full", async () => {
      const body = "line of issue body text\n".repeat(60);
      expect(body.length).toBeGreaterThan(500);
      mockedGhJson.mockResolvedValue({ body });

      const result = await issueCommand(
        ["view", "42", "--fields", "body"],
        ctx,
      );

      expect(decode(result)).toEqual({ issue: { body } });
    });

    it.each([
      [["--fields=notAField"]],
      [["--fields=title,"]],
      [["--fields=title", "--fields=number"]],
      [["--fields=title", "--comments"]],
      [["--fields=title", "--full"]],
    ])("refuses %j locally", async (flags) => {
      await expect(
        issueCommand(["view", "42", ...flags], ctx),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      expect(mockedGhJson).not.toHaveBeenCalled();
    });

    it("lists the selectable fields in help", async () => {
      expect(ISSUE_HELP).toContain("--fields <a,b,c>");
      expect(ISSUE_HELP).toMatch(/fields\{view\}:\n.*blockedBy, blocking/);
    });
  });

  describe("view with sub-issue relationships", () => {
    it("includes parent and subissues when the GraphQL augmentation returns data", async () => {
      mockedGhJson.mockImplementation(async (args: string[]) => {
        if (args[0] === "issue" && args[1] === "view") {
          return {
            number: 42,
            title: "Parent issue",
            state: "OPEN",
            author: { login: "alice" },
            createdAt: "2024-01-01T00:00:00Z",
            body: "body",
          };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return {
            data: {
              repository: {
                issue: {
                  parent: { number: 16 },
                  subIssues: {
                    totalCount: 3,
                    nodes: [{ number: 20 }, { number: 101 }, { number: 125 }],
                  },
                },
              },
            },
          };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(" ")}`);
      });

      const result = await issueCommand(["view", "42"], ctx);

      expect(result).toContain("subissues[3]: #20,#101,#125");
      expect(result).toContain("parent: #16");
    });

    it("omits parent and subissues fields when neither is present", async () => {
      mockedGhJson.mockImplementation(async (args: string[]) => {
        if (args[0] === "issue" && args[1] === "view") {
          return {
            number: 42,
            title: "Standalone",
            state: "OPEN",
            author: { login: "alice" },
            createdAt: "2024-01-01T00:00:00Z",
            body: "body",
          };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          return {
            data: {
              repository: {
                issue: {
                  parent: null,
                  subIssues: { totalCount: 0, nodes: [] },
                },
              },
            },
          };
        }
        throw new Error(`Unexpected ghJson call: ${args.join(" ")}`);
      });

      const result = await issueCommand(["view", "42"], ctx);

      expect(result).not.toContain("subissues");
      expect(result).not.toMatch(/^parent:/m);
    });

    it("still renders the issue when the sub-issue GraphQL call fails", async () => {
      mockedGhJson.mockImplementation(async (args: string[]) => {
        if (args[0] === "issue" && args[1] === "view") {
          return {
            number: 42,
            title: "Critical bug",
            state: "OPEN",
            author: { login: "alice" },
            createdAt: "2024-01-01T00:00:00Z",
            body: "body",
          };
        }
        if (args[0] === "api" && args[1] === "graphql") {
          throw new AxiError("graphql failed", "UNKNOWN");
        }
        throw new Error(`Unexpected ghJson call: ${args.join(" ")}`);
      });

      const result = await issueCommand(["view", "42"], ctx);

      expect(result).toContain("Critical bug");
      expect(result).not.toContain("subissues");
    });
  });

  describe("subissue", () => {
    function graphqlQueryArg(args: string[]): string {
      const fIdx = args.indexOf("-f");
      if (fIdx === -1) return "";
      const val = args[fIdx + 1] ?? "";
      return val.replace(/^query=/, "");
    }

    it("rejects unknown subissue subcommand", async () => {
      const result = await issueCommand(["subissue", "frobnicate"], ctx);
      expect(result).toContain("Unknown");
    });

    it("returns help when no subissue subcommand given", async () => {
      const result = await issueCommand(["subissue"], ctx);
      expect(result).toContain("subissue");
      expect(result).toContain("add");
      expect(result).toContain("remove");
      expect(result).toContain("list");
    });

    describe("add", () => {
      it("issues one addSubIssue mutation per child", async () => {
        const ghJsonCalls: string[][] = [];
        mockedGhJson.mockImplementation(async (args: string[]) => {
          ghJsonCalls.push(args);
          const query = graphqlQueryArg(args);
          if (query.includes("query") && !query.includes("mutation")) {
            // resolution query
            return {
              data: {
                repository: {
                  parent: { id: "P_1", number: 1 },
                  c0: { id: "C_2", number: 2 },
                  c1: { id: "C_3", number: 3 },
                  c2: { id: "C_4", number: 4 },
                },
              },
            };
          }
          // mutation
          const subIssueNumber = query.includes("C_2")
            ? 2
            : query.includes("C_3")
              ? 3
              : 4;
          return {
            data: {
              addSubIssue: { subIssue: { number: subIssueNumber } },
            },
          };
        });

        const result = await issueCommand(
          ["subissue", "add", "1", "2", "3", "4"],
          ctx,
        );

        // Four GraphQL calls total: one resolution query, one mutation per child.
        const graphqlCalls = ghJsonCalls.filter(
          (c) => c[0] === "api" && c[1] === "graphql",
        );
        expect(graphqlCalls).toHaveLength(4);

        const mutationQueries = graphqlCalls
          .map(graphqlQueryArg)
          .filter((q) => q.includes("mutation"));
        expect(mutationQueries).toHaveLength(3);
        expect(mutationQueries[0]).toContain('subIssueId: "C_2"');
        expect(mutationQueries[1]).toContain('subIssueId: "C_3"');
        expect(mutationQueries[2]).toContain('subIssueId: "C_4"');
        for (const mutationQuery of mutationQueries) {
          expect(mutationQuery.match(/addSubIssue/g)?.length).toBe(1);
        }

        expect(result).toContain("parent: #1");
        expect(result).toContain("#2");
        expect(result).toContain("#3");
        expect(result).toContain("#4");
      });

      it("requires at least one child", async () => {
        await expect(
          issueCommand(["subissue", "add", "1"], ctx),
        ).rejects.toThrow(AxiError);
      });

      it("requires a parent argument", async () => {
        await expect(issueCommand(["subissue", "add"], ctx)).rejects.toThrow(
          AxiError,
        );
      });

      it("reports already added children when a later add fails", async () => {
        mockedGhJson.mockImplementation(async (args: string[]) => {
          const query = graphqlQueryArg(args);
          if (query.includes("query") && !query.includes("mutation")) {
            return {
              data: {
                repository: {
                  parent: { id: "P_1", number: 1 },
                  c0: { id: "C_2", number: 2 },
                  c1: { id: "C_3", number: 3 },
                },
              },
            };
          }
          if (query.includes('subIssueId: "C_2"')) {
            return {
              data: { addSubIssue: { subIssue: { number: 2 } } },
            };
          }
          throw new AxiError("GraphQL add failed", "UNKNOWN");
        });

        await expect(
          issueCommand(["subissue", "add", "1", "2", "3"], ctx),
        ).rejects.toThrow(/Added before failure: #2/);
      });
    });

    describe("remove", () => {
      it("sends a single removeSubIssue mutation", async () => {
        const ghJsonCalls: string[][] = [];
        mockedGhJson.mockImplementation(async (args: string[]) => {
          ghJsonCalls.push(args);
          const query = graphqlQueryArg(args);
          if (query.includes("query") && !query.includes("mutation")) {
            return {
              data: {
                repository: {
                  parent: { id: "P_1", number: 1 },
                  c0: { id: "C_2", number: 2 },
                },
              },
            };
          }
          return { data: { removeSubIssue: { issue: { number: 1 } } } };
        });

        const result = await issueCommand(
          ["subissue", "remove", "1", "2"],
          ctx,
        );

        const graphqlCalls = ghJsonCalls.filter(
          (c) => c[0] === "api" && c[1] === "graphql",
        );
        const mutationCall = graphqlCalls.find((c) =>
          graphqlQueryArg(c).includes("mutation"),
        );
        expect(mutationCall).toBeDefined();
        expect(graphqlQueryArg(mutationCall!)).toContain("removeSubIssue");

        expect(result).toContain("parent: #1");
        expect(result).toContain("removed: #2");
      });

      it("requires both parent and child", async () => {
        await expect(
          issueCommand(["subissue", "remove", "1"], ctx),
        ).rejects.toThrow(AxiError);
      });
    });

    describe("list", () => {
      it("lists sub-issues of a parent", async () => {
        mockedGhJson.mockResolvedValue({
          data: {
            repository: {
              issue: {
                subIssues: {
                  totalCount: 2,
                  nodes: [
                    { number: 20, title: "Foo", state: "OPEN" },
                    { number: 101, title: "Bar", state: "CLOSED" },
                  ],
                },
              },
            },
          },
        });

        const result = await issueCommand(["subissue", "list", "1"], ctx);

        expect(result).toContain("parent: #1");
        expect(result).toContain("count: 2");
        expect(result).toContain("Foo");
        expect(result).toContain("Bar");
        expect(result).toContain("open");
        expect(result).toContain("closed");
      });

      it("renders count: 0 when there are no sub-issues", async () => {
        mockedGhJson.mockResolvedValue({
          data: {
            repository: {
              issue: { subIssues: { totalCount: 0, nodes: [] } },
            },
          },
        });

        const result = await issueCommand(["subissue", "list", "1"], ctx);
        expect(result).toContain("count: 0");
      });

      it("requires a parent argument", async () => {
        await expect(issueCommand(["subissue", "list"], ctx)).rejects.toThrow(
          AxiError,
        );
      });
    });
  });

  describe("--attach", () => {
    const assetUrl =
      "https://github.com/user-attachments/assets/11111111-2222-3333-4444-555555555555";

    it("documents --attach and the gh >= 2.99.0 requirement in help", async () => {
      const result = await issueCommand(["--help"], ctx);
      expect(result).toContain("--attach <path[#alt]>");
      expect(result).toContain("gh >= 2.99.0");
      expect(result).toContain("(repeatable");
    });

    it("does not pass --attach when the flag is absent", async () => {
      mockedGhExec.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "New issue",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
      });

      await issueCommand(
        ["create", "--title", "New issue", "--body", "b"],
        ctx,
      );

      const argv = mockedGhExec.mock.calls[0][0] as string[];
      expect(argv).not.toContain("--attach");
      expect(mockedGhExecWithAttachmentState).not.toHaveBeenCalled();
      expect(mockedEnsureAttachmentSupport).not.toHaveBeenCalled();
    });

    it("rejects old gh before inspecting an attach value", async () => {
      mockedEnsureAttachmentSupport.mockRejectedValue(
        new AxiError(
          "--attach requires gh 2.99.0+; installed gh 2.98.0",
          "VALIDATION_ERROR",
        ),
      );

      await expect(
        issueCommand(
          ["create", "--title", "UI bug", "--attach", "./missing.png"],
          ctx,
        ),
      ).rejects.toThrow("--attach requires gh 2.99.0+; installed gh 2.98.0");
      expect(mockedEnsureAttachmentSupport).toHaveBeenCalledOnce();
      expect(mockedGhExecWithAttachmentState).not.toHaveBeenCalled();
    });

    it("forwards repeated --attach on create and names uploaded asset URLs", async () => {
      await withPng(async (file) => {
        mockedGhExecWithAttachmentState.mockResolvedValue(
          "https://github.com/octo/repo/issues/99\n",
        );
        mockedGhJson.mockResolvedValue({
          number: 99,
          title: "UI bug",
          state: "OPEN",
          url: "https://github.com/octo/repo/issues/99",
          body: `![repro](${assetUrl})`,
        });

        const spec = `${file}#Login error`;
        const result = await issueCommand(
          ["create", "--title", "UI bug", "--attach", spec, "--attach", file],
          ctx,
        );

        expect(mockedGhExecWithAttachmentState).toHaveBeenCalledWith(
          [
            "issue",
            "create",
            "--title",
            "UI bug",
            "--body",
            "",
            "--attach",
            spec,
            "--attach",
            file,
          ],
          ctx,
        );
        expect(result).toContain("attachments");
        expect(result).toContain(file);
        expect(result).toContain(assetUrl);
      });
    });

    it("preserves a successful create when attachment readback fails", async () => {
      await withPng(async (file) => {
        const url = "https://github.com/octo/repo/issues/99";
        mockedGhExecWithAttachmentState.mockResolvedValue(`${url}\n`);
        mockedGhJson.mockRejectedValue(
          new AxiError("Could not fetch the created issue", "UNKNOWN"),
        );

        await expect(
          issueCommand(["create", "--title", "UI bug", "--attach", file], ctx),
        ).rejects.toMatchObject({
          message: `Mutation succeeded at ${url}, but follow-up operation failed: Could not fetch the created issue`,
        });
      });
    });

    it("forwards hash-containing attachment values unchanged", async () => {
      await withTempDir(async (dir) => {
        const file = join(dir, "screen#1.png");
        writeFileSync(file, TINY_PNG);
        const spec = `${file}#Login error`;
        mockedGhExecWithAttachmentState.mockResolvedValue(
          "https://github.com/octo/repo/issues/99\n",
        );
        mockedGhJson.mockResolvedValue({
          number: 99,
          title: "UI bug",
          state: "OPEN",
          url: "https://github.com/octo/repo/issues/99",
          body: `![Login error](${assetUrl})`,
        });

        const result = await issueCommand(
          ["create", "--title", "UI bug", "--attach", file, "--attach", spec],
          ctx,
        );

        expect(mockedGhExecWithAttachmentState).toHaveBeenCalledWith(
          [
            "issue",
            "create",
            "--title",
            "UI bug",
            "--body",
            "",
            "--attach",
            file,
            "--attach",
            spec,
          ],
          ctx,
        );
        expect(result).toContain(file);
        expect(result).toContain(assetUrl);
      });
    });

    it.each([
      [
        "create",
        ["create", "--title", "UI bug"],
        "https://github.com/octo/repo/issues/99\n",
      ],
      ["edit", ["edit", "99"], ""],
      [
        "comment",
        ["comment", "99"],
        "https://github.com/octo/repo/issues/99#issuecomment-12345\n",
      ],
    ])(
      "forwards the body file path on %s so relative attachment references resolve against its directory",
      async (_name, command, ghOutput) => {
        await withPng(async (file) => {
          const bodyFile = join(dirname(file), "body.md");
          writeFileSync(bodyFile, "![After](./repro.png)", "utf8");
          mockedGhExecWithAttachmentState.mockResolvedValue(ghOutput);
          mockedGhJson.mockResolvedValue({
            number: 99,
            title: "UI bug",
            state: "OPEN",
            url: "https://github.com/octo/repo/issues/99",
            labels: [],
            assignees: [],
            body: `![After](${assetUrl})`,
            user: { login: "alice" },
            created_at: "2026-01-01T00:00:00Z",
          });

          await issueCommand(
            [...command, "--body-file", bodyFile, "--attach", file],
            ctx,
          );

          expect(mockedGhExecWithAttachmentState).toHaveBeenCalledWith(
            ["issue", ...command, "--body-file", bodyFile, "--attach", file],
            ctx,
          );
        });
      },
    );

    it("reports only newly uploaded asset URLs on edit", async () => {
      await withPng(async (file) => {
        const oldUrl =
          "https://github.com/user-attachments/assets/00000000-0000-0000-0000-000000000000";
        mockedGhExecWithAttachmentState.mockResolvedValue("");
        mockedGhJson
          .mockResolvedValueOnce({ body: `old ${oldUrl}` })
          .mockResolvedValueOnce({
            number: 10,
            title: "T",
            state: "OPEN",
            labels: [],
            assignees: [],
            body: `old ${oldUrl}\nnew ${assetUrl}`,
          });

        const result = await issueCommand(
          ["edit", "10", "--attach", file],
          ctx,
        );

        expect(mockedGhExecWithAttachmentState).toHaveBeenCalledWith(
          ["issue", "edit", "10", "--attach", file],
          ctx,
        );
        expect(result).toContain(file);
        expect(result).toContain(assetUrl);
        expect(result).not.toContain(oldUrl);
      });
    });

    it("reports attachment and type edit outcomes separately", async () => {
      await withPng(async (file) => {
        mockedGhExecWithAttachmentState.mockResolvedValue("");
        mockedGhJson
          .mockResolvedValueOnce({ body: "before", id: "I_node10" })
          .mockResolvedValueOnce({
            number: 10,
            title: "T",
            state: "OPEN",
            labels: [],
            assignees: [],
            id: "I_node10",
            body: "after",
          });
        mockTypeMutationOnce();

        const result = await issueCommand(
          ["edit", "10", "--no-type", "--attach", file],
          ctx,
        );

        expect(result).toContain("attachment_operation: succeeded");
        expect(result).toContain("issue_type_edit: succeeded (cleared)");
      });
    });

    it("fetches the created attached comment by its emitted URL", async () => {
      await withPng(async (file) => {
        mockedGhExecWithAttachmentState.mockResolvedValue(
          "https://github.com/octo/repo/issues/99#issuecomment-12345\n",
        );
        mockedGhJson.mockResolvedValue({
          user: { login: "alice" },
          body: `![repro](${assetUrl})`,
          created_at: "2026-01-01T00:00:00Z",
        });

        const result = await issueCommand(
          ["comment", "99", "--attach", file],
          ctx,
        );

        expect(mockedGhExecWithAttachmentState).toHaveBeenCalledWith(
          ["issue", "comment", "99", "--attach", file],
          ctx,
        );
        expect(mockedGhJson).toHaveBeenCalledWith([
          "api",
          "repos/octo/repo/issues/comments/12345",
        ]);
        expect(result).toContain("alice");
        expect(result).toContain(file);
        expect(result).toContain(assetUrl);
      });
    });

    it("reports partial comment asset URLs", async () => {
      await withPng(async (file) => {
        const url = "https://github.com/octo/repo/issues/99#issuecomment-12345";
        mockedGhExecWithAttachmentState.mockRejectedValue(
          partialAttachmentError(url),
        );
        mockedGhJson.mockResolvedValue({
          user: { login: "alice" },
          body: assetUrl,
          created_at: "2026-01-01T00:00:00Z",
        });

        await expect(
          issueCommand(["comment", "99", "--attach", file], ctx),
        ).rejects.toMatchObject({ assetUrls: [assetUrl] });
      });
    });

    it("applies the requested type before surfacing partial create failure", async () => {
      await withPng(async (file) => {
        mockTypeQueryOnce([{ id: "T_bug", name: "Bug" }]);
        const url = "https://github.com/octo/repo/issues/99";
        mockedGhExecWithAttachmentState.mockRejectedValue(
          partialAttachmentError(url),
        );
        mockedGhJson.mockResolvedValue({
          number: 99,
          title: "UI bug",
          state: "OPEN",
          url,
          id: "I_node99",
          body: "",
        });
        mockTypeMutationOnce();

        await expect(
          issueCommand(
            ["create", "--title", "UI bug", "--type", "Bug", "--attach", file],
            ctx,
          ),
        ).rejects.toMatchObject({
          operationOutcomes: {
            attachment_operation: expect.stringMatching(/^failed/),
            issue_type_edit: "succeeded (set to Bug)",
          },
        });

        const mutationCall = mockedGhRaw.mock.calls.find((call) =>
          (call[0] as string[]).some(
            (arg) => typeof arg === "string" && arg.includes("updateIssue"),
          ),
        );
        expect(mutationCall?.[0]).toEqual(
          expect.arrayContaining(["-f", "id=I_node99", "-f", "typeId=T_bug"]),
        );
      });
    });

    it("clears the type before surfacing partial edit failure", async () => {
      await withPng(async (file) => {
        const url = "https://github.com/octo/repo/issues/10";
        mockedGhExecWithAttachmentState.mockRejectedValue(
          partialAttachmentError(url),
        );
        mockedGhJson
          .mockResolvedValueOnce({ body: "before", id: "I_node10" })
          .mockResolvedValueOnce({
            number: 10,
            title: "UI bug",
            state: "OPEN",
            labels: [],
            assignees: [],
            id: "I_node10",
            body: assetUrl,
          });
        mockTypeMutationOnce();

        await expect(
          issueCommand(["edit", "10", "--no-type", "--attach", file], ctx),
        ).rejects.toMatchObject({
          message: expect.stringMatching(
            /attachment_operation: failed \(Mutation succeeded.*attachment upload failed.*\); issue_type_edit: succeeded \(cleared\)/,
          ),
          assetUrls: [assetUrl],
        });

        const mutationCall = mockedGhRaw.mock.calls.find((call) =>
          (call[0] as string[]).some(
            (arg) => typeof arg === "string" && arg.includes("updateIssue"),
          ),
        );
        expect((mutationCall?.[0] as string[]).join(" ")).toContain(
          "issueTypeId:null",
        );
      });
    });

    it("applies an independent type edit when attachment failure has no URL", async () => {
      await withPng(async (file) => {
        mockedGhExecWithAttachmentState.mockRejectedValue(
          new AxiError("could not upload attachment", "NOT_FOUND"),
        );
        mockedGhJson.mockResolvedValue({
          number: 10,
          title: "UI bug",
          state: "OPEN",
          labels: [],
          assignees: [],
          id: "I_node10",
          body: "",
        });
        mockTypeMutationOnce();

        await expect(
          issueCommand(["edit", "10", "--no-type", "--attach", file], ctx),
        ).rejects.toMatchObject({
          code: "NOT_FOUND",
          message:
            "attachment_operation: failed (could not upload attachment); issue_type_edit: succeeded (cleared)",
        });

        const mutationCall = mockedGhRaw.mock.calls.find((call) =>
          (call[0] as string[]).some(
            (arg) => typeof arg === "string" && arg.includes("updateIssue"),
          ),
        );
        expect((mutationCall?.[0] as string[]).join(" ")).toContain(
          "issueTypeId:null",
        );
      });
    });

    it("preserves partial create state when fetching the issue fails", async () => {
      await withPng(async (file) => {
        mockTypeQueryOnce([{ id: "T_bug", name: "Bug" }]);
        const url = "https://github.com/octo/repo/issues/99";
        mockedGhExecWithAttachmentState.mockRejectedValue(
          partialAttachmentError(url),
        );
        mockedGhJson.mockRejectedValue(
          new AxiError("Could not fetch the created issue", "UNKNOWN"),
        );

        await expect(
          issueCommand(
            ["create", "--title", "UI bug", "--type", "Bug", "--attach", file],
            ctx,
          ),
        ).rejects.toMatchObject({
          operationOutcomes: {
            attachment_operation: expect.stringMatching(/^failed/),
            issue_type_edit: "failed (Could not fetch the created issue)",
          },
        });
      });
    });

    it("applies type before a failed partial-edit readback", async () => {
      await withPng(async (file) => {
        const url = "https://github.com/octo/repo/issues/10";
        mockedGhExecWithAttachmentState.mockRejectedValue(
          partialAttachmentError(url),
        );
        mockedGhJson
          .mockResolvedValueOnce({ body: "before", id: "I_node10" })
          .mockRejectedValueOnce(
            new AxiError("Could not fetch the edited issue", "UNKNOWN"),
          );
        mockTypeMutationOnce();

        await expect(
          issueCommand(["edit", "10", "--no-type", "--attach", file], ctx),
        ).rejects.toMatchObject({
          operationOutcomes: {
            attachment_operation: expect.stringMatching(/^failed/),
            issue_type_edit: "succeeded (cleared)",
          },
        });

        const mutationCall = mockedGhRaw.mock.calls.find((call) =>
          (call[0] as string[]).some(
            (arg) => typeof arg === "string" && arg.includes("updateIssue"),
          ),
        );
        expect(mutationCall).toBeDefined();
      });
    });

    it("preserves partial edit state when the type mutation fails", async () => {
      await withPng(async (file) => {
        const url = "https://github.com/octo/repo/issues/10";
        mockedGhExecWithAttachmentState.mockRejectedValue(
          partialAttachmentError(url),
        );
        mockedGhJson.mockResolvedValue({
          number: 10,
          title: "UI bug",
          state: "OPEN",
          labels: [],
          assignees: [],
          id: "I_node10",
          body: "",
        });
        mockedGhRaw.mockResolvedValueOnce({
          stdout: "",
          stderr: "HTTP 403: Forbidden",
          exitCode: 1,
        });

        await expect(
          issueCommand(["edit", "10", "--no-type", "--attach", file], ctx),
        ).rejects.toMatchObject({
          message: expect.stringMatching(
            /attachment_operation: failed \(Mutation succeeded at .*issues\/10.*attachment upload failed.*\); issue_type_edit: failed \(Insufficient permissions/,
          ),
        });
      });
    });

    it("still requires a body on comment when --attach is absent", async () => {
      await expect(issueCommand(["comment", "99"], ctx)).rejects.toThrow(
        /--body or --body-file is required/,
      );
      expect(mockedGhExec).not.toHaveBeenCalled();
    });

    it("delegates raw attachment values to gh unchanged", async () => {
      const values = ["#alt", "-", "--body", "./missing.png#alt", "./note.txt"];
      mockedGhExecWithAttachmentState.mockResolvedValue(
        "https://github.com/octo/repo/issues/99\n",
      );
      mockedGhJson.mockResolvedValue({
        number: 99,
        title: "T",
        state: "OPEN",
        url: "https://github.com/octo/repo/issues/99",
        body: "",
      });

      await issueCommand(
        [
          "create",
          "--title",
          "T",
          ...values.flatMap((value) => ["--attach", value]),
        ],
        ctx,
      );

      expect(mockedGhExecWithAttachmentState).toHaveBeenCalledWith(
        [
          "issue",
          "create",
          "--title",
          "T",
          "--body",
          "",
          ...values.flatMap((value) => ["--attach", value]),
        ],
        ctx,
      );
    });
  });
});
