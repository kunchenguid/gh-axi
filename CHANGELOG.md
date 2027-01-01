# Changelog

## Unreleased

### Features

- **cli:** add top-level `-v`, `-V`, and `--version` flags

### Bug Fixes

- **cli:** scope repository targeting to command arguments, keep `search --repo`
  working, and rename issue transfer destination flag to `--to-repo`
- **run:** allow `run view --job <job-id>` without a run id, include job steps in
  job view output, and support job-scoped `--log` and `--log-failed`
- **session:** remove the dedicated `--session-start` mode and have installed
  hooks invoke `gh-axi` directly; legacy `--session-start` invocations now act
  as a no-op for backward compatibility
- **errors:** classify mixed-case generic `not found` gh errors as `NOT_FOUND`
  instead of falling back to `UNKNOWN`

## [0.1.59](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.58...gh-axi-v0.1.59) (2027-01-01)


### Features

* **issue:** accept issue URLs as positional targets ([#297](https://github.com/kunchenguid/gh-axi/issues/297)) ([a1ad12e](https://github.com/kunchenguid/gh-axi/commit/a1ad12e5f9ebc54ce4dcd166a78584c1996f2aa1))

## [0.1.58](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.57...gh-axi-v0.1.58) (2026-12-26)


### Bug Fixes

* **list:** accept default columns in --fields and add pr list head/base branches ([#282](https://github.com/kunchenguid/gh-axi/issues/282)) ([ff86a2f](https://github.com/kunchenguid/gh-axi/commit/ff86a2fd8b0c658ac727c70a72ca15f644afe894))

## [0.1.57](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.56...gh-axi-v0.1.57) (2026-12-25)


### Features

* **pr:** add threads and thread-reply for review threads ([#294](https://github.com/kunchenguid/gh-axi/issues/294)) ([6092ff3](https://github.com/kunchenguid/gh-axi/commit/6092ff3fc8da95050a43b713fe3efd8a7c05ca09))

## [0.1.56](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.55...gh-axi-v0.1.56) (2026-12-24)


### Features

* **pr:** accept pull request URLs as positional targets ([#289](https://github.com/kunchenguid/gh-axi/issues/289)) ([a8cbcc2](https://github.com/kunchenguid/gh-axi/commit/a8cbcc2f9253cc62e990ef753bdcd7f4f12b3f37))
* **view:** print issue and PR bodies verbatim with --body-only ([#290](https://github.com/kunchenguid/gh-axi/issues/290)) ([d695157](https://github.com/kunchenguid/gh-axi/commit/d695157f4742267f2a915d74a37d33f4b45adb53))


### Bug Fixes

* **repo:** keep list flag values out of the optional owner ([#293](https://github.com/kunchenguid/gh-axi/issues/293)) ([3ffb4c6](https://github.com/kunchenguid/gh-axi/commit/3ffb4c6001319d020185965930187e7abf28107f))

## [0.1.55](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.54...gh-axi-v0.1.55) (2026-12-20)


### Bug Fixes

* **body:** measure bodies as Windows quotes them before inlining ([#287](https://github.com/kunchenguid/gh-axi/issues/287)) ([a3bd2d6](https://github.com/kunchenguid/gh-axi/commit/a3bd2d6799de2f6d49b68394f33b1cbf5bf259f6)), closes [#269](https://github.com/kunchenguid/gh-axi/issues/269)

## [0.1.54](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.53...gh-axi-v0.1.54) (2026-12-11)


### Features

* accept gh's --json as an alias for --fields ([#284](https://github.com/kunchenguid/gh-axi/issues/284)) ([4aeba02](https://github.com/kunchenguid/gh-axi/commit/4aeba0284e795e0a572b1a0ec933bdca48ad63f3))
* **api:** accept gh api's -f, -F, -H, -q, -t and --method spellings ([#283](https://github.com/kunchenguid/gh-axi/issues/283)) ([b771423](https://github.com/kunchenguid/gh-axi/commit/b7714230af6be0ebd09b992ff903fdb2a96360d2))
* **issue,pr:** forward --comment on reopen ([#281](https://github.com/kunchenguid/gh-axi/issues/281)) ([39d3689](https://github.com/kunchenguid/gh-axi/commit/39d36893bbfb57a6101c656ac62bf91ed08eaee5))

## [0.1.53](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.52...gh-axi-v0.1.53) (2026-12-01)


### Features

* add line ranges to run view logs ([#276](https://github.com/kunchenguid/gh-axi/issues/276)) ([c54fcfb](https://github.com/kunchenguid/gh-axi/commit/c54fcfb39deb142d4565450b2a45e04585435b44))

## [0.1.52](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.51...gh-axi-v0.1.52) (2026-11-14)


### Features

* **issue:** forward blocked-by and blocking relationships on create and edit ([#262](https://github.com/kunchenguid/gh-axi/issues/262)) ([a1c6935](https://github.com/kunchenguid/gh-axi/commit/a1c69359a277a36e1246aab9fa047a92cf27ca48))
* **issue:** select gh JSON fields on issue view with --fields ([#263](https://github.com/kunchenguid/gh-axi/issues/263)) ([81313b3](https://github.com/kunchenguid/gh-axi/commit/81313b35be24ccbd2f92867628b8cd6571c271ab))


### Bug Fixes

* forward large bodies to gh via temporary file to avoid argv limits ([#259](https://github.com/kunchenguid/gh-axi/issues/259)) ([d84efb5](https://github.com/kunchenguid/gh-axi/commit/d84efb529bd986afb4b963b4f675a5dd2f6eab85))
* **search:** say when the current repo narrowed an unscoped search ([#261](https://github.com/kunchenguid/gh-axi/issues/261)) ([2d9aa61](https://github.com/kunchenguid/gh-axi/commit/2d9aa6142609b8ba148ffbfad0a5355ccd068a19))

## [0.1.51](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.50...gh-axi-v0.1.51) (2026-11-07)


### Bug Fixes

* **create:** require a body for issue create and pr create with a VALIDATION_ERROR ([#256](https://github.com/kunchenguid/gh-axi/issues/256)) ([ad26055](https://github.com/kunchenguid/gh-axi/commit/ad260558373b34a56965fbf57ce15a6ee9a77a60)), closes [#239](https://github.com/kunchenguid/gh-axi/issues/239)
* report close options not applied to an already closed issue or PR ([#255](https://github.com/kunchenguid/gh-axi/issues/255)) ([c200fbd](https://github.com/kunchenguid/gh-axi/commit/c200fbd30f7961019a5f734fab04813de2c5a4da))

## [0.1.50](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.49...gh-axi-v0.1.50) (2026-11-06)


### Bug Fixes

* support api --allow-escape-sequences passthrough ([#251](https://github.com/kunchenguid/gh-axi/issues/251)) ([b25ddf2](https://github.com/kunchenguid/gh-axi/commit/b25ddf24322883a5c429d276895bbc8dc340ac61))

## [0.1.49](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.48...gh-axi-v0.1.49) (2026-11-05)


### Bug Fixes

* distinguish failed home reads from empty results ([#250](https://github.com/kunchenguid/gh-axi/issues/250)) ([b721531](https://github.com/kunchenguid/gh-axi/commit/b7215316e75c2b36a875f668ffb6d8f2aa47e8e2))
* reject ambiguous combined search qualifiers ([#252](https://github.com/kunchenguid/gh-axi/issues/252)) ([6231608](https://github.com/kunchenguid/gh-axi/commit/62316083e8cfe67b8ddb60572910594875043eb5))

## [0.1.48](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.47...gh-axi-v0.1.48) (2026-11-01)


### Features

* **run:** add --attempt selector to run view ([#243](https://github.com/kunchenguid/gh-axi/issues/243)) ([0626d2c](https://github.com/kunchenguid/gh-axi/commit/0626d2c5a35f870b55965a72c27fe13b2083212e))


### Bug Fixes

* **search:** show repository for code search results ([#237](https://github.com/kunchenguid/gh-axi/issues/237)) ([8c8c884](https://github.com/kunchenguid/gh-axi/commit/8c8c8840dbd10a23c00e0b0b625d4b3d9841e9fd))

## [0.1.47](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.46...gh-axi-v0.1.47) (2026-10-31)


### Bug Fixes

* **gh:** stop echoing raw gh output on parse failures ([#234](https://github.com/kunchenguid/gh-axi/issues/234)) ([6325e84](https://github.com/kunchenguid/gh-axi/commit/6325e84d8d19ec26fc54dbf64136b32e6c6b4d89))

## [0.1.46](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.45...gh-axi-v0.1.46) (2026-10-30)


### Features

* add project field creation and deletion ([#226](https://github.com/kunchenguid/gh-axi/issues/226)) ([6738d29](https://github.com/kunchenguid/gh-axi/commit/6738d29d389d327f7ad8561c62dccb6a4a4e017a))


### Bug Fixes

* **project:** classify field-create/delete errors and validate SINGLE_SELECT ([#232](https://github.com/kunchenguid/gh-axi/issues/232)) ([78727f5](https://github.com/kunchenguid/gh-axi/commit/78727f5fec427153546ebfe9e0353223df4b5569))

## [0.1.45](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.44...gh-axi-v0.1.45) (2026-10-28)


### Features

* add opt-in field selection to pr view ([#227](https://github.com/kunchenguid/gh-axi/issues/227)) ([3098da7](https://github.com/kunchenguid/gh-axi/commit/3098da71e49bb671bb9288b8c9f8a26ed976fabf))
* **project:** add delete subcommand ([#225](https://github.com/kunchenguid/gh-axi/issues/225)) ([2215d23](https://github.com/kunchenguid/gh-axi/commit/2215d232cf44aacbe04dba06426405cbd359ba07))

## [0.1.44](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.43...gh-axi-v0.1.44) (2026-10-24)


### Features

* **pr:** forward --undo on pr ready to convert a PR back to draft ([#222](https://github.com/kunchenguid/gh-axi/issues/222)) ([f9c4b22](https://github.com/kunchenguid/gh-axi/commit/f9c4b22259e719ca4c026ace0a360a23128bf1de)), closes [#221](https://github.com/kunchenguid/gh-axi/issues/221)

## [0.1.43](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.42...gh-axi-v0.1.43) (2026-10-17)


### Features

* **workflow:** accept --yaml on workflow view to print the workflow file ([#217](https://github.com/kunchenguid/gh-axi/issues/217)) ([8b480ba](https://github.com/kunchenguid/gh-axi/commit/8b480ba3266b40ff0ff5da732f04946aafb78468))

## [0.1.42](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.41...gh-axi-v0.1.42) (2026-10-16)


### Bug Fixes

* **pr:** count only the latest run of each re-run check ([#215](https://github.com/kunchenguid/gh-axi/issues/215)) ([036f321](https://github.com/kunchenguid/gh-axi/commit/036f321fd2a87ee6c7f80a461617ba22abc23464))

## [0.1.41](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.40...gh-axi-v0.1.41) (2026-10-15)


### Features

* **issue:** close an issue as a duplicate with --duplicate-of ([#213](https://github.com/kunchenguid/gh-axi/issues/213)) ([97564fd](https://github.com/kunchenguid/gh-axi/commit/97564fd69972c29fc866c38d689d025a3d201334))


### Bug Fixes

* **api:** hand -R to gh api as GH_REPO instead of --repo ([#208](https://github.com/kunchenguid/gh-axi/issues/208)) ([5c4e7af](https://github.com/kunchenguid/gh-axi/commit/5c4e7afa9100fe80e9c610f0b2f44156d23d8fb5)), closes [#197](https://github.com/kunchenguid/gh-axi/issues/197)
* **pr:** add --watch and gh exit codes to pr checks ([#193](https://github.com/kunchenguid/gh-axi/issues/193)) ([96e44e6](https://github.com/kunchenguid/gh-axi/commit/96e44e65506083f57d53e566df362c8cb2569034))
* **pr:** report what pr merge actually did instead of merged / status: ok ([#210](https://github.com/kunchenguid/gh-axi/issues/210)) ([15b48df](https://github.com/kunchenguid/gh-axi/commit/15b48df3e066528fe0a6f4bdc959890be7dfe253))

## [0.1.40](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.39...gh-axi-v0.1.40) (2026-10-13)


### Bug Fixes

* **gh:** stop echoing stderr of fast gh calls, keep pending notices live ([#209](https://github.com/kunchenguid/gh-axi/issues/209)) ([d36441e](https://github.com/kunchenguid/gh-axi/commit/d36441efdd1a537d3320257e657a52c5d177ae83)), closes [#196](https://github.com/kunchenguid/gh-axi/issues/196)
* **search:** leave out the context repo when --owner or an org:/user:/repo: qualifier is given ([#207](https://github.com/kunchenguid/gh-axi/issues/207)) ([af773be](https://github.com/kunchenguid/gh-axi/commit/af773be01d55c27599c3472415a01e20c03bdd66))

## [0.1.39](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.38...gh-axi-v0.1.39) (2026-10-12)


### Features

* add AXI_DEBUG=1 trace of the argv forwarded to gh ([#204](https://github.com/kunchenguid/gh-axi/issues/204)) ([0a63932](https://github.com/kunchenguid/gh-axi/commit/0a63932da7350e4ac127f1780eb0c967dc9dc5e3))
* **commands:** show merge state in pr view for open PRs ([#192](https://github.com/kunchenguid/gh-axi/issues/192)) ([f5bbf71](https://github.com/kunchenguid/gh-axi/commit/f5bbf71b283875603dcd44912624fc3e7fb1cc39))
* **search:** support --fields on search issues and search prs ([#202](https://github.com/kunchenguid/gh-axi/issues/202)) ([f4048d1](https://github.com/kunchenguid/gh-axi/commit/f4048d1d8cfaeaf9cfbabd576f116912cb6f581d)), closes [#191](https://github.com/kunchenguid/gh-axi/issues/191)


### Bug Fixes

* **repo:** read --enable-issues/--enable-wiki as booleans in repo edit ([#205](https://github.com/kunchenguid/gh-axi/issues/205)) ([79e03cb](https://github.com/kunchenguid/gh-axi/commit/79e03cb54aafcde46c032e39b6095159a38dc0f3))

## [0.1.38](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.37...gh-axi-v0.1.38) (2026-10-10)


### Features

* **pr:** add --match-head-commit to pr review ([#199](https://github.com/kunchenguid/gh-axi/issues/199)) ([9de033a](https://github.com/kunchenguid/gh-axi/commit/9de033a53dec83c40b70b4118e1479fe276419f2))


### Bug Fixes

* **search:** forward query terms as separate gh arguments ([#188](https://github.com/kunchenguid/gh-axi/issues/188)) ([bde0ae0](https://github.com/kunchenguid/gh-axi/commit/bde0ae0acd56ba85f5dda2b58f374b6e3e251a53))

## [0.1.37](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.36...gh-axi-v0.1.37) (2026-10-09)


### Bug Fixes

* **commands:** reject empty single-value filters on issue list and pr list ([#190](https://github.com/kunchenguid/gh-axi/issues/190)) ([5d54f57](https://github.com/kunchenguid/gh-axi/commit/5d54f577b2cf4a68a777e6bd3f2a4dd8dc238642))
* **errors:** surface GitHub's message on HTTP 422 instead of "Validation error" ([#187](https://github.com/kunchenguid/gh-axi/issues/187)) ([11ff52c](https://github.com/kunchenguid/gh-axi/commit/11ff52c42afb432b6d10a9d00675256659aa71e0))

## [0.1.36](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.35...gh-axi-v0.1.36) (2026-10-07)


### Features

* **api:** add --raw-field to send a field as a literal string ([#186](https://github.com/kunchenguid/gh-axi/issues/186)) ([8d151fa](https://github.com/kunchenguid/gh-axi/commit/8d151faf25196deb1daeb1bf0c18db2c2f1056d9))
* **commands:** add discussion command with list, view, and comment ([#185](https://github.com/kunchenguid/gh-axi/issues/185)) ([8a544bd](https://github.com/kunchenguid/gh-axi/commit/8a544bd37603b7a71a657ff5ad4585bdbf484954))
* **commands:** support issue and PR attachment uploads ([#139](https://github.com/kunchenguid/gh-axi/issues/139)) ([10551ab](https://github.com/kunchenguid/gh-axi/commit/10551aba21f70e490bf1292dd13e6b621f2d1144))
* **issue:** show resolved repository in issue view ([#154](https://github.com/kunchenguid/gh-axi/issues/154)) ([2bffd9a](https://github.com/kunchenguid/gh-axi/commit/2bffd9a5b60ded64d6c9851683b27a480173a7ee))
* **pr:** add --admin flag to pr merge ([#140](https://github.com/kunchenguid/gh-axi/issues/140)) ([d0a789c](https://github.com/kunchenguid/gh-axi/commit/d0a789c9b1a6580adc2efc668a723ad3e9206351))
* **repo:** support local-source create with --source, --push, and --remote ([#135](https://github.com/kunchenguid/gh-axi/issues/135)) ([236010e](https://github.com/kunchenguid/gh-axi/commit/236010e2108868904016d83f04a6e70bbae31089))


### Bug Fixes

* **api:** mark truncation on bare caller-shaped output that exceeds the raw limit ([#173](https://github.com/kunchenguid/gh-axi/issues/173)) ([61127ef](https://github.com/kunchenguid/gh-axi/commit/61127ef43674b8ce0127b5019417ce2c51802ed8))
* **api:** print caller-shaped non-JSON values bare instead of wrapping in the api_response envelope ([#169](https://github.com/kunchenguid/gh-axi/issues/169)) ([12d106d](https://github.com/kunchenguid/gh-axi/commit/12d106d1350018cc6337d6c62d5167ae80db4aef))
* **api:** surface stdout diagnostics when gh fails with empty stderr ([#175](https://github.com/kunchenguid/gh-axi/issues/175)) ([9829ee7](https://github.com/kunchenguid/gh-axi/commit/9829ee735279a10e4af969ba99ec3dc8d68ad440))
* **commands:** accept common gh flags on pr view, checks, diff, and list ([#166](https://github.com/kunchenguid/gh-axi/issues/166)) ([65e8b19](https://github.com/kunchenguid/gh-axi/commit/65e8b190ab09c52b3e3e4bd884540c15749201a9))
* **commands:** bucket CANCELLED as cancelled and STALE as pending in pr checks ([#176](https://github.com/kunchenguid/gh-axi/issues/176)) ([6654854](https://github.com/kunchenguid/gh-axi/commit/66548541b0a5801f4532d0b69cc7b47cb6d027f7))
* **commands:** document flags that are accepted but missing from --help ([#146](https://github.com/kunchenguid/gh-axi/issues/146)) ([ed44fc2](https://github.com/kunchenguid/gh-axi/commit/ed44fc215119c8720cc1339aa339b7983bef5c45))
* **commands:** emit pr diff continuation with the repo flag after the command ([#174](https://github.com/kunchenguid/gh-axi/issues/174)) ([73393ca](https://github.com/kunchenguid/gh-axi/commit/73393cae520ec13a8025f66bcd09e5057cc85b01))
* **commands:** preserve head commit conditions for PR merges ([#153](https://github.com/kunchenguid/gh-axi/issues/153)) ([fe0771f](https://github.com/kunchenguid/gh-axi/commit/fe0771f90771b91451c0391f7184bdf576ca005d))
* **commands:** read --body-file - from piped stdin ([#151](https://github.com/kunchenguid/gh-axi/issues/151)) ([6d5e469](https://github.com/kunchenguid/gh-axi/commit/6d5e469873826caea55fc238949cf6dbafee75d3))
* **commands:** reject --flag=value on boolean flags instead of silently ignoring it ([#172](https://github.com/kunchenguid/gh-axi/issues/172)) ([d221ffa](https://github.com/kunchenguid/gh-axi/commit/d221ffabfe106e2c7a5998bde30bf58528678d22))
* **commands:** report base and head in pr create output ([#177](https://github.com/kunchenguid/gh-axi/issues/177)) ([d708e17](https://github.com/kunchenguid/gh-axi/commit/d708e1734150da67f097868434386f5d75001074))
* **commands:** take last non-empty stdout line on empty-stderr gh failures and count pending checks in pr view ([#178](https://github.com/kunchenguid/gh-axi/issues/178)) ([c95fcf9](https://github.com/kunchenguid/gh-axi/commit/c95fcf9234ea69849a7e1a41cc283d71ffcacc41))
* **issue:** normalize documented not_planned close reason to gh's "not planned" ([#167](https://github.com/kunchenguid/gh-axi/issues/167)) ([ca2154b](https://github.com/kunchenguid/gh-axi/commit/ca2154b8bc376a6ea93c0e613e630d27227d5c3a))
* **repo:** pass inherited context to repo fork as positional target instead of --repo ([#168](https://github.com/kunchenguid/gh-axi/issues/168)) ([a072b91](https://github.com/kunchenguid/gh-axi/commit/a072b915e2316db73ed63628f7de994220eba55e))
* **repo:** report real owner/name and harden name handling in repo create ([#137](https://github.com/kunchenguid/gh-axi/issues/137)) ([18b7cd2](https://github.com/kunchenguid/gh-axi/commit/18b7cd2a594a1a662afec31ec69838a461d238d5))
* stream GitHub subprocess stderr live ([#157](https://github.com/kunchenguid/gh-axi/issues/157)) ([8c69b47](https://github.com/kunchenguid/gh-axi/commit/8c69b475a69f8037c029f585d3c07b9e7c8dd4ed))

## [0.1.35](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.34...gh-axi-v0.1.35) (2026-08-30)


### Bug Fixes

* **release:** correctly promote and demote releases ([#132](https://github.com/kunchenguid/gh-axi/issues/132)) ([22b6151](https://github.com/kunchenguid/gh-axi/commit/22b6151ced05f254f75c1e0202e80c91385f41e6))

## [0.1.34](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.33...gh-axi-v0.1.34) (2026-08-23)


### Bug Fixes

* keep the installable skill as a CLI-deferring stub ([#118](https://github.com/kunchenguid/gh-axi/issues/118)) ([70fea53](https://github.com/kunchenguid/gh-axi/commit/70fea53e397a59831beaeed3b2645ae87aa0ee11))

## [0.1.33](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.32...gh-axi-v0.1.33) (2026-08-21)


### Features

* **api:** support raw JSON request bodies ([#114](https://github.com/kunchenguid/gh-axi/issues/114)) ([15016cc](https://github.com/kunchenguid/gh-axi/commit/15016cce60c4ea4c6c83c06207854bd1c6097736))

## [0.1.32](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.31...gh-axi-v0.1.32) (2026-08-21)


### Bug Fixes

* **api:** support -X method flag ([#113](https://github.com/kunchenguid/gh-axi/issues/113)) ([b006434](https://github.com/kunchenguid/gh-axi/commit/b006434714de19da11d1e32f2b279012f9456942))

## [0.1.31](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.30...gh-axi-v0.1.31) (2026-08-20)


### Features

* **stack:** add agent-safe stacked PR support ([#93](https://github.com/kunchenguid/gh-axi/issues/93)) ([221bbb6](https://github.com/kunchenguid/gh-axi/commit/221bbb66337568efffffaa20108cccfd2aa8a496))


### Bug Fixes

* **commands:** honor --full for issue comments and add an api --full escape hatch ([#101](https://github.com/kunchenguid/gh-axi/issues/101)) ([11e0b82](https://github.com/kunchenguid/gh-axi/commit/11e0b825441c7253d66f1c3b842c670f1ea8c023))
* **commands:** reject unknown flags across all commands ([#104](https://github.com/kunchenguid/gh-axi/issues/104)) ([b12d4d0](https://github.com/kunchenguid/gh-axi/commit/b12d4d0f88a9486e6c33884fa7f8800fa6b7b842))

## [0.1.30](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.29...gh-axi-v0.1.30) (2026-08-07)


### Bug Fixes

* **cli:** speed up standalone version flags ([#98](https://github.com/kunchenguid/gh-axi/issues/98)) ([4c548ee](https://github.com/kunchenguid/gh-axi/commit/4c548eec7d1e9ffba18fe12bd41a1b36cd805dfb))
* correctly classify workflow repository resolution failures ([#94](https://github.com/kunchenguid/gh-axi/issues/94)) ([fb1f6f6](https://github.com/kunchenguid/gh-axi/commit/fb1f6f692556cc9bcdf275d015fc5da3f96d9a77))

## [0.1.29](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.28...gh-axi-v0.1.29) (2026-07-29)


### Features

* **gist:** add gist command family with list, view, create, edit, rename, delete, clone ([#88](https://github.com/kunchenguid/gh-axi/issues/88)) ([32d2ea2](https://github.com/kunchenguid/gh-axi/commit/32d2ea219676406b7ba01df2cbefee68c0a295bf))

## [0.1.28](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.27...gh-axi-v0.1.28) (2026-07-23)


### Bug Fixes

* **commands:** apply every repeated label, assignee, reviewer and project flag ([#78](https://github.com/kunchenguid/gh-axi/issues/78)) ([2a6f6f4](https://github.com/kunchenguid/gh-axi/commit/2a6f6f45335ef4214db98e16338f274e790047e2))
* **commands:** count filtered issue and pr lists through search ([#79](https://github.com/kunchenguid/gh-axi/issues/79)) ([6e1dcf4](https://github.com/kunchenguid/gh-axi/commit/6e1dcf4dda91c18111f18475e071a8b8a0dd2977))
* **commands:** stop api from silently dropping --jq and unknown flags ([#81](https://github.com/kunchenguid/gh-axi/issues/81)) ([dc52d29](https://github.com/kunchenguid/gh-axi/commit/dc52d2938f46833d2663ba0313f7ef22fe4b3933))
* execute every PR body compliance event ([#82](https://github.com/kunchenguid/gh-axi/issues/82)) ([b8b4f3b](https://github.com/kunchenguid/gh-axi/commit/b8b4f3bc2497a81e3e50076a91b11a9e88de0c7e))
* **pr:** classify legacy commit statuses and red check runs correctly ([#71](https://github.com/kunchenguid/gh-axi/issues/71)) ([291fc1a](https://github.com/kunchenguid/gh-axi/commit/291fc1af90005f3c9b10b1ae2f640c2ed2d46abb))

## [0.1.27](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.26...gh-axi-v0.1.27) (2026-07-12)


### Features

* **commands:** support environment-scoped secrets ([#70](https://github.com/kunchenguid/gh-axi/issues/70)) ([ed8ae84](https://github.com/kunchenguid/gh-axi/commit/ed8ae84bf3b138502e23421047b7cc08248c062c))


### Bug Fixes

* **repo:** honor positional repo view targets ([#66](https://github.com/kunchenguid/gh-axi/issues/66)) ([b1092e2](https://github.com/kunchenguid/gh-axi/commit/b1092e22d986a8acab2d861905f96daab000e6ff))

## [0.1.26](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.25...gh-axi-v0.1.26) (2026-07-08)


### Features

* **cli:** support GitHub Enterprise hosts ([#63](https://github.com/kunchenguid/gh-axi/issues/63)) ([2236646](https://github.com/kunchenguid/gh-axi/commit/2236646523af56d938b7a1fa1cb5b499aff33e57))
* **commands:** add GitHub Projects support ([#67](https://github.com/kunchenguid/gh-axi/issues/67)) ([39156c8](https://github.com/kunchenguid/gh-axi/commit/39156c8d88c3ec284e3c8ea2b2178b3c5cdc3274))


### Bug Fixes

* **suggestions:** place -R after command in repo-qualified hints ([#60](https://github.com/kunchenguid/gh-axi/issues/60)) ([de3b6f5](https://github.com/kunchenguid/gh-axi/commit/de3b6f5b779f2fc5cd88b31d6e0623a60642f4c6))

## [0.1.25](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.24...gh-axi-v0.1.25) (2026-07-01)


### Features

* **commands:** add secret and variable commands ([#59](https://github.com/kunchenguid/gh-axi/issues/59)) ([e3d00d8](https://github.com/kunchenguid/gh-axi/commit/e3d00d83b8b16106d81be5de1ed804028cb73622))


### Bug Fixes

* **commands:** apply all repeated --label flags on issue and pr create ([#57](https://github.com/kunchenguid/gh-axi/issues/57)) ([0d75865](https://github.com/kunchenguid/gh-axi/commit/0d758656d00c07651cf199eef18ffc1bb5ca9281))

## [0.1.24](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.23...gh-axi-v0.1.24) (2026-06-27)


### Bug Fixes

* **run:** cross-reference workflow dispatch command ([#53](https://github.com/kunchenguid/gh-axi/issues/53)) ([2a775c6](https://github.com/kunchenguid/gh-axi/commit/2a775c693c2154848db6c55cc97c0726a866467e))

## [0.1.23](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.22...gh-axi-v0.1.23) (2026-06-27)


### Features

* inherit SDK self-update command ([#51](https://github.com/kunchenguid/gh-axi/issues/51)) ([327c329](https://github.com/kunchenguid/gh-axi/commit/327c3294fae2bac2632580a3920688505156a449))

## [0.1.22](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.21...gh-axi-v0.1.22) (2026-06-21)


### Features

* **commands:** add body-file support for markdown bodies ([#47](https://github.com/kunchenguid/gh-axi/issues/47)) ([9192ce6](https://github.com/kunchenguid/gh-axi/commit/9192ce60be6ca7cb928bb92fbbedd35dab77a503))

## [0.1.21](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.20...gh-axi-v0.1.21) (2026-06-17)


### Features

* **skills:** add Hermes metadata to gh-axi skill ([#43](https://github.com/kunchenguid/gh-axi/issues/43)) ([f703922](https://github.com/kunchenguid/gh-axi/commit/f703922b7257b67eb15d5024a21e4100fb430ba8))


### Bug Fixes

* hide vendored no-mistakes skill from discovery ([#41](https://github.com/kunchenguid/gh-axi/issues/41)) ([1603e94](https://github.com/kunchenguid/gh-axi/commit/1603e941367cfad17cad933f12b630a827192a3d))
* preserve gh argument forwarding ([#46](https://github.com/kunchenguid/gh-axi/issues/46)) ([9b1abda](https://github.com/kunchenguid/gh-axi/commit/9b1abda2ced148d0eccb6dafdc30339cf8e58a8c))

## [0.1.20](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.19...gh-axi-v0.1.20) (2026-06-11)


### Features

* add installable agent skill ([#38](https://github.com/kunchenguid/gh-axi/issues/38)) ([c98b2fa](https://github.com/kunchenguid/gh-axi/commit/c98b2fa400ddd25e4f828f9e2d102b990ceb98c3))


### Bug Fixes

* **commands:** preserve run log tails when truncating ([#40](https://github.com/kunchenguid/gh-axi/issues/40)) ([4531c7c](https://github.com/kunchenguid/gh-axi/commit/4531c7cf4d1b52763ed4fe2039848c52d100f7f6))

## [0.1.19](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.18...gh-axi-v0.1.19) (2026-05-23)


### Features

* **commands:** add explicit hook setup ([#35](https://github.com/kunchenguid/gh-axi/issues/35)) ([3237b79](https://github.com/kunchenguid/gh-axi/commit/3237b79c07f59ac4927ce8d82ef1c3e32fa0ea14))

## [0.1.18](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.17...gh-axi-v0.1.18) (2026-05-13)


### Features

* **commands:** add issue subissue management ([#34](https://github.com/kunchenguid/gh-axi/issues/34)) ([e640259](https://github.com/kunchenguid/gh-axi/commit/e640259f3c167f448ee7df803aa5e79605580946))
* **issue:** support GitHub issue types ([#32](https://github.com/kunchenguid/gh-axi/issues/32)) ([58db24f](https://github.com/kunchenguid/gh-axi/commit/58db24f09f6c5c650c16f46ca097672452bbb4f2))

## [0.1.17](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.16...gh-axi-v0.1.17) (2026-05-13)


### Bug Fixes

* **deps:** upgrade axi-sdk-js ([a265622](https://github.com/kunchenguid/gh-axi/commit/a26562293f27d5058bd5a83fe2f6bdbea7a47330))

## [0.1.16](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.15...gh-axi-v0.1.16) (2026-05-10)


### Features

* **errors:** map GitHub rate-limit stderr to RATE_LIMITED code ([#25](https://github.com/kunchenguid/gh-axi/issues/25)) ([869ff03](https://github.com/kunchenguid/gh-axi/commit/869ff03c3df8ab2ab99b4141c1e3d8356e683e6f))

## [0.1.15](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.14...gh-axi-v0.1.15) (2026-05-03)


### Bug Fixes

* make search query optional when filter flags are provided ([#22](https://github.com/kunchenguid/gh-axi/issues/22)) ([7fe9aed](https://github.com/kunchenguid/gh-axi/commit/7fe9aed01fca936266e28f3bc4c8e56c89f4e36f))

## [0.1.14](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.13...gh-axi-v0.1.14) (2026-04-30)


### Bug Fixes

* **commands:** render PR reviews with inline comments ([#20](https://github.com/kunchenguid/gh-axi/issues/20)) ([2952cf8](https://github.com/kunchenguid/gh-axi/commit/2952cf8ab7b83f7df8fdf3084db4bd88d9f05cb8))

## [0.1.13](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.12...gh-axi-v0.1.13) (2026-04-25)


### Miscellaneous Chores

* release 0.1.13 ([e78ecea](https://github.com/kunchenguid/gh-axi/commit/e78ecea3a068febe2cd5a2e17b3532e9294fc63e))

## [0.1.12](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.11...gh-axi-v0.1.12) (2026-04-14)


### Bug Fixes

* **run:** harden job-level run view behavior ([#15](https://github.com/kunchenguid/gh-axi/issues/15)) ([162cc3a](https://github.com/kunchenguid/gh-axi/commit/162cc3a12364fce4a0fa5d89a5b7267325502917))

## [0.1.11](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.10...gh-axi-v0.1.11) (2026-04-09)

### Features

- **pr:** add --full flag to diff and improve truncation ([677da2b](https://github.com/kunchenguid/gh-axi/commit/677da2b984ed51dde4cd1493357774c9a59f0768))

## [0.1.10](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.9...gh-axi-v0.1.10) (2026-04-03)

### Features

- **cli:** add top-level version flags ([#11](https://github.com/kunchenguid/gh-axi/issues/11)) ([a572f3d](https://github.com/kunchenguid/gh-axi/commit/a572f3df0c6c9bc54214983b0459379d5618a6a6))

## [0.1.9](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.8...gh-axi-v0.1.9) (2026-04-02)

### Bug Fixes

- migrate gh-axi to axi-sdk-js ([#9](https://github.com/kunchenguid/gh-axi/issues/9)) ([137a759](https://github.com/kunchenguid/gh-axi/commit/137a759ba288ce7ac887c35a1710d90d307ea75e))

## [0.1.8](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.7...gh-axi-v0.1.8) (2026-04-01)

### Bug Fixes

- normalize generic not-found errors ([#7](https://github.com/kunchenguid/gh-axi/issues/7)) ([e9336b9](https://github.com/kunchenguid/gh-axi/commit/e9336b9318c81e034adf354686e88becb77c0e1c))

## [0.1.7](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.6...gh-axi-v0.1.7) (2026-04-01)

### Features

- initial commit ([0bc360d](https://github.com/kunchenguid/gh-axi/commit/0bc360d09e296dd5ae4c1d7f9b0222d52b798d57))
- **session:** add session start command and hooks ([646deba](https://github.com/kunchenguid/gh-axi/commit/646deba834b21e015c57d144d034234a4410a27b))

### Bug Fixes

- **hooks:** align Codex hook install ([#3](https://github.com/kunchenguid/gh-axi/issues/3)) ([fcb11a3](https://github.com/kunchenguid/gh-axi/commit/fcb11a3920f04f7aa3061e794ab661aa099d715e))

## [0.1.6](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.5...gh-axi-v0.1.6) (2026-04-01)

### Bug Fixes

- **hooks:** align Codex hook install ([#3](https://github.com/kunchenguid/gh-axi/issues/3)) ([fcb11a3](https://github.com/kunchenguid/gh-axi/commit/fcb11a3920f04f7aa3061e794ab661aa099d715e))

## [0.1.5](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.4...gh-axi-v0.1.5) (2026-03-29)

### Features

- **session:** add session start command and hooks ([646deba](https://github.com/kunchenguid/gh-axi/commit/646deba834b21e015c57d144d034234a4410a27b))

## [0.1.4](https://github.com/kunchenguid/gh-axi/compare/gh-axi-v0.1.3...gh-axi-v0.1.4) (2026-03-26)

### Features

- initial commit ([0bc360d](https://github.com/kunchenguid/gh-axi/commit/0bc360d09e296dd5ae4c1d7f9b0222d52b798d57))
