import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encode } from "@toon-format/toon";
import type { RepoContext } from "../context.js";
import { ghJson, ghExec } from "../gh.js";
import { AxiError } from "../errors.js";
import { getFlag, hasFlag, takeFlag, rejectUnknownFlags } from "../args.js";
import { parseFields, type ExtraFieldSpec } from "../fields.js";
import {
  field,
  lower,
  relativeTime,
  renderList,
  renderDetail,
  renderHelp,
  renderOutput,
  renderError,
  type FieldDef,
} from "../toon.js";
import { formatCountLine } from "../format.js";
import { getSuggestions } from "../suggestions.js";

export const RUN_FLAGS: Record<string, readonly string[]> = {
  list: [
    "--fields",
    "--limit",
    "--workflow",
    "--branch",
    "--status",
    "--event",
    "--user",
    "--commit",
  ],
  view: [
    "--job",
    "--attempt",
    "--conclusion",
    "--log",
    "--verbose",
    "--log-failed",
    "--lines",
  ],
  watch: [],
  rerun: ["--failed", "--debug", "--job"],
  cancel: [],
  delete: [],
  download: ["--name", "--dir"],
};

export const RUN_HELP = `usage: gh-axi run <subcommand> [flags]
subcommands[7]:
  list, view <id>, watch <id>, rerun <id>, cancel <id>, delete <id>, download <id>
note:
  manages existing runs; to trigger (dispatch) a workflow, use \`gh-axi workflow run <name> --ref <ref>\`
flags{list}:
  --workflow, --branch, --status, --event, --user, --commit, --limit (default 10), --fields <a,b,c>
flags{view}:
  --job <job-id>, --attempt <n> (select a historical run attempt; output names the run, attempt and head sha, and a mismatch fails), --log (or --verbose), --log-failed, --lines <start>-<end> (opt-in 1-indexed inclusive line range for --log/--log-failed/--verbose; omitted means output is unchanged), --conclusion <success|failure|cancelled|skipped> (filter jobs by conclusion)
  long --log/--log-failed output keeps the tail and may include full_log for grep searches; --lines returns that range instead and does not save the rest of the log
flags{rerun}:
  --failed, --debug, --job
flags{download}:
  --name, --dir
examples:
  gh-axi run list --workflow ci.yml --status failure
  gh-axi run view 123456 --log-failed
  gh-axi run rerun 123456 --failed`;

const listSchema: FieldDef[] = [
  field("databaseId", "id"),
  field("displayTitle", "title"),
  lower("status"),
  lower("conclusion"),
  field("workflowName", "workflow"),
  field("headBranch", "branch"),
  field("event"),
  relativeTime("createdAt", "created"),
];

const viewSchema: FieldDef[] = [
  field("databaseId", "id"),
  field("displayTitle", "title"),
  lower("status"),
  lower("conclusion"),
  field("workflowName", "workflow"),
  field("headBranch", "branch"),
  relativeTime("createdAt", "created"),
];

const jobSchema: FieldDef[] = [
  field("databaseId", "id"),
  field("name"),
  lower("status"),
  lower("conclusion"),
];

const stepSchema: FieldDef[] = [
  field("number"),
  field("name"),
  lower("status"),
  lower("conclusion"),
];

const RUN_LIST_EXTRA_FIELDS: Record<string, ExtraFieldSpec> = {
  headSha: { jsonKey: "headSha", def: field("headSha", "sha") },
  number: { jsonKey: "number", def: field("number") },
  url: { jsonKey: "url", def: field("url") },
  updatedAt: {
    jsonKey: "updatedAt",
    def: relativeTime("updatedAt", "updated_at"),
  },
};

const RUN_LIST_BASE_JSON =
  "databaseId,displayTitle,status,conclusion,workflowName,headBranch,event,createdAt";

const LOG_TRUNCATE_LIMIT = 20000;

interface LogIdentity {
  run: string;
  attempt: number;
  head_sha?: string;
  job?: string;
}

interface LineRange {
  start: number;
  end: number;
}

function takeViewFlagValue(args: string[], flag: string): string | undefined {
  const count = args.filter(
    (a) => a === flag || a.startsWith(`${flag}=`),
  ).length;
  if (count > 1) {
    throw new AxiError(`${flag} can be given only once`, "VALIDATION_ERROR");
  }
  const value = takeFlag(args, flag);
  if (count === 0) return undefined;
  if (!value || value.startsWith("--")) {
    throw new AxiError(`Missing value for ${flag}`, "VALIDATION_ERROR");
  }
  return value;
}

function logFileName(run: string, mode: string, job?: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "_");
  return `${safe(run)}${job ? `-job-${safe(job)}` : ""}-${safe(mode)}.log`;
}

async function saveFullLog(
  run: string,
  mode: string,
  output: string,
  job?: string,
): Promise<string | undefined> {
  try {
    const dir = await mkdtemp(join(tmpdir(), "gh-axi-logs-"));
    const file = join(dir, logFileName(run, mode, job));
    await writeFile(file, output, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o600,
    });
    return file;
  } catch {
    // Saving the full log is best-effort; the truncated tail is still returned.
    return undefined;
  }
}

async function wrapLogOutput(
  run: string,
  mode: string,
  output: string,
  job?: string,
  identity?: LogIdentity,
  lineRange?: LineRange,
): Promise<string> {
  if (lineRange) {
    return wrapBoundedLines(run, mode, output, lineRange, job, identity);
  }
  const truncated = output.length > LOG_TRUNCATE_LIMIT;
  const runLog: Record<string, unknown> = {
    run,
    ...identityFields(identity),
    mode,
    // CI logs put the failure at the end, so keep the tail when truncating.
    output: truncated ? output.slice(-LOG_TRUNCATE_LIMIT) : output,
    truncated,
  };
  if (!truncated) {
    return encode({ run_log: runLog });
  }
  runLog.original_length = output.length;
  const fullLogPath = await saveFullLog(run, mode, output, job);
  const hint = `Output shows the last ${LOG_TRUNCATE_LIMIT} of ${output.length} chars`;
  if (fullLogPath) {
    runLog.full_log = fullLogPath;
    return renderOutput([
      encode({ run_log: runLog }),
      renderHelp([
        `${hint}; full log saved to ${fullLogPath} - grep it for earlier context`,
      ]),
    ]);
  }
  return renderOutput([encode({ run_log: runLog }), renderHelp([hint])]);
}

function matchesConclusionFilter(
  item: Record<string, unknown>,
  conclusionFilter: string,
): boolean {
  return (
    (typeof item.conclusion === "string"
      ? item.conclusion
      : ""
    ).toLowerCase() === conclusionFilter.toLowerCase()
  );
}

function parseLineRange(value: string | undefined): LineRange | undefined {
  if (value === undefined) return undefined;
  const match = /^([1-9]\d*)-([1-9]\d*)$/.exec(value);
  if (!match) {
    throw new AxiError(
      `Invalid --lines ${value}: expected START-END, 1-indexed and inclusive`,
      "VALIDATION_ERROR",
    );
  }
  const start = Number(match[1]);
  const end = Number(match[2]);
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    end < start
  ) {
    throw new AxiError(
      `Invalid --lines ${value}: expected START-END with END >= START`,
      "VALIDATION_ERROR",
    );
  }
  return { start, end };
}

function logLines(output: string): string[] {
  if (output.length === 0) return [];
  const lines = output.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function lineSpan(start: number, end: number): string {
  return `${start}-${end}`;
}

function identityFields(identity?: LogIdentity): Record<string, unknown> {
  if (!identity) return {};
  return {
    attempt: identity.attempt,
    ...(identity.head_sha ? { head_sha: identity.head_sha } : {}),
    ...(identity.job ? { job: identity.job } : {}),
  };
}

/**
 * Opt-in bound for --log/--log-failed. The range is applied to the text gh
 * already returned. It does not change the gh invocation, and it does not
 * write the rest of the log to disk.
 */
function wrapBoundedLines(
  run: string,
  mode: string,
  output: string,
  lineRange: LineRange,
  job?: string,
  identity?: LogIdentity,
): string {
  const lines = logLines(output);
  const requested = lineSpan(lineRange.start, lineRange.end);
  if (lineRange.start > lines.length) {
    const noun = lines.length === 1 ? "line" : "lines";
    throw new AxiError(
      `Requested lines ${requested} but the log has ${lines.length} ${noun}`,
      "VALIDATION_ERROR",
    );
  }
  const availableEnd = Math.min(lineRange.end, lines.length);
  const selected = lines.slice(lineRange.start - 1, availableEnd);
  let returnedEnd = availableEnd;
  let text = selected.join("\n");
  if (selected.length > 0) text += "\n";
  const fullSliceLength = text.length;
  let truncated = false;
  if (text.length > LOG_TRUNCATE_LIMIT) {
    truncated = true;
    const kept: string[] = [];
    let size = 0;
    for (const line of selected) {
      const next = size + line.length + 1;
      if (kept.length > 0 && next > LOG_TRUNCATE_LIMIT) break;
      if (kept.length === 0 && next > LOG_TRUNCATE_LIMIT) {
        kept.push(line.slice(0, LOG_TRUNCATE_LIMIT));
        break;
      }
      kept.push(line);
      size = next;
    }
    returnedEnd = lineRange.start + kept.length - 1;
    text = kept.join("\n") + (kept.length > 0 ? "\n" : "");
  }
  const clipped = availableEnd < lineRange.end;
  const runLog: Record<string, unknown> = {
    run,
    ...identityFields(identity),
    ...(job && !identity?.job ? { job } : {}),
    mode,
    lines_requested: requested,
    lines_returned: lineSpan(lineRange.start, returnedEnd),
    line_count: lines.length,
    ...(clipped ? { range_clipped: true } : {}),
    output: text,
    truncated,
    ...(truncated ? { original_length: fullSliceLength } : {}),
  };
  if (!truncated && !clipped) {
    return encode({ run_log: runLog });
  }
  const hints: string[] = [];
  if (clipped) {
    hints.push(
      `Requested lines ${requested} but the log has ${lines.length} lines; returned ${lineSpan(lineRange.start, returnedEnd)}`,
    );
  }
  if (truncated) {
    hints.push(
      `Selected range exceeded ${LOG_TRUNCATE_LIMIT} chars; returned ${lineSpan(lineRange.start, returnedEnd)}. Narrow --lines. The rest of the log was not saved`,
    );
  }
  return renderOutput([encode({ run_log: runLog }), renderHelp(hints)]);
}

function parseAttempt(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new AxiError(
      `Invalid --attempt ${value}: expected a positive integer`,
      "VALIDATION_ERROR",
    );
  }
  return Number(value);
}

/**
 * Fetch the identity gh reports for the selected run attempt and refuse
 * anything that does not match the request, rather than showing a different
 * attempt's data.
 */
async function verifyAttemptIdentity(
  ghSelector: string[],
  id: string | undefined,
  jobFlag: string | undefined,
  attempt: number,
  ctx?: RepoContext,
): Promise<LogIdentity> {
  const run = await ghJson<Record<string, unknown>>(
    [
      ...ghSelector,
      "--attempt",
      String(attempt),
      ...(jobFlag ? ["--job", jobFlag] : []),
      "--json",
      "databaseId,attempt,headSha",
    ],
    ctx,
  );
  const runId = String(run.databaseId ?? id ?? "unknown");
  if (id && runId !== id) {
    throw new AxiError(
      `Requested run ${id} but gh returned run ${runId}`,
      "VALIDATION_ERROR",
    );
  }
  if (run.attempt !== attempt) {
    throw new AxiError(
      `Requested attempt ${attempt} of run ${runId} but gh returned attempt ${String(run.attempt ?? "unknown")}`,
      "VALIDATION_ERROR",
    );
  }
  return {
    run: runId,
    attempt,
    ...(typeof run.headSha === "string" ? { head_sha: run.headSha } : {}),
    ...(jobFlag ? { job: jobFlag } : {}),
  };
}

/**
 * gh selects a job by its id alone and ignores --attempt for it, so read the
 * job's own run and attempt and refuse a job from a different attempt.
 */
async function verifyJobAttempt(
  jobFlag: string,
  id: string | undefined,
  attempt: number,
  ctx?: RepoContext,
): Promise<void> {
  const job = await ghJson<Record<string, unknown>>(
    ["api", `repos/{owner}/{repo}/actions/jobs/${encodeURIComponent(jobFlag)}`],
    ctx,
  );
  const jobRun = String(job.run_id ?? "unknown");
  if ((id && jobRun !== id) || job.run_attempt !== attempt) {
    throw new AxiError(
      `Job ${jobFlag} belongs to attempt ${String(job.run_attempt ?? "unknown")} of run ${jobRun}, not attempt ${attempt} of run ${id ?? jobRun}`,
      "VALIDATION_ERROR",
    );
  }
}

async function resolveLogRunId(
  id: string | undefined,
  jobFlag: string | undefined,
  ctx?: RepoContext,
): Promise<string> {
  if (id) return id;

  const run = await ghJson<Record<string, unknown>>(
    ["run", "view", "--job", jobFlag!, "--json", "databaseId"],
    ctx,
  );
  const resolvedId = run.databaseId;
  if (resolvedId === undefined || resolvedId === null) {
    throw new AxiError(`Unable to resolve run for job ${jobFlag}`, "UNKNOWN");
  }
  return String(resolvedId);
}

async function resolveLogEnvelopeRunId(
  id: string | undefined,
  jobFlag: string | undefined,
  ctx?: RepoContext,
): Promise<string> {
  if (id) return id;
  try {
    return await resolveLogRunId(id, jobFlag, ctx);
  } catch {
    if (jobFlag) return jobFlag;
    throw new AxiError("Unable to resolve run id for logs", "UNKNOWN");
  }
}

async function listRuns(args: string[], ctx?: RepoContext): Promise<string> {
  const fieldsArg = takeFlag(args, "--fields");
  const { extraDefs, extraJsonKeys } = parseFields(
    fieldsArg,
    RUN_LIST_EXTRA_FIELDS,
  );
  const limit = getFlag(args, "--limit") ?? "10";
  const jsonFields =
    extraJsonKeys.length > 0
      ? RUN_LIST_BASE_JSON + "," + extraJsonKeys.join(",")
      : RUN_LIST_BASE_JSON;
  const ghArgs = ["run", "list", "--json", jsonFields, "--limit", limit];
  const workflow = getFlag(args, "--workflow");
  if (workflow) ghArgs.push("--workflow", workflow);
  const branch = getFlag(args, "--branch");
  if (branch) ghArgs.push("--branch", branch);
  const status = getFlag(args, "--status");
  if (status) ghArgs.push("--status", status);
  const event = getFlag(args, "--event");
  if (event) ghArgs.push("--event", event);
  const user = getFlag(args, "--user");
  if (user) ghArgs.push("--user", user);
  const commit = getFlag(args, "--commit");
  if (commit) ghArgs.push("--commit", commit);

  const runs = await ghJson<Record<string, unknown>[]>(ghArgs, ctx);
  const isEmpty = runs.length === 0;
  const limitNum = Number(limit);
  const countLine = formatCountLine({ count: runs.length, limit: limitNum });
  const extendedSchema =
    extraDefs.length > 0 ? [...listSchema, ...extraDefs] : listSchema;
  const suggestions = getSuggestions({
    domain: "run",
    action: "list",
    isEmpty,
    repo: ctx,
  });
  return renderOutput([
    countLine,
    renderList("runs", runs, extendedSchema),
    renderHelp(suggestions),
  ]);
}

async function viewRun(args: string[], ctx?: RepoContext): Promise<string> {
  const viewArgs = [...args];
  const jobFlag = takeViewFlagValue(viewArgs, "--job");
  const conclusionFilter = takeViewFlagValue(viewArgs, "--conclusion");
  const attempt = parseAttempt(takeViewFlagValue(viewArgs, "--attempt"));
  const lineRange = parseLineRange(takeViewFlagValue(viewArgs, "--lines"));
  const positionals = viewArgs.filter((a) => !a.startsWith("--"));
  const id = positionals[1]; // positionals[0] is "view"
  if (!id && !jobFlag)
    throw new AxiError(
      "Run ID is required: gh-axi run view <id>",
      "VALIDATION_ERROR",
    );

  const ghSelector = ["run", "view"];
  if (id) ghSelector.push(id);

  if (attempt !== undefined && jobFlag) {
    await verifyJobAttempt(jobFlag, id, attempt, ctx);
  }

  // Handle log modes
  const logMode =
    hasFlag(args, "--log") || hasFlag(args, "--verbose")
      ? "log"
      : hasFlag(args, "--log-failed")
        ? "log-failed"
        : undefined;
  if (lineRange && !logMode) {
    throw new AxiError(
      "--lines requires --log, --verbose, or --log-failed",
      "VALIDATION_ERROR",
    );
  }
  if (logMode) {
    const identity =
      attempt === undefined
        ? undefined
        : await verifyAttemptIdentity(ghSelector, id, jobFlag, attempt, ctx);
    const ghArgs = [...ghSelector, `--${logMode}`];
    if (attempt !== undefined) ghArgs.push("--attempt", String(attempt));
    if (jobFlag) ghArgs.push("--job", jobFlag);
    const output = await ghExec(ghArgs, ctx);
    return wrapLogOutput(
      identity?.run ?? (await resolveLogEnvelopeRunId(id, jobFlag, ctx)),
      logMode,
      output,
      jobFlag,
      identity,
      lineRange,
    );
  }

  const run = await ghJson<Record<string, unknown>>(
    [
      ...ghSelector,
      ...(attempt !== undefined ? ["--attempt", String(attempt)] : []),
      ...(jobFlag ? ["--job", jobFlag] : []),
      "--json",
      `databaseId,displayTitle,status,conclusion,workflowName,headBranch,createdAt,jobs${attempt !== undefined ? ",attempt,headSha" : ""}`,
    ],
    ctx,
  );

  if (attempt !== undefined && run.attempt !== attempt) {
    throw new AxiError(
      `Requested attempt ${attempt} of run ${id ?? String(run.databaseId ?? "unknown")} but gh returned attempt ${String(run.attempt ?? "unknown")}`,
      "VALIDATION_ERROR",
    );
  }

  const blocks: string[] = [
    renderDetail(
      "run",
      run,
      attempt !== undefined
        ? [...viewSchema, field("attempt"), field("headSha", "head_sha")]
        : viewSchema,
    ),
  ];

  const jobsArr = run.jobs;
  const typedJobs = Array.isArray(jobsArr)
    ? (jobsArr as Record<string, unknown>[])
    : [];

  if (jobFlag) {
    const job = typedJobs.find((j) => String(j.databaseId) === jobFlag);
    if (!job)
      throw new AxiError(
        `Job ${jobFlag} not found in run ${id ?? String(run.databaseId ?? "unknown")}`,
        "VALIDATION_ERROR",
      );
    if (conclusionFilter && !matchesConclusionFilter(job, conclusionFilter)) {
      throw new AxiError(
        `Job ${jobFlag} does not match conclusion=${conclusionFilter}`,
        "VALIDATION_ERROR",
      );
    }
    blocks.push(renderDetail("job", job, jobSchema));
    const stepsArr = job.steps;
    if (Array.isArray(stepsArr) && stepsArr.length > 0) {
      blocks.push(
        renderList("steps", stepsArr as Record<string, unknown>[], stepSchema),
      );
    }
  } else if (typedJobs.length > 0) {
    const jobs = conclusionFilter
      ? typedJobs.filter((j) => matchesConclusionFilter(j, conclusionFilter))
      : typedJobs;
    if (conclusionFilter) {
      blocks.push(
        `jobs: ${jobs.length} of ${typedJobs.length} with conclusion=${conclusionFilter}`,
      );
    }
    blocks.push(renderList("jobs", jobs, jobSchema));
  }

  return renderOutput(blocks);
}

async function watchRun(args: string[], ctx?: RepoContext): Promise<string> {
  const positionals = args.filter((a) => !a.startsWith("--"));
  const id = positionals[1];
  if (!id)
    throw new AxiError(
      "Run ID is required: gh-axi run watch <id>",
      "VALIDATION_ERROR",
    );

  const ghArgs = ["run", "watch", id, "--exit-status"];
  const output = await ghExec(ghArgs, ctx);
  return encode({ run_watch: { run: id, output: output.trim() } });
}

async function rerunRun(args: string[], ctx?: RepoContext): Promise<string> {
  const positionals = args.filter((a) => !a.startsWith("--"));
  const id = positionals[1];
  if (!id)
    throw new AxiError(
      "Run ID is required: gh-axi run rerun <id>",
      "VALIDATION_ERROR",
    );

  const ghArgs = ["run", "rerun", id];
  if (hasFlag(args, "--failed")) ghArgs.push("--failed");
  if (hasFlag(args, "--debug")) ghArgs.push("--debug");
  const job = getFlag(args, "--job");
  if (job) ghArgs.push("--job", job);

  await ghExec(ghArgs, ctx);
  const suggestions = getSuggestions({
    domain: "run",
    action: "rerun",
    id,
    repo: ctx,
  });
  return renderOutput([
    encode({ rerun: "ok", run: id }),
    renderHelp(suggestions),
  ]);
}

async function cancelRun(args: string[], ctx?: RepoContext): Promise<string> {
  const positionals = args.filter((a) => !a.startsWith("--"));
  const id = positionals[1];
  if (!id)
    throw new AxiError(
      "Run ID is required: gh-axi run cancel <id>",
      "VALIDATION_ERROR",
    );

  // Idempotent: check status first
  const run = await ghJson<Record<string, unknown>>(
    ["run", "view", id, "--json", "status,conclusion"],
    ctx,
  );

  if (run.status === "completed") {
    const suggestions = getSuggestions({
      domain: "run",
      action: "cancel",
      id,
      repo: ctx,
    });
    return renderOutput([
      encode({
        cancel: "already_completed",
        run: id,
        conclusion:
          typeof run.conclusion === "string"
            ? run.conclusion.toLowerCase()
            : "unknown",
      }),
      renderHelp(suggestions),
    ]);
  }

  await ghExec(["run", "cancel", id], ctx);
  const suggestions = getSuggestions({
    domain: "run",
    action: "cancel",
    id,
    repo: ctx,
  });
  return renderOutput([
    encode({ cancel: "ok", run: id }),
    renderHelp(suggestions),
  ]);
}

async function deleteRun(args: string[], ctx?: RepoContext): Promise<string> {
  const positionals = args.filter((a) => !a.startsWith("--"));
  const id = positionals[1];
  if (!id)
    throw new AxiError(
      "Run ID is required: gh-axi run delete <id>",
      "VALIDATION_ERROR",
    );

  await ghExec(["run", "delete", id], ctx);
  const suggestions = getSuggestions({
    domain: "run",
    action: "delete",
    id,
    repo: ctx,
  });
  return renderOutput([
    encode({ delete: "ok", run: id }),
    renderHelp(suggestions),
  ]);
}

async function downloadRun(args: string[], ctx?: RepoContext): Promise<string> {
  const positionals = args.filter((a) => !a.startsWith("--"));
  const id = positionals[1];
  if (!id)
    throw new AxiError(
      "Run ID is required: gh-axi run download <id>",
      "VALIDATION_ERROR",
    );

  const ghArgs = ["run", "download", id];
  const name = getFlag(args, "--name");
  if (name) ghArgs.push("--name", name);
  const dir = getFlag(args, "--dir");
  if (dir) ghArgs.push("--dir", dir);

  await ghExec(ghArgs, ctx);
  const suggestions = getSuggestions({
    domain: "run",
    action: "download",
    id,
    repo: ctx,
  });
  return renderOutput([
    encode({ download: "ok", run: id }),
    renderHelp(suggestions),
  ]);
}

export async function runCommand(
  args: string[],
  ctx?: RepoContext,
): Promise<string> {
  const sub = args[0];

  if (sub === "--help" || sub === undefined) return RUN_HELP;

  switch (sub) {
    case "list":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.list, "run", "list");
      return listRuns(args, ctx);
    case "view":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.view, "run", "view");
      return viewRun(args, ctx);
    case "watch":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.watch, "run", "watch");
      return watchRun(args, ctx);
    case "rerun":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.rerun, "run", "rerun");
      return rerunRun(args, ctx);
    case "cancel":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.cancel, "run", "cancel");
      return cancelRun(args, ctx);
    case "delete":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.delete, "run", "delete");
      return deleteRun(args, ctx);
    case "download":
      rejectUnknownFlags(args.slice(1), RUN_FLAGS.download, "run", "download");
      return downloadRun(args, ctx);
    default:
      return renderError(`Unknown subcommand: ${sub}`, "VALIDATION_ERROR", [
        "Available subcommands: list, view, watch, rerun, cancel, delete, download",
      ]);
  }
}
