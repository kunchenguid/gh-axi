import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { takeBoolFlag } from "./args.js";
import type { RepoContext } from "./context.js";
import { AxiError } from "./errors.js";
import { ghJson } from "./gh.js";
import { isStdinTTY, readStdinSync } from "./stdin.js";

/**
 * Shared body input, cleaning, and truncation for all entity types.
 *
 * Cleanups are only applied when content needs truncation.
 * When --full is used, the raw body is returned as-is.
 */

interface BodyFlagMatch {
  flag: string;
  value: string | undefined;
}

interface TakeBodyOptions {
  required?: boolean;
  inlineFlags?: string[];
  fileFlags?: string[];
  valueBoundaryFlags?: string[];
  label?: string;
  suggestions?: string[];
}

interface TruncateBodyOptions {
  fullHint?: string;
  originalHint?: string;
}

function defaultSuggestions(label: string): string[] {
  return [
    `Use --body "..." for inline ${label}, or --body-file <path> for markdown from a file`,
  ];
}

function isMissingValue(value: string | undefined): boolean {
  return value === undefined || value.trim() === "";
}

function isValueBoundary(arg: string | undefined, flags: string[]): boolean {
  if (arg === undefined) return false;
  return flags.some((flag) => arg === flag || arg.startsWith(`${flag}=`));
}

function takeFlagMatches(
  args: string[],
  flags: string[],
  valueBoundaryFlags: string[],
): BodyFlagMatch[] {
  const matches: BodyFlagMatch[] = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    let matched = false;

    for (const flag of flags) {
      const equalsPrefix = `${flag}=`;
      if (arg === flag) {
        const next = args[index + 1];
        const value =
          next !== undefined && !isValueBoundary(next, valueBoundaryFlags)
            ? next
            : undefined;
        const consumeCount = value === undefined ? 1 : 2;
        args.splice(index, consumeCount);
        index--;
        matches.push({ flag, value });
        matched = true;
        break;
      }

      if (arg.startsWith(equalsPrefix)) {
        args.splice(index, 1);
        index--;
        matches.push({ flag, value: arg.slice(equalsPrefix.length) });
        matched = true;
        break;
      }
    }

    if (matched) continue;
  }

  return matches;
}

/**
 * Read a body from piped stdin for the `-` sentinel (gh's own convention).
 * AXI commands must never hang waiting for input, so an interactive TTY is
 * refused before any read.
 */
export function readBodyStdin(flag: string, suggestions: string[]): string {
  const pipeExample = `Example: cat body.md | gh-axi <command> ${flag} -`;
  if (isStdinTTY()) {
    throw new AxiError(
      `${flag} - requires content piped via stdin; no pipe was detected`,
      "VALIDATION_ERROR",
      [pipeExample, ...suggestions],
    );
  }
  let content: string;
  try {
    content = readStdinSync();
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as NodeJS.ErrnoException).code)
        : "UNKNOWN";
    throw new AxiError(
      `Could not read ${flag} - from stdin (${code})`,
      "VALIDATION_ERROR",
      suggestions,
    );
  }
  if (content === "") {
    throw new AxiError(
      `${flag} -: no content received on stdin; nothing was piped`,
      "VALIDATION_ERROR",
      [pipeExample, ...suggestions],
    );
  }
  return content;
}

function readBodyFile(
  flag: string,
  path: string,
  suggestions: string[],
): string {
  if (path === "-") return readBodyStdin(flag, suggestions);
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? String((error as NodeJS.ErrnoException).code)
        : "UNKNOWN";
    if (code === "ENOENT") {
      throw new AxiError(
        `${flag} path not found: ${path}`,
        "VALIDATION_ERROR",
        suggestions,
      );
    }
    if (code === "EISDIR") {
      throw new AxiError(
        `${flag} must point to a readable UTF-8 file, not a directory: ${path}`,
        "VALIDATION_ERROR",
        suggestions,
      );
    }
    throw new AxiError(
      `Could not read ${flag} path: ${path} (${code})`,
      "VALIDATION_ERROR",
      suggestions,
    );
  }
}

/**
 * Resolve a command body from inline text, a UTF-8 file, or piped stdin (a
 * file flag value of `-`) and remove the flags.
 *
 * Optional bodies accept at most one source. Required bodies enforce exactly
 * one source and raise validation errors for missing, conflicting, or
 * unreadable input.
 */
export function takeBody(
  args: string[],
  options: TakeBodyOptions & { required: true },
): string;
export function takeBody(
  args: string[],
  options?: TakeBodyOptions,
): string | undefined;
export function takeBody(
  args: string[],
  options: TakeBodyOptions = {},
): string | undefined {
  const inlineFlags = options.inlineFlags ?? ["--body"];
  const fileFlags = options.fileFlags ?? ["--body-file"];
  const valueBoundaryFlags = [
    ...new Set([
      ...inlineFlags,
      ...fileFlags,
      ...(options.valueBoundaryFlags ?? []),
    ]),
  ];
  const label = options.label ?? "body";
  const suggestions = options.suggestions ?? defaultSuggestions(label);
  const inlineMatches = takeFlagMatches(args, inlineFlags, valueBoundaryFlags);
  const fileMatches = takeFlagMatches(args, fileFlags, valueBoundaryFlags);
  const matches = [...inlineMatches, ...fileMatches];

  if (matches.length === 0) {
    if (options.required) {
      throw new AxiError(
        `${inlineFlags[0]} or ${fileFlags[0]} is required`,
        "VALIDATION_ERROR",
        suggestions,
      );
    }
    return undefined;
  }

  if (matches.length > 1) {
    throw new AxiError(
      `Use only one ${label} source: ${matches.map((m) => m.flag).join(", ")} were provided`,
      "VALIDATION_ERROR",
      suggestions,
    );
  }

  const match = matches[0];
  const value = match.value;
  if (isMissingValue(value)) {
    const noun = fileFlags.includes(match.flag) ? "path" : "text";
    throw new AxiError(
      `${match.flag} requires ${noun}`,
      "VALIDATION_ERROR",
      suggestions,
    );
  }
  const resolvedValue = value ?? "";

  if (fileFlags.includes(match.flag)) {
    return readBodyFile(match.flag, resolvedValue, suggestions);
  }

  return resolvedValue;
}

/** Check the same view option at the command and SDK output boundaries. */
export function wantsBodyOnly(args: string[]): boolean {
  const end = args.indexOf("--");
  const options = args.slice(0, end === -1 ? undefined : end);
  if (!takeBoolFlag(options, "--body-only")) return false;
  // Repo and host flags have already been stripped. Other view options
  // change the output shape and cannot apply to verbatim Markdown.
  const other = options.find((arg) => arg.startsWith("--"));
  if (other) {
    throw new AxiError(
      `--body-only cannot combine with ${other.split("=", 1)[0]}`,
      "VALIDATION_ERROR",
    );
  }
  return true;
}

export async function viewBody(
  command: "pr" | "issue",
  number: number,
  ctx?: RepoContext,
): Promise<string> {
  const result = await ghJson<{ body: unknown }>(
    [command, "view", String(number), "--json", "body"],
    ctx,
  );
  if (result?.body === null) return "";
  if (typeof result?.body !== "string") {
    throw new AxiError("Expected a body from gh", "UNKNOWN");
  }
  return result.body;
}

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
};

/**
 * Reduce a comment written by a review bot to its readable text: drop HTML
 * comments (bots hide fingerprints and metadata in them) and tags, keep tag
 * contents, decode the entities `&` escaping produces, and collapse the blank
 * runs the removed markup leaves behind. Markdown is left alone.
 */
const HTML_TAG_RE =
  /<\/?(?:details|summary|p|br|hr|div|span|sub|sup|img|a|b|i|em|strong|code|pre|kbd|blockquote|ul|ol|li|table|thead|tbody|tr|th|td|h[1-6])(?:\s+[\w:-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*\s*\/?>/gi;

export function stripHtml(text: string): string {
  // Code spans and fences are literal: split them out so they keep their tags,
  // comments and entities. Odd indexes are the code segments.
  return text
    .split(/(<!--[\s\S]*?-->|```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/)
    .map((part, i) =>
      i % 2
        ? part.startsWith("<!--")
          ? ""
          : part
        : part
            .replace(HTML_TAG_RE, "")
            .replace(/&(?:amp|lt|gt|quot|nbsp|#39);/g, (m) => HTML_ENTITIES[m]),
    )
    .join("")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Clean up a body string to reduce token cost before truncation. */
export function cleanBody(text: string): string {
  // Normalize GitHub PR/issue URLs to short references
  let s = text.replace(
    /\[([^\]]+)\]\(https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)\)/g,
    "[$1](PR#$2)",
  );
  s = s.replace(
    /\[([^\]]+)\]\(https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)\)/g,
    "[$1](Issue#$2)",
  );
  s = s.replace(
    /(?<!\()https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/(\d+)/g,
    "PR#$1",
  );
  s = s.replace(
    /(?<!\()https:\/\/github\.com\/[^/]+\/[^/]+\/issues\/(\d+)/g,
    "Issue#$1",
  );
  // Strip markdown image embeds: ![alt](url) → [image: alt]
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, (_m, alt) =>
    alt ? `[image: ${alt}]` : "[image]",
  );
  // Strip long URLs (>80 chars) in markdown links: [text](longurl) → [text]
  s = s.replace(/\[([^\]]+)\]\(([^)]{80,})\)/g, "[$1]");
  // Strip standalone long URLs (>100 chars) not in markdown
  s = s.replace(/(?<!\()https?:\/\/\S{100,}/g, "[long URL removed]");
  // Collapse email-style quoted blocks (lines starting with >) to a summary
  s = s.replace(/(^|\n)(>\s?[^\n]*\n?){3,}/gm, "$1[quoted text removed]\n");
  return s;
}

/**
 * Truncate a body field for display.
 * Cleanups are only applied when truncation is needed.
 * Returns the raw body when it fits within maxLen.
 * Custom hints let callers avoid suggesting unavailable escape hatches.
 */
export function truncateBody(
  body: unknown,
  maxLen = 500,
  options: TruncateBodyOptions = {},
): string {
  if (typeof body !== "string" || !body) return "";
  if (body.length <= maxLen) return body;
  const originalHint = options.originalHint ?? "use --full to see original";
  const fullHint = options.fullHint ?? "use --full to see complete body";
  const cleaned = cleanBody(body);
  if (cleaned.length <= maxLen) {
    // Cleanup made it fit, but content was modified.
    if (cleaned !== body) {
      return (
        cleaned +
        "\n(cleaned, " +
        body.length +
        " chars original - " +
        originalHint +
        ")"
      );
    }
    return cleaned;
  }
  return (
    cleaned.slice(0, maxLen) +
    "\n... (truncated, " +
    cleaned.length +
    " chars total - " +
    fullHint +
    ")"
  );
}

export const LARGE_BODY_THRESHOLD = 30_000;

/**
 * Length of `arg` after Node (libuv `quote_cmd_arg`) quotes it for a Windows
 * command line. The 32,767-character limit applies to the quoted form, so a
 * body full of `"` or `\` can overflow it while its raw length looks safe.
 * An argument with no space, tab or quote is passed unquoted. Otherwise it
 * gains two outer quotes, a backslash before each `"`, and a doubled
 * backslash for each one that precedes a `"` or the closing quote. The same
 * count is used on every platform so the choice of inline or file does not
 * depend on where the tests run.
 */
function windowsQuotedLength(arg: string): number {
  if (arg === "") return 2;
  if (!/[ \t"]/.test(arg)) return arg.length;
  let extra = 2;
  let pendingBackslashes = 0;
  for (const ch of arg) {
    if (ch === "\\") {
      pendingBackslashes++;
    } else {
      if (ch === '"') extra += pendingBackslashes + 1;
      pendingBackslashes = 0;
    }
  }
  return arg.length + extra + pendingBackslashes;
}

/**
 * Execute a callback with arguments for forwarding a body to gh.
 *
 * Bodies whose Windows-quoted length is at or below `LARGE_BODY_THRESHOLD`
 * characters stay on the command line as `["--body", body]`. Larger bodies are
 * written to a temporary UTF-8 file and forwarded as `["--body-file", path]`
 * so that command-line length limits (32 KB on Windows, 128 KB on Linux) do
 * not reject the spawned process.
 * The temporary directory is removed when the callback settles. Commands whose
 * gh flags differ (for example `--notes`/`--notes-file`) pass their own names.
 */
export async function withBodyArgs<T>(
  body: string | undefined,
  fn: (bodyArgs: string[]) => Promise<T>,
  [inlineFlag, fileFlag]: [string, string] = ["--body", "--body-file"],
): Promise<T> {
  if (body === undefined) {
    return fn([]);
  }
  if (windowsQuotedLength(body) > LARGE_BODY_THRESHOLD) {
    const dir = mkdtempSync(join(tmpdir(), "gh-axi-body-"));
    const file = join(dir, "body.md");
    try {
      writeFileSync(file, body, "utf-8");
      return await fn([fileFlag, file]);
    } finally {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Cleanup is best-effort; never mask the callback's result or error.
      }
    }
  }
  return fn([inlineFlag, body]);
}
