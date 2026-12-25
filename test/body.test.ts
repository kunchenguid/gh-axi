import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { vi, describe, it, expect, beforeEach } from "vitest";

vi.mock("../src/stdin.js", () => ({
  readStdin: vi.fn(),
  readStdinSync: vi.fn(),
  isStdinTTY: vi.fn(),
}));

import { isStdinTTY, readStdinSync } from "../src/stdin.js";
import {
  cleanBody,
  stripHtml,
  takeBody,
  truncateBody,
  withBodyArgs,
  LARGE_BODY_THRESHOLD,
} from "../src/body.js";
import { AxiError } from "../src/errors.js";

const mockedIsStdinTTY = vi.mocked(isStdinTTY);
const mockedReadStdinSync = vi.mocked(readStdinSync);

function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "gh-axi-body-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("takeBody", () => {
  it("returns inline body text and removes the flag", () => {
    const args = ["--body", "hello", "--label", "bug"];

    expect(takeBody(args)).toBe("hello");
    expect(args).toEqual(["--label", "bug"]);
  });

  it("preserves dash-leading inline markdown body text", () => {
    const args = ["--body", "- item one\n- item two"];

    expect(takeBody(args)).toBe("- item one\n- item two");
    expect(args).toEqual([]);
  });

  it("reads UTF-8 body text from a file and removes the flag", () =>
    withTempDir((dir) => {
      const file = join(dir, "body.md");
      const body = "line 1\n```ts\nconst ok = true;\n```\nIt's fine.\n";
      writeFileSync(file, body, "utf8");
      const args = ["--body-file", file, "--label", "bug"];

      expect(takeBody(args)).toBe(body);
      expect(args).toEqual(["--label", "bug"]);
    }));

  it("supports equals-form --body-file values", () =>
    withTempDir((dir) => {
      const file = join(dir, "body.md");
      writeFileSync(file, "from equals", "utf8");

      expect(takeBody([`--body-file=${file}`])).toBe("from equals");
    }));

  it("returns undefined when the body is optional and omitted", () => {
    expect(takeBody(["--label", "bug"])).toBeUndefined();
  });

  it("requires exactly one body source when required", () => {
    expect(() => takeBody([], { required: true })).toThrow(AxiError);
    expect(() => takeBody([], { required: true })).toThrow(
      "--body or --body-file is required",
    );
  });

  it("rejects --body and --body-file together", () =>
    withTempDir((dir) => {
      const file = join(dir, "body.md");
      writeFileSync(file, "file body", "utf8");

      expect(() => takeBody(["--body", "inline", "--body-file", file])).toThrow(
        /Use only one body source/,
      );
    }));

  it("does not consume another body source flag as inline text", () =>
    withTempDir((dir) => {
      const file = join(dir, "body.md");
      writeFileSync(file, "file body", "utf8");

      expect(() => takeBody(["--body", "--body-file", file])).toThrow(
        /Use only one body source/,
      );
    }));

  it("treats configured value boundary flags as missing body text", () => {
    expect(() =>
      takeBody(["--body", "--notes-file", "notes.md"], {
        label: "release notes",
        valueBoundaryFlags: ["--notes-file"],
      }),
    ).toThrow("--body requires text");
  });

  it("rejects --body-file without a path", () => {
    expect(() => takeBody(["--body-file"])).toThrow(
      "--body-file requires path",
    );
  });

  it("reports a missing body file path clearly", () =>
    withTempDir((dir) => {
      const missing = join(dir, "missing.md");

      expect(() => takeBody(["--body-file", missing])).toThrow(`${missing}`);
      expect(() => takeBody(["--body-file", missing])).toThrow(
        "--body-file path not found",
      );
    }));

  it("reports an unreadable body file path clearly", () =>
    withTempDir((dir) => {
      expect(() => takeBody(["--body-file", dir])).toThrow(
        "--body-file must point to a readable UTF-8 file",
      );
    }));

  describe("--body-file - (stdin)", () => {
    beforeEach(() => {
      vi.resetAllMocks();
    });

    it("reads piped stdin and removes the flag", () => {
      const body = "line 1\n```ts\nconst ok = true;\n```\n";
      mockedIsStdinTTY.mockReturnValue(false);
      mockedReadStdinSync.mockReturnValue(body);
      const args = ["--body-file", "-", "--label", "bug"];

      expect(takeBody(args)).toBe(body);
      expect(args).toEqual(["--label", "bug"]);
      expect(mockedReadStdinSync).toHaveBeenCalledTimes(1);
    });

    it("supports the equals form --body-file=-", () => {
      mockedIsStdinTTY.mockReturnValue(false);
      mockedReadStdinSync.mockReturnValue("from pipe");

      expect(takeBody(["--body-file=-"])).toBe("from pipe");
    });

    it("applies to custom file flags such as --notes-file", () => {
      mockedIsStdinTTY.mockReturnValue(false);
      mockedReadStdinSync.mockReturnValue("notes from pipe");

      expect(
        takeBody(["--notes-file", "-"], {
          inlineFlags: ["--notes"],
          fileFlags: ["--notes-file"],
        }),
      ).toBe("notes from pipe");
    });

    it("refuses an interactive TTY instead of blocking on stdin", () => {
      mockedIsStdinTTY.mockReturnValue(true);

      expect(() => takeBody(["--body-file", "-"])).toThrow(AxiError);
      expect(() => takeBody(["--body-file", "-"])).toThrow(
        "--body-file - requires content piped via stdin",
      );
      expect(mockedReadStdinSync).not.toHaveBeenCalled();
    });

    it("rejects empty piped stdin", () => {
      mockedIsStdinTTY.mockReturnValue(false);
      mockedReadStdinSync.mockReturnValue("");

      expect(() => takeBody(["--body-file", "-"])).toThrow(
        "no content received on stdin",
      );
    });

    it("maps a stdin read failure to a validation error", () => {
      mockedIsStdinTTY.mockReturnValue(false);
      mockedReadStdinSync.mockImplementation(() => {
        throw Object.assign(new Error("resource busy"), { code: "EAGAIN" });
      });

      expect(() => takeBody(["--body-file", "-"])).toThrow(
        "Could not read --body-file - from stdin (EAGAIN)",
      );
    });

    it("still rejects combining --body with --body-file -", () => {
      expect(() => takeBody(["--body", "inline", "--body-file", "-"])).toThrow(
        /Use only one body source/,
      );
      expect(mockedReadStdinSync).not.toHaveBeenCalled();
    });
  });
});

describe("cleanBody", () => {
  it("normalizes GitHub PR markdown links to short references", () => {
    const input = "[Fix bug](https://github.com/cli/cli/pull/123)";
    expect(cleanBody(input)).toBe("[Fix bug](PR#123)");
  });

  it("normalizes GitHub issue markdown links to short references", () => {
    const input = "[Bug report](https://github.com/cli/cli/issues/456)";
    expect(cleanBody(input)).toBe("[Bug report](Issue#456)");
  });

  it("normalizes bare GitHub PR URLs", () => {
    const input = "See https://github.com/cli/cli/pull/789 for details";
    expect(cleanBody(input)).toBe("See PR#789 for details");
  });

  it("normalizes bare GitHub issue URLs", () => {
    const input = "Related to https://github.com/cli/cli/issues/100";
    expect(cleanBody(input)).toBe("Related to Issue#100");
  });

  it("does not normalize PR URL inside parentheses (markdown link target)", () => {
    // The negative lookbehind (?<!\() should prevent replacing URLs that are link targets
    const input = "[Fix](https://github.com/cli/cli/pull/123)";
    // This is a markdown link, handled by the first regex
    expect(cleanBody(input)).toBe("[Fix](PR#123)");
  });

  it("strips markdown image embeds with alt text", () => {
    const input = "![screenshot](https://example.com/img.png)";
    expect(cleanBody(input)).toBe("[image: screenshot]");
  });

  it("strips markdown image embeds without alt text", () => {
    const input = "![](https://example.com/img.png)";
    expect(cleanBody(input)).toBe("[image]");
  });

  it("strips long URLs in markdown links (>80 chars)", () => {
    const longUrl = "https://example.com/" + "a".repeat(80);
    const input = `[click here](${longUrl})`;
    expect(cleanBody(input)).toBe("[click here]");
  });

  it("preserves short URLs in markdown links", () => {
    const shortUrl = "https://example.com/short";
    const input = `[click here](${shortUrl})`;
    expect(cleanBody(input)).toBe(`[click here](${shortUrl})`);
  });

  it("strips standalone long URLs (>100 chars)", () => {
    const longUrl = "https://example.com/" + "a".repeat(100);
    const input = `Check ${longUrl} for info`;
    expect(cleanBody(input)).toBe("Check [long URL removed] for info");
  });

  it("collapses quoted blocks of 3+ lines", () => {
    const input = "> line1\n> line2\n> line3\n> line4";
    expect(cleanBody(input)).toContain("[quoted text removed]");
  });

  it("does not collapse fewer than 3 quoted lines", () => {
    const input = "> line1\n> line2\nsome text";
    expect(cleanBody(input)).toContain("> line1");
    expect(cleanBody(input)).toContain("> line2");
  });

  it("passes through plain text unchanged", () => {
    const input = "This is a simple body with no special content.";
    expect(cleanBody(input)).toBe(input);
  });
});

describe("truncateBody", () => {
  it("passes through short strings unchanged", () => {
    expect(truncateBody("short text", 500)).toBe("short text");
  });

  it("passes through strings exactly at maxLen", () => {
    const text = "x".repeat(500);
    expect(truncateBody(text, 500)).toBe(text);
  });

  it("truncates long strings", () => {
    const text = "x".repeat(600);
    const result = truncateBody(text, 500);
    expect(result).toContain("truncated");
    expect(result).toContain("600 chars total");
  });

  it("returns empty string for non-string input", () => {
    expect(truncateBody(null)).toBe("");
    expect(truncateBody(undefined)).toBe("");
    expect(truncateBody(123 as unknown)).toBe("");
  });

  it("returns empty string for empty string", () => {
    expect(truncateBody("")).toBe("");
  });

  it("applies cleaning before truncation and may avoid truncation", () => {
    // Create a body that is over 100 chars but cleaning brings it under
    const longUrl = "https://example.com/" + "a".repeat(100);
    const prefix = "Check ";
    const body = prefix + longUrl;
    // body is ~127 chars, after cleaning URL becomes [long URL removed] (~35 chars)
    const result = truncateBody(body, 100);
    // Should use standardized cleaned phrasing
    expect(result).toContain("cleaned,");
    expect(result).toContain("chars original");
    expect(result).toContain("use --full to see original");
  });

  it("truncates even after cleaning when still too long", () => {
    const text = "a".repeat(1000);
    const result = truncateBody(text, 100);
    expect(result.length).toBeLessThan(1000);
    expect(result).toContain("truncated");
  });

  it("uses default maxLen of 500", () => {
    const text = "x".repeat(501);
    const result = truncateBody(text);
    expect(result).toContain("truncated");
  });

  it("uses standardized truncation phrasing", () => {
    const text = "x".repeat(600);
    const result = truncateBody(text, 500);
    // Exact phrasing: "... (truncated, N chars total - use --full to see complete body)"
    expect(result).toContain("... (truncated, 600 chars total");
    expect(result).toContain("use --full to see complete body)");
  });

  it("uses standardized cleaned phrasing", () => {
    const longUrl = "https://example.com/" + "a".repeat(100);
    const prefix = "Check ";
    const body = prefix + longUrl;
    const result = truncateBody(body, 100);
    // Exact phrasing: "(cleaned, N chars original - use --full to see original)"
    expect(result).toMatch(/\(cleaned, \d+ chars original/);
  });
});

describe("withBodyArgs", () => {
  it("yields empty arguments when body is undefined", async () => {
    const received = await withBodyArgs(undefined, async (args) => args);
    expect(received).toEqual([]);
  });

  it("yields --body when content is at or under LARGE_BODY_THRESHOLD", async () => {
    const shortBody = "Short body text";
    const shortResult = await withBodyArgs(shortBody, async (args) => args);
    expect(shortResult).toEqual(["--body", shortBody]);

    const thresholdBody = "x".repeat(LARGE_BODY_THRESHOLD);
    const thresholdResult = await withBodyArgs(
      thresholdBody,
      async (args) => args,
    );
    expect(thresholdResult).toEqual(["--body", thresholdBody]);
  });

  it("yields --body-file with temp file when content exceeds LARGE_BODY_THRESHOLD and cleans up", async () => {
    const largeBody = "x".repeat(LARGE_BODY_THRESHOLD + 1);
    let capturedFile = "";

    const result = await withBodyArgs(largeBody, async (args) => {
      expect(args[0]).toBe("--body-file");
      capturedFile = args[1];
      expect(existsSync(capturedFile)).toBe(true);
      expect(readFileSync(capturedFile, "utf-8")).toBe(largeBody);
      return "done";
    });

    expect(result).toBe("done");
    expect(existsSync(capturedFile)).toBe(false);
  });

  // Issue #269: on Windows, Node quotes each argument before spawning gh, so a
  // body under the threshold can still overflow the 32,767-character command
  // line. The decision uses the quoted length.
  describe("measures the body as Windows quotes it", () => {
    const route = (body: string) => withBodyArgs(body, async (args) => args[0]);

    it("writes 29,999 characters holding 3,000 double quotes to a file (33,001 quoted)", async () => {
      const body = 'a "b" '.repeat(1500) + "x".repeat(29999 - 9000);
      expect(body.length).toBe(29999);
      expect(await route(body)).toBe("--body-file");
    });

    it("writes 29,999 characters holding 1,400 backslash-quote pairs to a file (32,801 quoted)", async () => {
      const body = '\\"x'.repeat(1400) + " " + "x".repeat(29999 - 4201);
      expect(body.length).toBe(29999);
      expect(await route(body)).toBe("--body-file");
    });

    it("writes 28,000 characters to a file when 1,999 backslashes before one quote bring it to 30,002 quoted", async () => {
      const body = "a b" + "\\".repeat(1999) + '"' + "x".repeat(28000 - 2003);
      expect(body.length).toBe(28000);
      expect(await route(body)).toBe("--body-file");
    });

    it("writes 29,000 characters ending in 1,000 backslashes after a space to a file (30,002 quoted)", async () => {
      const body = "a b" + "x".repeat(29000 - 1003) + "\\".repeat(1000);
      expect(body.length).toBe(29000);
      expect(await route(body)).toBe("--body-file");
    });

    it("keeps 29,999 characters ending in 1,000 backslashes inline when nothing needs quoting", async () => {
      const body = "x".repeat(29999 - 1000) + "\\".repeat(1000);
      expect(await route(body)).toBe("--body");
    });

    it("keeps 29,998 characters with a space inline (30,000 quoted)", async () => {
      const body = "a b" + "x".repeat(29998 - 3);
      expect(await route(body)).toBe("--body");
    });
  });

  it("cleans up temp file even if callback throws", async () => {
    const largeBody = "x".repeat(LARGE_BODY_THRESHOLD + 1);
    let capturedFile = "";

    await expect(
      withBodyArgs(largeBody, async (args) => {
        capturedFile = args[1];
        expect(existsSync(capturedFile)).toBe(true);
        throw new Error("callback failure");
      }),
    ).rejects.toThrow("callback failure");

    expect(existsSync(capturedFile)).toBe(false);
  });
});

describe("stripHtml", () => {
  it("keeps markup inside inline and fenced code", () => {
    expect(stripHtml("Replace `<div>` with `<span>` <b>now</b>")).toBe(
      "Replace `<div>` with `<span>` now",
    );
    expect(
      stripHtml('```html\n<div class="a">&amp;</div>\n```\n<p>x</p>'),
    ).toBe('```html\n<div class="a">&amp;</div>\n```\nx');
  });

  it("keeps generics and comparisons that are not HTML tags", () => {
    expect(stripHtml("use `Promise<void>` or `Vec<String>`")).toBe(
      "use `Promise<void>` or `Vec<String>`",
    );
    expect(stripHtml("if (a<b && c>d)")).toBe("if (a<b && c>d)");
    expect(stripHtml("x<i && y>z a<p || q>r Foo<a, B>")).toBe(
      "x<i && y>z a<p || q>r Foo<a, B>",
    );
    expect(stripHtml('<a href="u" target=_blank>l</a>')).toBe("l");
    expect(stripHtml("<details><summary>x</summary>y</details>")).toBe("xy");
  });

  // Intent: issue #248 asks for review-bot comments without their HTML.
  it("drops tags and hidden comments, keeps text, decodes entities", () => {
    const input =
      "<details>\n<summary>A &amp; B</summary>\n\nUse <code>x &lt; y</code>.\n</details>\n<!-- fingerprint -->";
    expect(stripHtml(input)).toBe("A & B\n\nUse x < y.");
  });

  it("leaves Markdown and non-tag angle brackets alone", () => {
    expect(stripHtml("`a < b` and 1 <2 and **bold**")).toBe(
      "`a < b` and 1 <2 and **bold**",
    );
  });
});

describe("stripHtml comments containing code", () => {
  it("removes a hidden comment that contains backticks", () => {
    expect(stripHtml("a <!-- note: `foo` --> b `<div>`")).toBe("a  b `<div>`");
  });
});
