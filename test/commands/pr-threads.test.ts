// Intent: issue #248 asks for `pr threads` (list review threads compactly,
// HTML stripped, unresolved by default) and `pr thread-reply --resolve`.
import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../../src/gh.js", () => ({
  ghJson: vi.fn(),
  ghExec: vi.fn(),
  ghExecWithAttachmentState: vi.fn(),
  ensureAttachmentSupport: vi.fn(),
  ghRaw: vi.fn(),
}));

import { ghJson } from "../../src/gh.js";
import { prCommand } from "../../src/commands/pr.js";
import { AxiError, MutationFollowupError } from "../../src/errors.js";
import type { RepoContext } from "../../src/context.js";

const mockedGhJson = vi.mocked(ghJson);

const ctx: RepoContext = {
  owner: "octo",
  name: "repo",
  nwo: "octo/repo",
  source: "flag",
};

const CODERABBIT_BODY = [
  "_⚠️ Potential issue_ | _🟠 Major_",
  "",
  "<details>",
  "<summary>Null check &amp; guard</summary>",
  "",
  "`items` may be <code>undefined</code> when the list is empty.",
  "</details>",
  "<!-- fingerprinting:phantom:triton -->",
].join("\n");

function thread(
  id: string,
  overrides: Partial<{
    isResolved: boolean;
    isOutdated: boolean;
    path: string | null;
    line: number | null;
    originalLine: number | null;
    totalCount: number;
    login: string | null;
    body: string;
  }> = {},
) {
  const o = {
    isResolved: false,
    isOutdated: false,
    path: "src/a.ts",
    line: 12,
    originalLine: 12,
    totalCount: 1,
    login: "coderabbitai",
    body: "Please rename this.",
    ...overrides,
  };
  return {
    id,
    isResolved: o.isResolved,
    isOutdated: o.isOutdated,
    path: o.path,
    line: o.line,
    originalLine: o.originalLine,
    comments: {
      totalCount: o.totalCount,
      nodes: [{ author: o.login ? { login: o.login } : null, body: o.body }],
    },
  };
}

function page(
  nodes: ReturnType<typeof thread>[],
  hasNextPage = false,
  endCursor: string | null = null,
) {
  return {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: { pageInfo: { hasNextPage, endCursor }, nodes },
        },
      },
    },
  };
}

beforeEach(() => {
  vi.resetAllMocks();
});

describe("pr threads", () => {
  it("lists unresolved threads one row each with HTML stripped", async () => {
    mockedGhJson.mockResolvedValueOnce(
      page([
        thread("PRRT_1", { body: CODERABBIT_BODY, totalCount: 3 }),
        thread("PRRT_2", { isResolved: true }),
        thread("PRRT_3", { isOutdated: true, line: null, originalLine: 40 }),
      ]),
    );

    const result = await prCommand(["threads", "42"], ctx);

    expect(mockedGhJson).toHaveBeenCalledWith(
      expect.arrayContaining([
        "api",
        "graphql",
        "-f",
        "owner=octo",
        "-f",
        "name=repo",
        "-F",
        "number=42",
      ]),
    );
    expect(result).toContain("summary: 2 unresolved of 3 threads");
    expect(result).toContain("PRRT_1");
    expect(result).toContain("src/a.ts:12");
    expect(result).toContain("coderabbitai");
    expect(result).toContain("Null check & guard");
    expect(result).toContain(
      "`items` may be undefined when the list is empty.",
    );
    expect(result).not.toMatch(/<\/?(details|summary|code)>|<!--/);
    expect(result).not.toContain("PRRT_2");
    expect(result).toContain("src/a.ts:40");
    expect(result).toContain("unresolved,outdated");
    expect(result).toContain("pr thread-reply <id>");
  });

  it("includes resolved threads with --all", async () => {
    mockedGhJson.mockResolvedValueOnce(
      page([thread("PRRT_1"), thread("PRRT_2", { isResolved: true })]),
    );

    const result = await prCommand(["threads", "42", "--all"], ctx);

    expect(result).toContain("PRRT_2");
    expect(result).toContain("resolved");
  });

  it("states zero explicitly and points at --all when everything is resolved", async () => {
    mockedGhJson.mockResolvedValueOnce(
      page([thread("PRRT_1", { isResolved: true })]),
    );

    const result = await prCommand(["threads", "42"], ctx);

    expect(result).toContain("0 unresolved review threads (1 resolved");
    expect(result).toContain("pr threads 42 --all -R octo/repo");
  });

  it("follows pagination until the last page", async () => {
    mockedGhJson
      .mockResolvedValueOnce(page([thread("PRRT_1")], true, "CURSOR1"))
      .mockResolvedValueOnce(page([thread("PRRT_2")]));

    const result = await prCommand(["threads", "42"], ctx);

    expect(mockedGhJson).toHaveBeenCalledTimes(2);
    expect(mockedGhJson.mock.calls[1][0]).toEqual(
      expect.arrayContaining(["-f", "after=CURSOR1"]),
    );
    expect(result).toContain("2 unresolved of 2 threads");
  });

  it("truncates long first comments unless --full is given", async () => {
    const long = "x".repeat(600);
    mockedGhJson.mockResolvedValue(page([thread("PRRT_1", { body: long })]));

    const short = await prCommand(["threads", "42"], ctx);
    const full = await prCommand(["threads", "42", "--full"], ctx);

    expect(short).toContain("use --full to see complete comment");
    expect(full).toContain(long);
  });

  it("fails with NOT_FOUND when the PR does not exist", async () => {
    mockedGhJson.mockResolvedValueOnce({
      data: { repository: { pullRequest: null } },
    });

    await expect(prCommand(["threads", "999"], ctx)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  it("rejects unknown flags before calling gh", async () => {
    await expect(prCommand(["threads", "42", "--bogus"], ctx)).rejects.toThrow(
      AxiError,
    );
    expect(mockedGhJson).not.toHaveBeenCalled();
  });
});

describe("pr thread-reply", () => {
  const replied = {
    data: {
      addPullRequestReviewThreadReply: {
        comment: { id: "C_1", url: "https://github.com/octo/repo/pull/42#r1" },
      },
    },
  };

  it("replies to the thread without resolving it by default", async () => {
    mockedGhJson.mockResolvedValueOnce(replied);

    const result = await prCommand(
      ["thread-reply", "PRRT_1", "--body", "Fixed."],
      ctx,
    );

    expect(mockedGhJson).toHaveBeenCalledTimes(1);
    expect(mockedGhJson.mock.calls[0][0]).toEqual(
      expect.arrayContaining(["-f", "thread=PRRT_1", "-f", "body=Fixed."]),
    );
    expect(result).toContain("resolved: no");
    expect(result).toContain("https://github.com/octo/repo/pull/42#r1");
  });

  it("resolves the thread after replying with --resolve", async () => {
    mockedGhJson.mockResolvedValueOnce(replied).mockResolvedValueOnce({
      data: { resolveReviewThread: { thread: { isResolved: true } } },
    });

    const result = await prCommand(
      ["thread-reply", "PRRT_1", "--body", "Fixed.", "--resolve"],
      ctx,
    );

    expect(mockedGhJson).toHaveBeenCalledTimes(2);
    expect(mockedGhJson.mock.calls[1][0].join(" ")).toContain(
      "resolveReviewThread",
    );
    expect(result).toContain("resolved: yes");
  });

  it("reports a follow-up error, not a retryable failure, when only the resolve step fails", async () => {
    mockedGhJson
      .mockResolvedValueOnce(replied)
      .mockRejectedValueOnce(new AxiError("boom", "UNKNOWN"));

    await expect(
      prCommand(
        ["thread-reply", "PRRT_1", "--body", "Fixed.", "--resolve"],
        ctx,
      ),
    ).rejects.toBeInstanceOf(MutationFollowupError);
  });

  it("fails with NOT_FOUND when GitHub returns no comment", async () => {
    mockedGhJson.mockResolvedValueOnce({
      data: { addPullRequestReviewThreadReply: null },
    });

    await expect(
      prCommand(["thread-reply", "PRRT_X", "--body", "hi"], ctx),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("requires a body and exactly one thread id before calling gh", async () => {
    await expect(prCommand(["thread-reply", "PRRT_1"], ctx)).rejects.toThrow(
      /body/,
    );
    await expect(
      prCommand(["thread-reply", "--body", "hi"], ctx),
    ).rejects.toThrow(/thread id/);
    expect(mockedGhJson).not.toHaveBeenCalled();
  });
});
