import { encode } from "@toon-format/toon";
import type { RepoContext } from "../context.js";
import { resolveHost } from "../host.js";
import {
  ghJson,
  ghExec,
  ghExecWithAttachmentState,
  ensureAttachmentSupport,
  ghRaw,
} from "../gh.js";
import {
  AttachmentMutationError,
  AxiError,
  MutationFollowupError,
  OperationOutcomeError,
  mapGhError,
} from "../errors.js";
import { getSuggestions } from "../suggestions.js";
import {
  hasFlag,
  getFlag,
  getRequiredFlag,
  getAllFlags,
  pushRepeated,
  getPositional,
  requireNumber,
  takeFlag,
  takeBoolFlag,
  takeSingleRequiredFlag,
  rejectUnknownFlags,
  aliasJsonToFields,
} from "../args.js";
import {
  ATTACH_BODY_OPTIONS,
  attachBodyOptions,
  collectAttachments,
  hasAttachmentFlag,
  newAttachmentUrls,
  pushAttachments,
  renderAttachOutput,
} from "../attach.js";
import {
  takeBody,
  truncateBody,
  viewBody,
  wantsBodyOnly,
  withBodyArgs,
} from "../body.js";
import { fetchCreatedComment } from "../comment.js";
import { parseFields, type ExtraFieldSpec } from "../fields.js";
import { formatCountLine } from "../format.js";
import {
  fetchListTotal,
  isSearchableMilestone,
  type ListFilter,
} from "../totals.js";
import {
  field,
  pluck,
  joinArray,
  relativeTime,
  lower,
  custom,
  renderList,
  renderDetail,
  renderHelp,
  renderError,
  renderOutput,
  type FieldDef,
} from "../toon.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface IssueListItem {
  [key: string]: unknown;
  number: number;
  title: string;
  state: string;
  author: { login: string };
  createdAt: string;
  body?: string;
  comments?: IssueComment[];
}

interface IssueComment {
  [key: string]: unknown;
  author?: { login: string };
  body?: string;
  createdAt?: string;
}

// ---------------------------------------------------------------------------
// Help
// ---------------------------------------------------------------------------

// gh issue view --json fields. Kept apart from the default view schema so
// opt-in fields retain their original names and nested metadata.
const ISSUE_VIEW_FIELDS = new Set(
  (
    "assignees,author,blockedBy,blocking,body,closed,closedAt," +
    "closedByPullRequestsReferences,comments,createdAt,id,isPinned,issueType," +
    "labels,milestone,number,parent,projectCards,projectItems,reactionGroups," +
    "state,stateReason,subIssues,subIssuesSummary,title,updatedAt,url"
  ).split(","),
);

export const ISSUE_HELP = `usage: gh-axi issue <subcommand> [flags]
subcommands[14]:
  list, view <number>, create, edit <number>, close <number>, reopen <number>, comment <number>, delete <number>, lock <number>, unlock <number>, pin <number>, unpin <number>, transfer <number>, subissue <add|remove|list>
targets:
  Use a number or https://github.com/OWNER/REPO/issues/NUMBER (subissue takes numbers only). The URL must match the configured host and any explicit --repo.
flags{list}:
  --state <open|closed|all>, --label <name> (repeatable), --assignee <login>, --author <login>, --milestone <name>, --sort <created|updated|comments>, --limit <n> (default 30), --fields <a,b,c> or --json <a,b,c>
flags{view}:
  --body-only (verbatim Markdown for --body-file, no added newline; use alone), --comments, --full (show the complete issue body and comment bodies without truncation), --fields <a,b,c> or --json <a,b,c> (select gh JSON fields as TOON, with complete values; cannot combine with --comments or --full)
fields{view}:
  ${[...ISSUE_VIEW_FIELDS].join(", ")}
flags{create}:
  --title <text> (required), --body <text> or --body-file <path> (one required unless --attach is given), --attach <path[#alt]> (repeatable; image/video; requires gh >= 2.99.0), --assignee <login> (repeatable), --label <name> (repeatable), --milestone <name>, --project <name> (repeatable), --type <name>, --blocked-by <number|url> (repeatable), --blocking <number|url> (repeatable)
flags{edit}:
  --title, --body <text> or --body-file <path>, --attach <path[#alt]> (repeatable; image/video; requires gh >= 2.99.0), --add-label <name> (repeatable), --remove-label <name> (repeatable), --add-assignee <login> (repeatable), --remove-assignee <login> (repeatable), --milestone, --type <name>, --no-type, --add-blocked-by <number|url> (repeatable), --remove-blocked-by <number|url> (repeatable), --add-blocking <number|url> (repeatable), --remove-blocking <number|url> (repeatable)
flags{close}:
  --reason <completed|not_planned|duplicate>, --duplicate-of <number|url> (implies --reason duplicate; requires gh >= 2.88.0), --comment <text>
flags{reopen}:
  --comment <text>
flags{comment}:
  --body <text> or --body-file <path> (required unless --attach), --attach <path[#alt]> (repeatable; image/video; requires gh >= 2.99.0)
flags{transfer}:
  --to-repo <owner/name> (required)
subissue:
  add <parent> <child> [<child> ...], remove <parent> <child>, list <parent>
examples:
  gh-axi issue list --state closed --label bug
  gh-axi issue view 42 --comments
  gh-axi issue view 42 --body-only
  gh-axi issue view 42 --fields blockedBy,blocking
  gh-axi issue create --title "Fix login" --body "Steps to reproduce..."
  gh-axi issue create --title "UI bug" --attach './repro.png#Login error'
  gh-axi issue comment 42 --body-file comment.md
  gh-axi issue comment 42 --attach ./before.png --attach ./after.png
  gh-axi issue close 42 --reason completed
  gh-axi issue close 42 --duplicate-of 17
  gh-axi issue transfer 42 -R source/repo --to-repo dest/repo
  gh-axi issue subissue add 16 20 101 125
  gh-axi issue subissue list 16`;

export const SUBISSUE_HELP = `usage: gh-axi issue subissue <add|remove|list> <parent> [child...]
subcommands[3]:
  add <parent> <child> [<child> ...], remove <parent> <child>, list <parent>
examples:
  gh-axi issue subissue add 16 20 101 125
  gh-axi issue subissue remove 16 101
  gh-axi issue subissue list 16`;

// ---------------------------------------------------------------------------
// Per-subcommand known flags (for rejectUnknownFlags)
// ---------------------------------------------------------------------------

// --search is intentionally listed: listIssues/prList reject it with a
// dedicated hint pointing at `gh-axi search`, so rejectUnknownFlags lets it
// through to that handler instead of shadowing the targeted error.
export const ISSUE_FLAGS: Record<string, readonly string[]> = {
  list: [
    "--fields",
    "--state",
    "--label",
    "--assignee",
    "--author",
    "--milestone",
    "--sort",
    "--limit",
    "--search",
  ],
  view: ["--body-only", "--comments", "--full", "--fields"],
  create: [
    "--title",
    "--body",
    "--body-file",
    "--attach",
    "--assignee",
    "--label",
    "--milestone",
    "--project",
    "--type",
    "--blocked-by",
    "--blocking",
  ],
  edit: [
    "--title",
    "--body",
    "--body-file",
    "--attach",
    "--add-label",
    "--remove-label",
    "--add-assignee",
    "--remove-assignee",
    "--milestone",
    "--no-type",
    "--type",
    "--add-blocked-by",
    "--remove-blocked-by",
    "--add-blocking",
    "--remove-blocking",
  ],
  close: ["--reason", "--duplicate-of", "--comment"],
  reopen: ["--comment"],
  comment: ["--body", "--body-file", "--attach"],
  delete: [],
  lock: [],
  unlock: [],
  pin: [],
  unpin: [],
  transfer: ["--to-repo"],
  subissue: [],
};

// ---------------------------------------------------------------------------
// Field schemas
// ---------------------------------------------------------------------------

const listSchema: FieldDef[] = [
  field("number"),
  field("title"),
  lower("state"),
  pluck("author", "login", "author"),
  relativeTime("createdAt", "created"),
];

const issueTypeField = custom("type", (item: Record<string, unknown>) => {
  const it = item.issueType;
  if (it && typeof it === "object") {
    const name = (it as Record<string, unknown>).name;
    if (typeof name === "string" && name.length > 0) return name;
  }
  return "none";
});

const viewSchema: FieldDef[] = [
  field("number"),
  field("title"),
  lower("state"),
  pluck("author", "login", "author"),
  relativeTime("createdAt", "created"),
  issueTypeField,
  custom("body", (item: Record<string, unknown>) =>
    truncateBody(item.body, 500),
  ),
];

const viewSchemaWithoutType: FieldDef[] = viewSchema.filter(
  (f) => f !== issueTypeField,
);

const withFullBody = (schema: FieldDef[]): FieldDef[] =>
  schema.map((f) =>
    "as" in f && f.as === "body"
      ? custom("body", (item: Record<string, unknown>) =>
          typeof item.body === "string" ? item.body : "",
        )
      : f,
  );

const viewSchemaFull: FieldDef[] = withFullBody(viewSchema);

const viewSchemaFullWithoutType: FieldDef[] = withFullBody(
  viewSchemaWithoutType,
);

const createResultSchema: FieldDef[] = [
  field("number"),
  field("title"),
  lower("state"),
  field("url"),
];

const editResultSchema: FieldDef[] = [
  field("number"),
  field("title"),
  lower("state"),
  joinArray("labels", "name", "labels"),
  joinArray("assignees", "login", "assignees"),
];

const stateResultSchema: FieldDef[] = [field("number"), lower("state")];

const closeReasonResultSchema: FieldDef[] = [
  ...stateResultSchema,
  lower("stateReason", "state_reason"),
];

const duplicateCloseResultSchema: FieldDef[] = [
  ...closeReasonResultSchema,
  field("_duplicateOf", "duplicate_of"),
];

const commentResultSchema: FieldDef[] = [
  field("number", "issue"),
  pluck("author", "login", "author"),
  relativeTime("createdAt", "created"),
  custom("body", (item: Record<string, unknown>) =>
    truncateBody(item.body, 800),
  ),
];

const commentResultSchemaFull: FieldDef[] = withFullBody(commentResultSchema);

const lockResultSchema: FieldDef[] = [
  field("number"),
  lower("state"),
  field("locked"),
];

const pinResultSchema: FieldDef[] = [
  field("number"),
  lower("state"),
  field("isPinned", "pinned"),
];

const transferResultSchema: FieldDef[] = [field("number"), field("url")];

// ---------------------------------------------------------------------------
// Extra fields for --fields support
// ---------------------------------------------------------------------------

const ISSUE_LIST_EXTRA_FIELDS: Record<string, ExtraFieldSpec> = {
  body: { jsonKey: "body", def: field("body") },
  closedAt: { jsonKey: "closedAt", def: relativeTime("closedAt", "closed_at") },
  labels: { jsonKey: "labels", def: joinArray("labels", "name", "labels") },
  milestone: {
    jsonKey: "milestone",
    def: pluck("milestone", "title", "milestone"),
  },
  updatedAt: {
    jsonKey: "updatedAt",
    def: relativeTime("updatedAt", "updated_at"),
  },
  url: { jsonKey: "url", def: field("url") },
};

// ---------------------------------------------------------------------------
// Subcommand handlers
// ---------------------------------------------------------------------------

async function listIssues(args: string[], ctx?: RepoContext): Promise<string> {
  if (hasFlag(args, "--search")) {
    throw new AxiError(
      'issue list does not support --search. Use `gh-axi search issues "<query>"` instead for full-text search with total counts.',
      "VALIDATION_ERROR",
    );
  }
  const fieldsArg = takeFlag(args, "--fields");
  const baseJsonFields = "number,title,state,author,createdAt";
  const { extraDefs, extraJsonKeys } = parseFields(
    fieldsArg,
    ISSUE_LIST_EXTRA_FIELDS,
    baseJsonFields.split(","),
  );
  const state = getFlag(args, "--state");
  const labels = getAllFlags(args, "--label");
  const assignee = getRequiredFlag(args, "--assignee");
  const author = getRequiredFlag(args, "--author");
  const milestone = getRequiredFlag(args, "--milestone");
  const sort = getFlag(args, "--sort");
  const limitRaw = getFlag(args, "--limit");
  const limit = limitRaw ? parseInt(limitRaw, 10) : 30;

  const jsonFields =
    extraJsonKeys.length > 0
      ? baseJsonFields + "," + extraJsonKeys.join(",")
      : baseJsonFields;
  const ghArgs = [
    "issue",
    "list",
    "--json",
    jsonFields,
    "--limit",
    String(limit),
  ];
  if (state) ghArgs.push("--state", state);
  pushRepeated(ghArgs, "--label", labels);
  if (assignee) ghArgs.push("--assignee", assignee);
  if (author) ghArgs.push("--author", author);
  if (milestone) ghArgs.push("--milestone", milestone);
  if (sort) ghArgs.push("--search", `sort:${sort}-desc`);

  const items = await ghJson<IssueListItem[]>(ghArgs, ctx);
  const isEmpty = items.length === 0;

  // Only a page truncated by the limit needs a total; a short page already
  // shows every match.
  let totalCount: number | undefined;
  // A milestone number cannot be expressed as a search qualifier, so no total
  // can be counted for it — no total beats a wrong one.
  const countable = !milestone || isSearchableMilestone(milestone);
  if (items.length === limit && ctx && countable) {
    const filters: ListFilter[] = [];
    for (const label of labels)
      filters.push({ key: "label", value: label, list: true });
    if (assignee) filters.push({ key: "assignee", value: assignee });
    if (author) filters.push({ key: "author", value: author });
    if (milestone) filters.push({ key: "milestone", value: milestone });

    totalCount = await fetchListTotal(ctx, "issues", state, filters);
  }
  const countLine = formatCountLine({ count: items.length, limit, totalCount });

  const extendedSchema =
    extraDefs.length > 0 ? [...listSchema, ...extraDefs] : listSchema;
  const blocks: string[] = [
    countLine,
    renderList("issues", items, extendedSchema),
  ];
  const help = getSuggestions({
    domain: "issue",
    action: "list",
    isEmpty,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function viewIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const bodyOnly = wantsBodyOnly(args);
  const fieldsArg = takeSingleRequiredFlag(args, "--fields");
  const num = requireNumber(getPositional(args, 1), "issue");
  const withComments = hasFlag(args, "--comments");
  const full = hasFlag(args, "--full");

  if (bodyOnly) return viewBody("issue", num, ctx);

  if (fieldsArg !== undefined) {
    if (withComments || full) {
      throw new AxiError(
        "--fields cannot combine with --comments or --full",
        "VALIDATION_ERROR",
      );
    }
    return viewIssueFields(num, fieldsArg, ctx);
  }

  const baseFields =
    "number,title,state,author,createdAt,body" +
    (withComments ? ",comments" : "");
  const fields = baseFields + ",issueType";
  const ghArgs = ["issue", "view", String(num), "--json", fields];

  let item: Record<string, unknown>;
  let supportsIssueType = true;
  try {
    item = await ghJson<Record<string, unknown>>(ghArgs, ctx);
  } catch (e) {
    if (e instanceof AxiError && /issueType/i.test(e.message)) {
      supportsIssueType = false;
      item = await ghJson<Record<string, unknown>>(
        ["issue", "view", String(num), "--json", baseFields],
        ctx,
      );
    } else {
      throw e;
    }
  }

  const baseSchema = supportsIssueType
    ? full
      ? viewSchemaFull
      : viewSchema
    : full
      ? viewSchemaFullWithoutType
      : viewSchemaWithoutType;

  // Best-effort augmentation with sub-issue relationships. The sub-issues API
  // is only available via GraphQL and requires repo context; failures here
  // should not block the primary view output.
  let parentNum: number | null = null;
  let childNums: number[] = [];
  if (ctx) {
    try {
      const rel = await fetchSubIssueRelationships(num, ctx);
      parentNum = rel.parent;
      childNums = rel.subIssues;
    } catch {
      // Sub-issues are a preview feature on some repos; ignore failures.
    }
  }

  const schema: FieldDef[] = [...baseSchema];
  const augmented: Record<string, unknown> = { ...item };
  if (ctx) {
    augmented._repo = ctx.nwo;
    schema.splice(1, 0, field("_repo", "repo"));
  }
  if (childNums.length > 0) {
    augmented._subissues = childNums.map((n) => `#${n}`);
    schema.push(custom("subissues", (it) => it._subissues));
  }
  if (parentNum != null) {
    augmented._parent = `#${parentNum}`;
    schema.push(custom("parent", (it) => it._parent));
  }

  const blocks: string[] = [renderDetail("issue", augmented, schema)];

  if (withComments && Array.isArray(item.comments)) {
    const commentSchema = full ? commentResultSchemaFull : commentResultSchema;
    blocks.push(
      renderList(
        "comments",
        item.comments as Record<string, unknown>[],
        commentSchema.filter((d) => ("key" in d ? d.key !== "number" : true)),
      ),
    );
  }

  return renderOutput(blocks);
}

async function viewIssueFields(
  num: number,
  fieldsArg: string,
  ctx?: RepoContext,
): Promise<string> {
  const fields = [...new Set(fieldsArg.split(",").map((name) => name.trim()))];
  if (fields.some((name) => name === "")) {
    throw new AxiError(
      "--fields requires nonblank comma-separated field names",
      "VALIDATION_ERROR",
    );
  }
  const unknown = fields.filter((name) => !ISSUE_VIEW_FIELDS.has(name));
  if (unknown.length > 0) {
    throw new AxiError(
      `Unknown field(s): ${unknown.join(", ")}. Available: ${[...ISSUE_VIEW_FIELDS].join(", ")}`,
      "VALIDATION_ERROR",
    );
  }
  const issue = await ghJson<Record<string, unknown>>(
    ["issue", "view", String(num), "--json", fields.join(",")],
    ctx,
  );
  return encode({ issue });
}

interface ResolvedIssueType {
  id: string;
  name: string;
}

function getOptionalRequiredFlag(
  args: string[],
  name: string,
): string | undefined {
  if (!hasFlag(args, name)) return undefined;
  const value = getFlag(args, name);
  if (value === undefined || value.trim() === "" || value.startsWith("--")) {
    throw new AxiError(`${name} requires a value`, "VALIDATION_ERROR");
  }
  return value;
}

async function getOwnerName(
  ctx?: RepoContext,
): Promise<{ owner: string; name: string }> {
  if (ctx) return { owner: ctx.owner, name: ctx.name };
  const repo = await ghJson<{ owner: { login: string }; name: string }>([
    "repo",
    "view",
    "--json",
    "owner,name",
  ]);
  return { owner: repo.owner.login, name: repo.name };
}

async function resolveIssueType(
  typeName: string,
  ctx?: RepoContext,
): Promise<ResolvedIssueType> {
  const { owner, name } = await getOwnerName(ctx);
  const query =
    "query($owner:String!,$name:String!){repository(owner:$owner,name:$name){issueTypes(first:25){nodes{id name}}}}";
  const result = await ghRaw([
    "api",
    "graphql",
    "-f",
    `owner=${owner}`,
    "-f",
    `name=${name}`,
    "-f",
    `query=${query}`,
  ]);
  if (result.exitCode !== 0) {
    throw mapGhError(result.stderr, result.exitCode);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(result.stdout);
  } catch {
    throw new AxiError("Unable to resolve issue types from GitHub", "UNKNOWN");
  }
  const nodes = (
    parsed as {
      data?: {
        repository?: {
          issueTypes?: { nodes?: Array<{ id: string; name: string }> };
        };
      };
    }
  )?.data?.repository?.issueTypes?.nodes;
  if (!Array.isArray(nodes) || nodes.length === 0) {
    throw new AxiError(
      `Issue types are not configured for this repository. Enable them in repo settings before using --type.`,
      "VALIDATION_ERROR",
    );
  }
  const wanted = typeName.toLowerCase();
  const match = nodes.find(
    (n) => typeof n?.name === "string" && n.name.toLowerCase() === wanted,
  );
  if (!match) {
    const available = nodes
      .map((n) => n?.name)
      .filter((s): s is string => typeof s === "string");
    throw new AxiError(
      `Unknown issue type "${typeName}". Available types: ${available.join(", ")}`,
      "VALIDATION_ERROR",
    );
  }
  return { id: match.id, name: match.name };
}

async function applyIssueType(
  issueNodeId: string,
  typeId: string | null,
): Promise<void> {
  const mutation =
    typeId === null
      ? `mutation($id:ID!){updateIssue(input:{id:$id,issueTypeId:null}){issue{id}}}`
      : `mutation($id:ID!,$typeId:ID!){updateIssue(input:{id:$id,issueTypeId:$typeId}){issue{id}}}`;
  const args = ["api", "graphql", "-f", `id=${issueNodeId}`];
  if (typeId !== null) args.push("-f", `typeId=${typeId}`);
  args.push("-f", `query=${mutation}`);
  const result = await ghRaw(args);
  if (result.exitCode !== 0) {
    throw mapGhError(result.stderr, result.exitCode);
  }
}

function issueEditOperationsError(
  attachFailure: unknown,
  typeFailure: unknown,
  typeResult: string,
  assetUrls: string[] = [],
  readbackFailure?: unknown,
): OperationOutcomeError {
  const attachError =
    attachFailure instanceof AxiError ? attachFailure : undefined;
  const typeError = typeFailure instanceof AxiError ? typeFailure : undefined;
  const primary = attachError ?? typeError;
  const attachOutcome = attachFailure
    ? `failed (${attachError?.message ?? String(attachFailure)})`
    : "succeeded";
  const typeOutcome = typeFailure
    ? `failed (${typeError?.message ?? String(typeFailure)})`
    : `succeeded (${typeResult})`;
  const readbackError =
    readbackFailure instanceof AxiError ? readbackFailure : undefined;
  const readbackOutcome = readbackFailure
    ? `failed (${readbackError?.message ?? String(readbackFailure)})`
    : undefined;
  return new OperationOutcomeError(
    new AxiError(
      `attachment_operation: ${attachOutcome}; issue_type_edit: ${typeOutcome}${readbackOutcome ? `; attachment_readback: ${readbackOutcome}` : ""}`,
      primary?.code ?? readbackError?.code ?? "UNKNOWN",
      [
        ...(attachError?.suggestions ?? []),
        ...(typeError?.suggestions ?? []),
        ...(readbackError?.suggestions ?? []),
      ],
    ),
    {
      attachment_operation: attachOutcome,
      issue_type_edit: typeOutcome,
      ...(readbackOutcome ? { attachment_readback: readbackOutcome } : {}),
    },
    assetUrls,
  );
}

async function createIssue(
  args: string[],
  ctx: RepoContext | undefined,
  attachments: string[],
): Promise<string> {
  const title = getFlag(args, "--title");
  if (!title) throw new AxiError("--title is required", "VALIDATION_ERROR");

  const body = takeBody(args, ATTACH_BODY_OPTIONS);
  // gh cannot prompt for a body without a terminal, so it rejects a bare
  // --title with a generic error. Fail here with a structured one instead.
  if (body === undefined && attachments.length === 0) {
    throw new AxiError("--body or --body-file is required", "VALIDATION_ERROR");
  }
  const assignees = getAllFlags(args, "--assignee");
  const labels = getAllFlags(args, "--label");
  const milestone = getFlag(args, "--milestone");
  const projects = getAllFlags(args, "--project");
  const blockedBy = getAllFlags(args, "--blocked-by");
  const blocking = getAllFlags(args, "--blocking");
  const typeName = getOptionalRequiredFlag(args, "--type");

  // Resolve type up front so an invalid value fails before creating the issue.
  let resolvedType: ResolvedIssueType | undefined;
  if (typeName) {
    resolvedType = await resolveIssueType(typeName, ctx);
  }

  const bodyToForward =
    body !== undefined || attachments.length > 0 ? (body ?? "") : undefined;

  return withBodyArgs(bodyToForward, async (bodyArgs) => {
    const ghArgs = ["issue", "create", "--title", title, ...bodyArgs];
    pushAttachments(ghArgs, attachments);
    pushRepeated(ghArgs, "--assignee", assignees);
    pushRepeated(ghArgs, "--label", labels);
    if (milestone) ghArgs.push("--milestone", milestone);
    pushRepeated(ghArgs, "--project", projects);
    pushRepeated(ghArgs, "--blocked-by", blockedBy);
    pushRepeated(ghArgs, "--blocking", blocking);

    // gh issue create outputs the URL; use --json to get structured data
    // Unfortunately gh issue create doesn't support --json, so we parse the URL
    let output: string;
    let attachmentError: AttachmentMutationError | undefined;
    try {
      output =
        attachments.length > 0
          ? await ghExecWithAttachmentState(ghArgs, ctx)
          : await ghExec(ghArgs, ctx);
    } catch (error) {
      if (!(error instanceof AttachmentMutationError)) throw error;
      output = error.stdout;
      attachmentError = error;
    }
    const urlMatch = output.match(/https:\/\/github\.com\/[^\s]+/);
    const url = urlMatch ? urlMatch[0] : output.trim();
    const numMatch = url.match(/\/issues\/(\d+)/);
    const num = numMatch ? parseInt(numMatch[1], 10) : 0;

    // Fetch the created issue for structured output; include id for type mutation
    const createJsonFields =
      attachments.length > 0
        ? "number,title,state,url,id,body"
        : "number,title,state,url,id";
    let item: Record<string, unknown>;
    try {
      item = await ghJson<Record<string, unknown>>(
        ["issue", "view", String(num), "--json", createJsonFields],
        ctx,
      );
    } catch (error) {
      if (attachmentError && resolvedType) {
        throw issueEditOperationsError(
          attachmentError,
          error,
          `set to ${resolvedType.name}`,
        );
      }
      if (attachmentError) throw attachmentError.withFollowupError(error);
      if (attachments.length > 0) {
        throw MutationFollowupError.from(url, error);
      }
      throw error;
    }

    let typeFailure: unknown;
    if (resolvedType) {
      const issueNodeId = item.id;
      if (typeof issueNodeId === "string" && issueNodeId.length > 0) {
        if (attachments.length > 0) {
          try {
            await applyIssueType(issueNodeId, resolvedType.id);
          } catch (error) {
            typeFailure = error;
          }
        } else {
          await applyIssueType(issueNodeId, resolvedType.id);
        }
      }
      item.issueType = { name: resolvedType.name };
    }

    if (attachmentError || typeFailure) {
      const assetUrls = newAttachmentUrls(
        typeof item.body === "string" ? item.body : undefined,
        body,
      );
      if (resolvedType) {
        throw issueEditOperationsError(
          attachmentError,
          typeFailure,
          `set to ${resolvedType.name}`,
          assetUrls,
        );
      }
      throw attachmentError!.withResults(assetUrls);
    }

    const schema = resolvedType
      ? [...createResultSchema, issueTypeField]
      : createResultSchema;
    const blocks: string[] = [renderDetail("issue", item, schema)];
    const attachOut = renderAttachOutput(
      attachments,
      typeof item.body === "string" ? item.body : undefined,
      body,
    );
    if (attachOut) blocks.push(attachOut);
    const help = getSuggestions({
      domain: "issue",
      action: "create",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));

    return renderOutput(blocks);
  });
}

async function editIssue(
  args: string[],
  ctx: RepoContext | undefined,
  attachments: string[],
): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");

  const title = getFlag(args, "--title");
  const body = takeBody(args, ATTACH_BODY_OPTIONS);
  const addLabels = getAllFlags(args, "--add-label");
  const removeLabels = getAllFlags(args, "--remove-label");
  const addAssignees = getAllFlags(args, "--add-assignee");
  const removeAssignees = getAllFlags(args, "--remove-assignee");
  const addBlockedBy = getAllFlags(args, "--add-blocked-by");
  const removeBlockedBy = getAllFlags(args, "--remove-blocked-by");
  const addBlocking = getAllFlags(args, "--add-blocking");
  const removeBlocking = getAllFlags(args, "--remove-blocking");
  const milestone = getFlag(args, "--milestone");
  const clearType = takeBoolFlag(args, "--no-type");
  const typeName = getOptionalRequiredFlag(args, "--type");
  const clearTypeFlag = clearType;

  // Resolve type up front so an invalid value fails before mutating the issue.
  let resolvedType: ResolvedIssueType | undefined;
  if (typeName) {
    resolvedType = await resolveIssueType(typeName, ctx);
  }

  let attachmentBaseline = body;
  let issueNodeId: string | undefined;
  if (
    attachments.length > 0 &&
    (attachmentBaseline === undefined || resolvedType || clearTypeFlag)
  ) {
    const fields = [
      ...(attachmentBaseline === undefined ? ["body"] : []),
      ...(resolvedType || clearTypeFlag ? ["id"] : []),
    ];
    const current = await ghJson<{ body?: string; id?: string }>(
      ["issue", "view", String(num), "--json", fields.join(",")],
      ctx,
    );
    if (attachmentBaseline === undefined) attachmentBaseline = current.body;
    issueNodeId = current.id;
  }

  return withBodyArgs(body, async (bodyArgs) => {
    const ghArgs = ["issue", "edit", String(num)];
    if (title) ghArgs.push("--title", title);
    ghArgs.push(...bodyArgs);
    pushAttachments(ghArgs, attachments);
    pushRepeated(ghArgs, "--add-label", addLabels);
    pushRepeated(ghArgs, "--remove-label", removeLabels);
    pushRepeated(ghArgs, "--add-assignee", addAssignees);
    pushRepeated(ghArgs, "--remove-assignee", removeAssignees);
    pushRepeated(ghArgs, "--add-blocked-by", addBlockedBy);
    pushRepeated(ghArgs, "--remove-blocked-by", removeBlockedBy);
    pushRepeated(ghArgs, "--add-blocking", addBlocking);
    pushRepeated(ghArgs, "--remove-blocking", removeBlocking);
    if (milestone) ghArgs.push("--milestone", milestone);

    // Only call `gh issue edit` if there is a non-type field to update; otherwise
    // calling with just the issue number errors out.
    let attachmentError: AttachmentMutationError | undefined;
    let attachFailure: unknown;
    if (ghArgs.length > 3) {
      try {
        if (attachments.length > 0) {
          await ghExecWithAttachmentState(ghArgs, ctx);
        } else {
          await ghExec(ghArgs, ctx);
        }
      } catch (error) {
        if (error instanceof AttachmentMutationError) {
          attachFailure = error;
          attachmentError = error;
        } else if (attachments.length > 0 && (resolvedType || clearTypeFlag)) {
          attachFailure = error;
        } else {
          throw error;
        }
      }
    }

    let typeFailure: unknown;
    if (
      attachments.length > 0 &&
      (resolvedType || clearTypeFlag) &&
      issueNodeId
    ) {
      try {
        await applyIssueType(
          issueNodeId,
          resolvedType ? resolvedType.id : null,
        );
      } catch (error) {
        typeFailure = error;
      }
    }

    if (attachmentError && (resolvedType || clearTypeFlag)) {
      const typeResult = typeFailure
        ? `failed (${typeFailure instanceof Error ? typeFailure.message : String(typeFailure)})`
        : `succeeded (${resolvedType ? `set to ${resolvedType.name}` : "cleared"})`;
      attachmentError = attachmentError.withResults([], {
        attachment_operation: "failed",
        issue_type_edit: typeResult,
      });
    }

    // Fetch updated issue (include id for type mutation)
    const editJsonFields =
      attachments.length > 0
        ? "number,title,state,labels,assignees,id,body"
        : "number,title,state,labels,assignees,id";
    let item: Record<string, unknown>;
    try {
      item = await ghJson<Record<string, unknown>>(
        ["issue", "view", String(num), "--json", editJsonFields],
        ctx,
      );
    } catch (error) {
      if (resolvedType || clearTypeFlag) {
        throw issueEditOperationsError(
          attachFailure,
          typeFailure,
          resolvedType ? `set to ${resolvedType.name}` : "cleared",
          [],
          error,
        );
      }
      if (attachmentError) throw attachmentError.withFollowupError(error);
      if (attachments.length > 0) {
        throw MutationFollowupError.from(`issue #${num}`, error);
      }
      throw error;
    }

    if (resolvedType || clearTypeFlag) {
      if (attachments.length === 0) {
        const postEditNodeId = item.id;
        if (typeof postEditNodeId === "string" && postEditNodeId.length > 0) {
          await applyIssueType(
            postEditNodeId,
            resolvedType ? resolvedType.id : null,
          );
        }
      }
      item.issueType = resolvedType ? { name: resolvedType.name } : null;
    }

    if (attachFailure || typeFailure) {
      const assetUrls = newAttachmentUrls(
        typeof item.body === "string" ? item.body : undefined,
        attachmentBaseline,
      );
      if (!resolvedType && !clearTypeFlag && attachmentError) {
        throw attachmentError.withResults(assetUrls);
      }
      throw issueEditOperationsError(
        attachFailure,
        typeFailure,
        resolvedType ? `set to ${resolvedType.name}` : "cleared",
        assetUrls,
      );
    }

    const schema =
      resolvedType || clearTypeFlag
        ? [...editResultSchema, issueTypeField]
        : editResultSchema;
    const blocks: string[] = [renderDetail("issue", item, schema)];
    if (attachments.length > 0 && (resolvedType || clearTypeFlag)) {
      blocks.push(
        renderDetail(
          "operations",
          {
            attachment_operation: "succeeded",
            issue_type_edit: `succeeded (${resolvedType ? `set to ${resolvedType.name}` : "cleared"})`,
          },
          [field("attachment_operation"), field("issue_type_edit")],
        ),
      );
    }
    const attachOut = renderAttachOutput(
      attachments,
      typeof item.body === "string" ? item.body : undefined,
      attachmentBaseline,
    );
    if (attachOut) blocks.push(attachOut);
    const help = getSuggestions({
      domain: "issue",
      action: "edit",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));

    return renderOutput(blocks);
  });
}

const CLOSE_VALUE_FLAGS = ["--reason", "--comment", "--duplicate-of"] as const;
type CloseValueFlag = (typeof CLOSE_VALUE_FLAGS)[number];

/**
 * Read issue close's valued flags in one left-to-right pass, taking each
 * option together with its value. A flag's value is never re-read as an
 * option (`--comment "--duplicate-of=1"` is comment text) and is never read
 * as the issue number (`--duplicate-of 17 42` closes 42). A missing value is
 * recorded as "" so the caller can reject it; a declared close flag in a
 * value position is a missing value, never a value, and is rejected here for
 * --reason and --comment.
 */
function scanCloseFlags(args: string[]): {
  values: Record<CloseValueFlag, string[]>;
  rest: string[];
} {
  const values: Record<CloseValueFlag, string[]> = {
    "--reason": [],
    "--comment": [],
    "--duplicate-of": [],
  };
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const exact = CLOSE_VALUE_FLAGS.find((flag) => flag === arg);
    if (exact) {
      const next = args[i + 1];
      const nextIsFlag = CLOSE_VALUE_FLAGS.some((flag) => next === flag);
      if (nextIsFlag && exact !== "--duplicate-of") {
        throw new AxiError(
          `${exact} requires a value; got ${next}, which is a flag. Use ${exact}=<value> for a dash-leading value.`,
          "VALIDATION_ERROR",
        );
      }
      if (next === undefined || nextIsFlag) {
        values[exact].push("");
      } else {
        values[exact].push(next);
        i++;
      }
      continue;
    }
    const withValue = CLOSE_VALUE_FLAGS.find((flag) =>
      arg.startsWith(`${flag}=`),
    );
    if (withValue) {
      values[withValue].push(arg.slice(withValue.length + 1));
      continue;
    }
    rest.push(arg);
  }
  return { values, rest };
}

async function closeIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const { values, rest } = scanCloseFlags(args);
  const duplicateValues = values["--duplicate-of"];
  if (
    duplicateValues.some(
      (value) => value.trim() === "" || value.startsWith("-"),
    )
  ) {
    throw new AxiError(
      "--duplicate-of requires an issue number or URL",
      "VALIDATION_ERROR",
    );
  }
  if (duplicateValues.length > 1) {
    throw new AxiError(
      "--duplicate-of may only be given once",
      "VALIDATION_ERROR",
    );
  }
  const duplicateOf = duplicateValues[0];
  const reason = values["--reason"][0];
  const comment = values["--comment"][0];
  const num = requireNumber(getPositional(rest, 1), "issue");
  // Mirror gh: --duplicate-of implies --reason duplicate and conflicts with any
  // other reason. Reject locally, before any gh call.
  if (duplicateOf && reason && reason !== "duplicate") {
    throw new AxiError(
      "--duplicate-of can only be used with --reason duplicate",
      "VALIDATION_ERROR",
    );
  }

  // Idempotent: check current state
  const current = await ghJson<{ state: string }>(
    ["issue", "view", String(num), "--json", "state"],
    ctx,
  );
  if (current.state.toLowerCase() === "closed") {
    const item = await ghJson<Record<string, unknown>>(
      ["issue", "view", String(num), "--json", "number,state"],
      ctx,
    );
    // The issue is already closed, so none of the close options are sent to gh.
    // Say so, instead of letting the caller assume a comment was recorded.
    const notApplied = [
      comment ? "--comment" : "",
      reason ? "--reason" : "",
      duplicateOf ? "--duplicate-of" : "",
    ].filter(Boolean);
    let message = "Already closed";
    if (notApplied.length > 0) {
      message += `; ${notApplied.join(", ")} not applied`;
      if (comment) message += " (use `issue comment` to post the comment)";
    }
    const blocks: string[] = [
      renderDetail("issue", { ...item, _message: message }, [
        ...stateResultSchema,
        field("_message", "message"),
      ]),
    ];
    const help = getSuggestions({
      domain: "issue",
      action: "close",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  const ghArgs = ["issue", "close", String(num)];
  if (reason) {
    // gh accepts "completed", "not planned" or "duplicate"; normalize the
    // documented not_planned form.
    const nativeReason = reason === "not_planned" ? "not planned" : reason;
    ghArgs.push("--reason", nativeReason);
  }
  if (duplicateOf) ghArgs.push("--duplicate-of", duplicateOf);
  if (comment) ghArgs.push("--comment", comment);

  await ghExec(ghArgs, ctx);

  const closedAsDuplicate = Boolean(duplicateOf) || reason === "duplicate";
  const item = await ghJson<Record<string, unknown>>(
    [
      "issue",
      "view",
      String(num),
      "--json",
      closedAsDuplicate ? "number,state,stateReason" : "number,state",
    ],
    ctx,
  );

  const blocks: string[] = [
    closedAsDuplicate
      ? renderDetail(
          "issue",
          {
            ...item,
            // A bare issue number renders as a number; a URL stays as given.
            _duplicateOf:
              duplicateOf && /^\d+$/.test(duplicateOf)
                ? Number(duplicateOf)
                : duplicateOf,
          },
          duplicateOf ? duplicateCloseResultSchema : closeReasonResultSchema,
        )
      : renderDetail("issue", item, stateResultSchema),
  ];
  const help = getSuggestions({
    domain: "issue",
    action: "close",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function reopenIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const comment = takeSingleRequiredFlag(args, "--comment");
  const num = requireNumber(getPositional(args, 1), "issue");

  // Idempotent: check current state
  const current = await ghJson<{ state: string }>(
    ["issue", "view", String(num), "--json", "state"],
    ctx,
  );
  if (current.state.toLowerCase() === "open") {
    const item = await ghJson<Record<string, unknown>>(
      ["issue", "view", String(num), "--json", "number,state"],
      ctx,
    );
    const blocks: string[] = [
      renderDetail(
        "issue",
        {
          ...item,
          // Nothing is sent to gh for an open issue, so say a comment was dropped.
          _message: comment
            ? "Already open; --comment not applied (use `issue comment` to post the comment)"
            : "Already open",
        },
        [...stateResultSchema, field("_message", "message")],
      ),
    ];
    const help = getSuggestions({
      domain: "issue",
      action: "reopen",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  const ghArgs = ["issue", "reopen", String(num)];
  if (comment) ghArgs.push("--comment", comment);
  await ghExec(ghArgs, ctx);

  const item = await ghJson<Record<string, unknown>>(
    ["issue", "view", String(num), "--json", "number,state"],
    ctx,
  );

  const blocks: string[] = [renderDetail("issue", item, stateResultSchema)];
  const help = getSuggestions({
    domain: "issue",
    action: "reopen",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function commentOnIssue(
  args: string[],
  ctx: RepoContext | undefined,
  attachments: string[],
): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");
  const body = takeBody(args, attachBodyOptions(attachments.length === 0));

  return withBodyArgs(body, async (bodyArgs) => {
    const ghArgs = ["issue", "comment", String(num), ...bodyArgs];
    pushAttachments(ghArgs, attachments);
    let commentOutput: string;
    let attachmentError: AttachmentMutationError | undefined;
    try {
      commentOutput =
        attachments.length > 0
          ? await ghExecWithAttachmentState(ghArgs, ctx)
          : await ghExec(ghArgs, ctx);
    } catch (error) {
      if (!(error instanceof AttachmentMutationError)) throw error;
      commentOutput = error.stdout;
      attachmentError = error;
    }

    let createdComment: IssueComment | undefined;
    if (attachments.length > 0) {
      try {
        createdComment = await fetchCreatedComment(commentOutput, ctx);
      } catch (error) {
        if (attachmentError) throw attachmentError.withFollowupError(error);
        throw error;
      }
    } else {
      const issue = await ghJson<{ comments: IssueComment[] }>(
        ["issue", "view", String(num), "--json", "comments"],
        ctx,
      );
      createdComment = issue.comments[issue.comments.length - 1];
    }
    if (attachmentError) {
      throw attachmentError.withResults(
        newAttachmentUrls(createdComment?.body, body),
      );
    }

    const commentItem = { ...createdComment, number: num };

    const blocks: string[] = [
      renderDetail("comment", commentItem, commentResultSchema),
    ];
    const attachOut = renderAttachOutput(
      attachments,
      typeof createdComment?.body === "string"
        ? createdComment.body
        : undefined,
      body,
    );
    if (attachOut) blocks.push(attachOut);
    const help = getSuggestions({
      domain: "issue",
      action: "comment",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));

    return renderOutput(blocks);
  });
}

async function deleteIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");

  await ghExec(["issue", "delete", String(num), "--yes"], ctx);

  const blocks: string[] = [
    renderDetail("issue", { number: num, status: "deleted" }, [
      field("number"),
      field("status"),
    ]),
  ];
  const help = getSuggestions({
    domain: "issue",
    action: "delete",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function lockIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");

  // Idempotent: check current locked state
  const current = await ghJson<{ locked: boolean; state: string }>(
    ["issue", "view", String(num), "--json", "state,locked"],
    ctx,
  );
  if (current.locked) {
    const item = {
      number: num,
      state: current.state,
      locked: true,
      _message: "Already locked",
    };
    const blocks: string[] = [
      renderDetail("issue", item, [
        ...lockResultSchema,
        field("_message", "message"),
      ]),
    ];
    const help = getSuggestions({
      domain: "issue",
      action: "lock",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  await ghExec(["issue", "lock", String(num)], ctx);

  const item = await ghJson<Record<string, unknown>>(
    ["issue", "view", String(num), "--json", "number,state,locked"],
    ctx,
  );

  const blocks: string[] = [renderDetail("issue", item, lockResultSchema)];
  const help = getSuggestions({
    domain: "issue",
    action: "lock",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function unlockIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");

  // Idempotent: check current locked state
  const current = await ghJson<{ locked: boolean; state: string }>(
    ["issue", "view", String(num), "--json", "state,locked"],
    ctx,
  );
  if (!current.locked) {
    const item = {
      number: num,
      state: current.state,
      locked: false,
      _message: "Already unlocked",
    };
    const blocks: string[] = [
      renderDetail("issue", { ...item }, [
        ...lockResultSchema,
        field("_message", "message"),
      ]),
    ];
    const help = getSuggestions({
      domain: "issue",
      action: "unlock",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  await ghExec(["issue", "unlock", String(num)], ctx);

  const item = await ghJson<Record<string, unknown>>(
    ["issue", "view", String(num), "--json", "number,state,locked"],
    ctx,
  );

  const blocks: string[] = [renderDetail("issue", item, lockResultSchema)];
  const help = getSuggestions({
    domain: "issue",
    action: "unlock",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function pinIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");

  // Idempotent: check current pinned state
  const current = await ghJson<{ isPinned: boolean; state: string }>(
    ["issue", "view", String(num), "--json", "state,isPinned"],
    ctx,
  );
  if (current.isPinned) {
    const item = {
      number: num,
      state: current.state,
      isPinned: true,
      _message: "Already pinned",
    };
    const blocks: string[] = [
      renderDetail("issue", item, [
        ...pinResultSchema,
        field("_message", "message"),
      ]),
    ];
    const help = getSuggestions({
      domain: "issue",
      action: "pin",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  await ghExec(["issue", "pin", String(num)], ctx);

  const item = await ghJson<Record<string, unknown>>(
    ["issue", "view", String(num), "--json", "number,state,isPinned"],
    ctx,
  );

  const blocks: string[] = [renderDetail("issue", item, pinResultSchema)];
  const help = getSuggestions({
    domain: "issue",
    action: "pin",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function unpinIssue(args: string[], ctx?: RepoContext): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");

  // Idempotent: check current pinned state
  const current = await ghJson<{ isPinned: boolean; state: string }>(
    ["issue", "view", String(num), "--json", "state,isPinned"],
    ctx,
  );
  if (!current.isPinned) {
    const item = {
      number: num,
      state: current.state,
      isPinned: false,
      _message: "Already unpinned",
    };
    const blocks: string[] = [
      renderDetail("issue", item, [
        ...pinResultSchema,
        field("_message", "message"),
      ]),
    ];
    const help = getSuggestions({
      domain: "issue",
      action: "unpin",
      id: num,
      repo: ctx,
    });
    blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  await ghExec(["issue", "unpin", String(num)], ctx);

  const item = await ghJson<Record<string, unknown>>(
    ["issue", "view", String(num), "--json", "number,state,isPinned"],
    ctx,
  );

  const blocks: string[] = [renderDetail("issue", item, pinResultSchema)];
  const help = getSuggestions({
    domain: "issue",
    action: "unpin",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

async function transferIssue(
  args: string[],
  ctx?: RepoContext,
): Promise<string> {
  const num = requireNumber(getPositional(args, 1), "issue");
  const destRepo = getFlag(args, "--to-repo");
  if (!destRepo)
    throw new AxiError(
      "--to-repo is required for transfer",
      "VALIDATION_ERROR",
    );

  await ghExec(["issue", "transfer", String(num), destRepo], ctx);

  // After transfer the issue gets a new URL; try to get it from the output
  // The transferred issue may have a new number in the target repo.
  // We can fetch by the original number since gh resolves it via redirect.
  let item: { number: number; url: string };
  try {
    item = await ghJson<{ number: number; url: string }>([
      "issue",
      "view",
      String(num),
      "--json",
      "number,url",
      "--repo",
      destRepo,
    ]);
  } catch {
    // Fallback: return what we know
    item = {
      number: num,
      url: `https://${resolveHost()}/${destRepo}/issues/${num}`,
    };
  }

  const blocks: string[] = [renderDetail("issue", item, transferResultSchema)];
  const help = getSuggestions({
    domain: "issue",
    action: "transfer",
    id: num,
    repo: ctx,
  });
  blocks.push(renderHelp(help));

  return renderOutput(blocks);
}

// ---------------------------------------------------------------------------
// Sub-issue helpers
// ---------------------------------------------------------------------------

interface ResolvedIssue {
  id: string;
  number: number;
}

interface SubIssueNode {
  [key: string]: unknown;
  number: number;
  title?: string;
  state?: string;
}

function requireRepo(ctx?: RepoContext): RepoContext {
  if (!ctx) {
    throw new AxiError(
      "Could not determine repository — pass --repo <owner/name> or run inside a git checkout",
      "VALIDATION_ERROR",
    );
  }
  return ctx;
}

async function gqlRequest<T>(query: string, ctx?: RepoContext): Promise<T> {
  // Don't pass ctx through to ghJson — `gh api graphql` ignores --repo, and
  // passing it produces a deprecation warning. The owner/name are baked into
  // the query string instead.
  void ctx;
  const data = await ghJson<{ data: T }>([
    "api",
    "graphql",
    "-f",
    `query=${query}`,
  ]);
  return data.data;
}

async function resolveIssueIds(
  parent: number,
  children: number[],
  ctx: RepoContext,
): Promise<{ parent: ResolvedIssue; children: ResolvedIssue[] }> {
  const childFields = children
    .map((n, i) => `c${i}: issue(number: ${n}) { id number }`)
    .join(" ");
  const query = `query { repository(owner: "${ctx.owner}", name: "${ctx.name}") { parent: issue(number: ${parent}) { id number } ${childFields} } }`;
  const result = await gqlRequest<{
    repository: Record<string, ResolvedIssue | null>;
  }>(query, ctx);

  const repo = result.repository ?? {};
  const parentNode = repo.parent;
  if (!parentNode) {
    throw new AxiError(`Issue #${parent} not found in ${ctx.nwo}`, "NOT_FOUND");
  }
  const childNodes: ResolvedIssue[] = [];
  for (let i = 0; i < children.length; i++) {
    const node = repo[`c${i}`];
    if (!node) {
      throw new AxiError(
        `Issue #${children[i]} not found in ${ctx.nwo}`,
        "NOT_FOUND",
      );
    }
    childNodes.push(node);
  }
  return { parent: parentNode, children: childNodes };
}

async function subissueAdd(args: string[], ctx?: RepoContext): Promise<string> {
  const repo = requireRepo(ctx);
  const parentRaw = args[2];
  const childRaw = args.slice(3).filter((a) => !a.startsWith("--"));
  const parentNum = requireNumber(parentRaw, "parent");
  if (childRaw.length === 0) {
    throw new AxiError(
      "subissue add requires at least one child issue number",
      "VALIDATION_ERROR",
    );
  }
  const childNums = childRaw.map((r) => requireNumber(r, "child"));

  const { parent, children } = await resolveIssueIds(
    parentNum,
    childNums,
    repo,
  );

  const addedNumbers: number[] = [];
  for (const child of children) {
    const mutation = `mutation { addSubIssue(input: { issueId: "${parent.id}", subIssueId: "${child.id}" }) { subIssue { number } } }`;
    let result: { addSubIssue?: { subIssue?: { number?: number } } };
    try {
      result = await gqlRequest<{
        addSubIssue?: { subIssue?: { number?: number } };
      }>(mutation, repo);
    } catch (error) {
      if (addedNumbers.length === 0) throw error;
      const added = addedNumbers.map((n) => `#${n}`).join(", ");
      if (error instanceof AxiError) {
        throw new AxiError(
          `${error.message}\nAdded before failure: ${added}`,
          error.code,
        );
      }
      throw new AxiError(
        `Failed to add sub-issue #${child.number}\nAdded before failure: ${added}`,
        "UNKNOWN",
      );
    }
    const r = result.addSubIssue;
    if (r?.subIssue?.number != null) addedNumbers.push(r.subIssue.number);
    else addedNumbers.push(child.number);
  }

  const item = {
    parent: `#${parent.number}`,
    added: addedNumbers.map((n) => `#${n}`),
  };
  const blocks: string[] = [
    renderDetail("subissue_add", item, [
      field("parent"),
      custom("added", (it: Record<string, unknown>) => it.added),
    ]),
  ];
  blocks.push(
    renderHelp([
      `Run \`gh-axi issue view ${parent.number}\` to see the parent with its sub-issues`,
    ]),
  );
  return renderOutput(blocks);
}

async function subissueRemove(
  args: string[],
  ctx?: RepoContext,
): Promise<string> {
  const repo = requireRepo(ctx);
  const parentRaw = args[2];
  const childRaw = args[3];
  const parentNum = requireNumber(parentRaw, "parent");
  if (!childRaw) {
    throw new AxiError(
      "subissue remove requires a child issue number",
      "VALIDATION_ERROR",
    );
  }
  const childNum = requireNumber(childRaw, "child");

  const { parent, children } = await resolveIssueIds(
    parentNum,
    [childNum],
    repo,
  );
  const child = children[0];

  const mutation = `mutation { removeSubIssue(input: { issueId: "${parent.id}", subIssueId: "${child.id}" }) { issue { number } } }`;
  await gqlRequest<unknown>(mutation, repo);

  const item = {
    parent: `#${parent.number}`,
    removed: `#${child.number}`,
  };
  const blocks: string[] = [
    renderDetail("subissue_remove", item, [field("parent"), field("removed")]),
  ];
  blocks.push(
    renderHelp([
      `Run \`gh-axi issue subissue list ${parent.number}\` to see remaining sub-issues`,
    ]),
  );
  return renderOutput(blocks);
}

async function subissueList(
  args: string[],
  ctx?: RepoContext,
): Promise<string> {
  const repo = requireRepo(ctx);
  const parentRaw = args[2];
  const parentNum = requireNumber(parentRaw, "parent");

  const query = `query { repository(owner: "${repo.owner}", name: "${repo.name}") { issue(number: ${parentNum}) { subIssues(first: 100) { totalCount nodes { number title state } } } } }`;
  const data = await gqlRequest<{
    repository: {
      issue: {
        subIssues: { totalCount: number; nodes: SubIssueNode[] };
      } | null;
    };
  }>(query, repo);

  const issue = data.repository?.issue;
  if (!issue) {
    throw new AxiError(
      `Issue #${parentNum} not found in ${repo.nwo}`,
      "NOT_FOUND",
    );
  }

  const nodes = issue.subIssues.nodes ?? [];
  const totalCount = issue.subIssues.totalCount ?? nodes.length;
  const countLine = formatCountLine({
    count: nodes.length,
    limit: 100,
    totalCount,
  });

  const schema: FieldDef[] = [field("number"), field("title"), lower("state")];

  const blocks: string[] = [
    `parent: #${parentNum}`,
    countLine,
    renderList("subissues", nodes as Record<string, unknown>[], schema),
  ];
  return renderOutput(blocks);
}

async function fetchSubIssueRelationships(
  num: number,
  ctx: RepoContext,
): Promise<{ parent: number | null; subIssues: number[] }> {
  const query = `query { repository(owner: "${ctx.owner}", name: "${ctx.name}") { issue(number: ${num}) { parent { number } subIssues(first: 100) { totalCount nodes { number } } } } }`;
  const data = await gqlRequest<{
    repository: {
      issue: {
        parent: { number: number } | null;
        subIssues: { totalCount: number; nodes: { number: number }[] };
      } | null;
    };
  }>(query, ctx);
  const issue = data.repository?.issue;
  if (!issue) return { parent: null, subIssues: [] };
  return {
    parent: issue.parent?.number ?? null,
    subIssues: (issue.subIssues?.nodes ?? []).map((n) => n.number),
  };
}

async function subissueCommand(
  args: string[],
  ctx?: RepoContext,
): Promise<string> {
  const sub = args[1];
  if (!sub || hasFlag(args, "--help")) {
    return renderOutput([SUBISSUE_HELP]);
  }
  switch (sub) {
    case "add":
      return subissueAdd(args, ctx);
    case "remove":
      return subissueRemove(args, ctx);
    case "list":
      return subissueList(args, ctx);
    default:
      return renderError(
        `Unknown subissue subcommand: ${sub}`,
        "VALIDATION_ERROR",
        ["Run `gh-axi issue subissue --help` for usage"],
      );
  }
}

// ---------------------------------------------------------------------------
// Main dispatcher
// ---------------------------------------------------------------------------

export async function issueCommand(
  args: string[],
  ctx?: RepoContext,
): Promise<string> {
  const sub = args[0];

  if (sub === "subissue") {
    rejectUnknownFlags(
      args.slice(1),
      ISSUE_FLAGS.subissue,
      "issue",
      "subissue",
    );
    return subissueCommand(args, ctx);
  }

  if (!sub || hasFlag(args, "--help")) {
    const blocks: string[] = [ISSUE_HELP];
    const help = getSuggestions({ domain: "issue", action: "help", repo: ctx });
    if (help.length > 0) blocks.push(renderHelp(help));
    return renderOutput(blocks);
  }

  aliasJsonToFields(args, ISSUE_FLAGS[sub]);

  let attachments: string[] = [];
  if (
    (sub === "create" || sub === "edit" || sub === "comment") &&
    hasAttachmentFlag(args)
  ) {
    await ensureAttachmentSupport();
    attachments = collectAttachments(args, "take");
  }

  switch (sub) {
    case "list":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.list, "issue", "list");
      return listIssues(args, ctx);
    case "view":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.view, "issue", "view");
      return viewIssue(args, ctx);
    case "create":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.create, "issue", "create");
      return createIssue(args, ctx, attachments);
    case "edit":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.edit, "issue", "edit");
      return editIssue(args, ctx, attachments);
    case "close":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.close, "issue", "close");
      return closeIssue(args, ctx);
    case "reopen":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.reopen, "issue", "reopen");
      return reopenIssue(args, ctx);
    case "comment":
      rejectUnknownFlags(
        args.slice(1),
        ISSUE_FLAGS.comment,
        "issue",
        "comment",
      );
      return commentOnIssue(args, ctx, attachments);
    case "delete":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.delete, "issue", "delete");
      return deleteIssue(args, ctx);
    case "lock":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.lock, "issue", "lock");
      return lockIssue(args, ctx);
    case "unlock":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.unlock, "issue", "unlock");
      return unlockIssue(args, ctx);
    case "pin":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.pin, "issue", "pin");
      return pinIssue(args, ctx);
    case "unpin":
      rejectUnknownFlags(args.slice(1), ISSUE_FLAGS.unpin, "issue", "unpin");
      return unpinIssue(args, ctx);
    case "transfer":
      rejectUnknownFlags(
        args.slice(1),
        ISSUE_FLAGS.transfer,
        "issue",
        "transfer",
      );
      return transferIssue(args, ctx);
    default:
      return renderError(
        `Unknown issue subcommand: ${sub}`,
        "VALIDATION_ERROR",
        ["Run `gh-axi issue --help` for usage"],
      );
  }
}
