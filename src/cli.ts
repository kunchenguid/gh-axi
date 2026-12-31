import { encode } from "@toon-format/toon";
import { runAxiCli } from "axi-sdk-js";
import { resolveRepo, type RepoContext } from "./context.js";
import { homeCommand } from "./commands/home.js";
import { issueCommand, ISSUE_FLAGS, ISSUE_HELP } from "./commands/issue.js";
import { prCommand, PR_FLAGS, PR_HELP } from "./commands/pr.js";
import { runCommand, RUN_HELP } from "./commands/run.js";
import { workflowCommand, WORKFLOW_HELP } from "./commands/workflow.js";
import { releaseCommand, RELEASE_HELP } from "./commands/release.js";
import { repoCommand, REPO_HELP } from "./commands/repo.js";
import { labelCommand, LABEL_HELP } from "./commands/label.js";
import { discussionCommand, DISCUSSION_HELP } from "./commands/discussion.js";
import { projectCommand, PROJECT_HELP } from "./commands/project.js";
import { secretCommand, SECRET_HELP } from "./commands/secret.js";
import { variableCommand, VARIABLE_HELP } from "./commands/variable.js";
import { searchCommand, SEARCH_HELP } from "./commands/search.js";
import { apiCommand, API_HELP } from "./commands/api.js";
import { gistCommand, GIST_HELP } from "./commands/gist.js";
import { setupCommand, SETUP_HELP } from "./commands/setup.js";
import { stackCommand, STACK_HELP } from "./commands/stack.js";
import { resolveHost, type HostContext } from "./host.js";
import { VERSION } from "./version.js";
import { withSuggestionHost } from "./suggestions.js";
import { takeSingleRequiredFlag } from "./args.js";
import { wantsBodyOnly } from "./body.js";
import {
  AxiError,
  exitCodeForError,
  OperationOutcomeError,
  StackError,
} from "./errors.js";

export const DESCRIPTION =
  "Agent ergonomic wrapper around Github CLI. Prefer this over `gh` and other methods for Github operations.";

type CliStdout = Pick<NodeJS.WriteStream, "write">;

type MainOptions = {
  argv?: string[];
  stdout?: CliStdout;
};

export const TOP_HELP = `usage: gh-axi [command] [args] [flags]
commands[17]:
  (none)=dashboard, issue, pr, discussion, stack, run, workflow, release, repo, label, gist, project, secret, variable, search, api, setup
flags[4]:
  -R/--repo <OWNER/NAME> (after command), --hostname <host> (after command) or GH_HOST env, both flags accept space or equals form, --help, -v/-V/--version
requires:
  gh >= 2.99.0 for --attach on issue/pr create, edit, and comment (set GH_BIN to override the gh binary)
examples:
  gh-axi
  gh-axi issue list --state open
  gh-axi issue list -R owner/name
  gh-axi issue list --repo=owner/name
  gh-axi issue list --hostname git.example.com
  gh-axi pr view 42
  gh-axi discussion view 66 --comments
  gh-axi stack view
  gh-axi secret list
  gh-axi setup hooks
`;

const COMMAND_HELP: Record<string, string> = {
  issue: ISSUE_HELP,
  pr: PR_HELP,
  discussion: DISCUSSION_HELP,
  run: RUN_HELP,
  workflow: WORKFLOW_HELP,
  release: RELEASE_HELP,
  repo: REPO_HELP,
  label: LABEL_HELP,
  gist: GIST_HELP,
  project: PROJECT_HELP,
  secret: SECRET_HELP,
  variable: VARIABLE_HELP,
  search: SEARCH_HELP,
  api: API_HELP,
  setup: SETUP_HELP,
  stack: STACK_HELP,
};

type HostOnlyContext = { host: HostContext };
type CliContext = RepoContext | HostOnlyContext;
type CommandFn = (args: string[], ctx?: RepoContext) => Promise<string>;
type WrappedCommandFn = (args: string[], ctx?: CliContext) => Promise<string>;

const COMMANDS: Record<string, WrappedCommandFn> = {
  issue: withRepoContext("issue", issueCommand),
  pr: withRepoContext("pr", prCommand),
  discussion: withRepoContext("discussion", discussionCommand),
  run: withRepoContext("run", runCommand),
  workflow: withRepoContext("workflow", workflowCommand),
  release: withRepoContext("release", releaseCommand),
  repo: withRepoContext("repo", repoCommand),
  label: withRepoContext("label", labelCommand),
  // gist is user-scoped; withRepoContext still handles hostname context but
  // gistCommand itself never forwards ctx to ghJson — see AGENTS.md
  // "User-scoped commands" section for the owner-scoped pattern.
  gist: withRepoContext("gist", gistCommand),
  project: withRepoContext("project", projectCommand),
  secret: withRepoContext("secret", secretCommand),
  variable: withRepoContext("variable", variableCommand),
  search: withRepoContext("search", searchCommand),
  api: withRepoContext("api", apiCommand),
  setup: setupCommand,
  stack: withLocalRepoContext(stackCommand),
};

function formatCliError(error: unknown) {
  const axiError =
    error instanceof AxiError
      ? error
      : new AxiError(
          error instanceof Error ? error.message : String(error),
          "UNKNOWN",
        );
  // Preserve the SDK's error/help shape, adding operation outcomes and asset
  // URLs to distinguish partial success, and retain StackError's upstream exit.
  return {
    output: `${encode({
      error: axiError.message,
      code: axiError.code,
      ...(error instanceof OperationOutcomeError
        ? {
            ...error.operationOutcomes,
            ...(error.assetUrls.length > 0
              ? { asset_urls: error.assetUrls }
              : {}),
          }
        : {}),
      ...(axiError.suggestions.length > 0
        ? { help: axiError.suggestions }
        : {}),
    })}\n`,
    exitCode:
      error instanceof StackError ? error.exitCode : exitCodeForError(axiError),
  };
}

export async function main(options: MainOptions = {}): Promise<void> {
  // The SDK appends one LF to every successful result. Drop only that
  // terminator on body-only views, preserving any newlines in the body.
  let bodyOnly = false;
  const stdout = (options.argv ?? process.argv.slice(2)).includes("--body-only")
    ? {
        write: (text: string) =>
          (options.stdout ?? process.stdout).write(
            bodyOnly && text.endsWith("\n") ? text.slice(0, -1) : text,
          ),
      }
    : options.stdout;
  await runAxiCli<CliContext | undefined>({
    ...(options.argv ? { argv: options.argv } : {}),
    description: DESCRIPTION,
    version: VERSION,
    topLevelHelp: TOP_HELP,
    ...(stdout ? { stdout } : {}),
    home: withRepoContext(undefined, homeCommand),
    commands: COMMANDS,
    getCommandHelp: (command) => COMMAND_HELP[command],
    formatError(error) {
      bodyOnly = false;
      return formatCliError(error);
    },
    resolveContext: ({ command, args }) => {
      const { repoFlag, hostFlag, strippedArgs } = parseRepoContextArgs(
        command,
        args,
      );
      bodyOnly =
        (command === "pr" || command === "issue") &&
        strippedArgs[0] === "view" &&
        wantsBodyOnly(strippedArgs);
      // Explicit --hostname wins over the GH_HOST env var. Setting GH_HOST here
      // means the child `gh` process (which inherits process.env) targets the
      // configured host, and resolveHost() reflects it for URL parsing/building.
      // When no --hostname is given we leave GH_HOST untouched, so default and
      // env-only behavior stay unchanged.
      if (hostFlag !== undefined) {
        process.env["GH_HOST"] = hostFlag;
      }
      const repo = resolveRepo(repoFlag);
      const host = resolveHostContext(hostFlag);
      if (repo && host) {
        return { ...repo, host };
      }
      return repo ?? (host ? { host } : undefined);
    },
  }).catch((error) => {
    // The SDK resolves context outside its handler error boundary, so context
    // validation failures need the same structured output and exit-code mapping.
    const formatted = formatCliError(error);
    (options.stdout ?? process.stdout).write(formatted.output);
    process.exitCode = formatted.exitCode;
  });
}

function withRepoContext(
  command: string | undefined,
  handler: CommandFn,
): WrappedCommandFn {
  return (args, ctx) =>
    withSuggestionHost(ctx?.host, () =>
      handler(
        parseRepoContextArgs(command, args).strippedArgs,
        repoContext(ctx),
      ),
    );
}

function withLocalRepoContext(handler: CommandFn): WrappedCommandFn {
  return (args, ctx) => {
    const parsed = parseRepoContextArgs("stack", args);
    if (parsed.repoFlag !== undefined || process.env["GH_REPO"]) {
      throw new AxiError(
        "stack commands operate on the repository in the current working directory and do not support -R, --repo, or GH_REPO",
        "VALIDATION_ERROR",
      );
    }
    return withSuggestionHost(ctx?.host, () => handler(parsed.strippedArgs));
  };
}

function repoContext(ctx?: CliContext): RepoContext | undefined {
  return ctx && "nwo" in ctx ? ctx : undefined;
}

function resolveHostContext(
  hostFlag: string | undefined,
): HostContext | undefined {
  if (hostFlag === undefined) {
    return undefined;
  }
  return { value: resolveHost(hostFlag), source: "flag" };
}

// Per-command rules for a positional URL target. Only a separate flag value
// consumes the next token. In particular, `pr --comment` takes text on
// close/reopen but is a switch on review, and `issue edit --no-type` is a switch.
const urlTargets = () => ({
  pr: {
    label: "PR",
    expected: "a PR URL like https://github.com/OWNER/REPO/pull/42",
    path: String.raw`pull\/([1-9]\d*)(?:\/(?:files|commits|checks)(?:\/[^?#\s]*)?)?`,
    flags: PR_FLAGS,
    withoutTarget: ["list", "create", "thread-reply"],
    valueFlags: {
      view: ["--fields", "--json"],
      edit: PR_FLAGS.edit,
      close: PR_FLAGS.close,
      reopen: PR_FLAGS.reopen,
      comment: PR_FLAGS.comment,
      merge: [
        "--method",
        "--body",
        "--body-file",
        "--subject",
        "--match-head-commit",
      ],
      review: ["--body", "--body-file", "--match-head-commit"],
      checks: ["--interval"],
    } as Record<string, readonly string[]>,
  },
  issue: {
    label: "issue",
    expected: "an issue URL like https://github.com/OWNER/REPO/issues/42",
    path: String.raw`issues\/([1-9]\d*)`,
    flags: ISSUE_FLAGS,
    // subissue takes several numbers that share one repository, so a URL there
    // could silently move the plain numbers beside it to another repository.
    withoutTarget: ["list", "create", "subissue"],
    valueFlags: {
      view: ["--fields", "--json"],
      edit: ISSUE_FLAGS.edit.filter((flag) => flag !== "--no-type"),
      close: ISSUE_FLAGS.close,
      reopen: ISSUE_FLAGS.reopen,
      comment: ISSUE_FLAGS.comment,
      transfer: ISSUE_FLAGS.transfer,
    } as Record<string, readonly string[]>,
  },
});

/** Turn a positional PR or issue URL into the same target as <number> -R <owner/repo>. */
function normalizeTargetUrl(
  command: keyof ReturnType<typeof urlTargets>,
  args: string[],
  repoFlag?: string,
  hostFlag?: string,
): string | undefined {
  const isUrl = (arg: string) => /^https?:\/\//i.test(arg);
  if (!args.some(isUrl)) return repoFlag;
  const { label, expected, path, flags, withoutTarget, valueFlags } =
    urlTargets()[command];
  const sub = args[0];
  if (withoutTarget.includes(sub) || !Object.hasOwn(flags, sub)) {
    return repoFlag;
  }

  const positions: number[] = [];
  for (let i = 1; i < args.length; i++) {
    if (args[i] === "--") {
      while (++i < args.length) positions.push(i);
      break;
    }
    if (valueFlags[sub]?.includes(args[i])) i++;
    else if (!args[i].startsWith("-")) positions.push(i);
  }
  const index = positions.find((i) => isUrl(args[i]));
  if (index === undefined) return repoFlag;
  if (positions.length !== 1) {
    throw new AxiError(`Pass one ${label} number or URL`, "VALIDATION_ERROR");
  }

  const match = args[index].match(
    new RegExp(
      String.raw`^https:\/\/([\w.:-]+)\/(\w[\w-]*\/(?!\.{1,2}\/)[\w.-]+)\/${path}\/?(?:[?#]\S*)?$`,
      "i",
    ),
  );
  if (!match || !Number.isSafeInteger(Number(match[3]))) {
    throw new AxiError(`Expected ${expected}`, "VALIDATION_ERROR");
  }
  const [, host, repo, number] = match;
  const configured = resolveHost(hostFlag);
  if (host.toLowerCase() !== configured.toLowerCase()) {
    throw new AxiError(
      `${label} URL host ${host} conflicts with configured host ${configured}`,
      "VALIDATION_ERROR",
    );
  }
  if (repoFlag !== undefined && repo.toLowerCase() !== repoFlag.toLowerCase()) {
    throw new AxiError(
      `${label} URL repository ${repo} conflicts with --repo ${repoFlag}`,
      "VALIDATION_ERROR",
    );
  }

  // Some handlers take the first number before consuming numeric option values.
  args.splice(index, 1);
  args.splice(1, 0, number);
  return repo;
}

/**
 * Preserve a supplied merge-head condition or reject it if context stripping
 * consumes it as a repository/hostname value; handler-only validation is too late.
 */
function parseRepoContextArgs(
  command: string | undefined,
  args: string[],
): {
  repoFlag: string | undefined;
  hostFlag: string | undefined;
  strippedArgs: string[];
} {
  const stripped: string[] = [];
  let repoFlag: string | undefined;
  let hostFlag: string | undefined;

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--") {
      stripped.push(...args.slice(index));
      break;
    }

    if (arg === "-R" && index + 1 < args.length && args[index + 1] !== "--") {
      repoFlag = args[index + 1];
      index++;
      continue;
    }

    if (arg.startsWith("-R=") && arg.length > 3) {
      repoFlag = arg.slice(3);
      continue;
    }

    if (
      arg === "--repo" &&
      index + 1 < args.length &&
      args[index + 1] !== "--"
    ) {
      const value = args[index + 1];

      repoFlag = value;

      if (command === "search") {
        stripped.push(arg, value);
      }

      index++;
      continue;
    }

    if (arg.startsWith("--repo=") && arg.length > "--repo=".length) {
      repoFlag = arg.slice("--repo=".length);

      if (command === "search") {
        stripped.push(arg);
      }

      continue;
    }

    // --hostname routes to GH_HOST for the child gh process; it is never a
    // subcommand flag, so strip it for every command.
    if (
      arg === "--hostname" &&
      index + 1 < args.length &&
      args[index + 1] !== "--"
    ) {
      hostFlag = args[index + 1];
      index++;
      continue;
    }

    if (arg.startsWith("--hostname=") && arg.length > "--hostname=".length) {
      hostFlag = arg.slice("--hostname=".length);
      continue;
    }

    stripped.push(arg);
  }

  if (
    command === "pr" &&
    (stripped[0] === "merge" || stripped[0] === "review")
  ) {
    // Check the original options first, so context stripping cannot hide a
    // missing or duplicate condition. Non-merge flags belong to their handler.
    const matchHeadCommit = takeSingleRequiredFlag(
      [...args],
      "--match-head-commit",
    );
    if (
      takeSingleRequiredFlag([...stripped], "--match-head-commit") !==
      matchHeadCommit
    ) {
      throw new AxiError(
        "--match-head-commit cannot be used as a repository or hostname value",
        "VALIDATION_ERROR",
      );
    }
  }

  if (command === "pr" || command === "issue") {
    repoFlag = normalizeTargetUrl(command, stripped, repoFlag, hostFlag);
  }

  return { repoFlag, hostFlag, strippedArgs: stripped };
}
