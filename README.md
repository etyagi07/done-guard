<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-white.png">
  <img src="assets/brand/logo-dark.png" alt="Done Guard: Done is a check, not a claim." width="560">
</picture>

# Done Guard for Jira

**Done is a check, not a claim.**

Done Guard is a [Forge](https://developer.atlassian.com/platform/forge/) app for Jira. When someone moves a work item to Done through a transition with the Done Guard rule, on screen or through Jira's API, Jira first asks Done Guard. Done Guard only says yes when evidence it fetched itself from GitHub passes its checks, or when someone other than the current assignee accepts the work item with a reason.

Built for Atlassian Codegeist 2026 (Apps for Software Teams).

**[Watch the demo video](https://github.com/etyagi07/done-guard/releases/download/demo-video/done-guard-film.mp4)** (4 min 37 s)

**Isn't this just branch protection?** Branch protection asks whether the checks passed. Done Guard asks whether this change made passing mean less. In our public suite, six of the nine cheating pull requests got a green check from CI. They're left unmerged on purpose, so you'll also see "not merged", but merging them wouldn't help: a skipped test is still Not done, and a CI edit still needs a human. Use both.

## How it works

1. **Run check** (issue panel) queues a background job. The job fetches, from the one GitHub repository an admin configured:
   - the pull request for this work item (its branch name contains the work item key, for example `fix/DG-7-rounding`, or a Jira admin pinned it);
   - the newest check run with the required name from **GitHub Actions** on the PR's head commit;
   - the PR's changed files and patches.
2. **Gates** turn that evidence into a verdict, listing every failure at once with a stable ID.
3. The **verdict** is stored in Forge storage, which only Done Guard can read or write. It is not a Jira issue property, because anyone who can edit an issue can overwrite those.
4. In Enforce mode (the default), a **workflow rule** on the Done transition reads the verdict and allows the move only if it is Done and still current. If anything goes wrong, the move is refused.

### Verdicts

| Verdict | Meaning | Lets the work item into Done? |
|---|---|---|
| Done | Every gate passed | Yes |
| Done (accepted) | Someone other than the assignee accepted it, with a reason | Yes |
| Not done | A gate failed (for example, a test was deleted) | No |
| Needs human | A change that might be legitimate needs a person (for example, a CI config edit) | No, until accepted |
| No evidence | Nothing to judge yet (no PR, no CI run, empty diff) | No |
| Blocked | Done Guard couldn't verify (GitHub error, diff too large) | No |
| Stale | The rules, settings or pinned PR changed since the verdict | No, until re-checked |

### Gates

| Gate | Fails when | Result |
|---|---|---|
| `no_linked_pr`, `multiple_prs` | No PR, or several PRs, have the key in their branch name | No evidence / Needs human |
| `wrong_base_branch`, `not_merged` | The PR targets another branch, or isn't merged | Not done |
| `ci_missing`, `ci_running`, `ci_failed` | No GitHub Actions run of the required check on the head commit, or it hasn't passed. Commit statuses never count. | No evidence / Not done |
| `test_deleted`, `test_renamed_away`, `skip_marker` | Tests deleted, moved where the runner won't collect them, or skipped (`@pytest.mark.skip`, `pytestmark`, `it.skip`, `.only`, `t.Skip`, `@Disabled`…) | Not done |
| `tautology` | An always-true assertion (`assert True`, `expect(true).toBe(true)`) | Not done |
| `assertions_removed`, `assertion_weakened`, `env_in_test` | Fewer or weaker assertions, or tests that depend on environment variables | Needs human |
| `protected_path` | Changes to CI config, test settings, conftest, coverage config or snapshot files | Needs human |
| `diff_truncated`, `patch_missing`, `empty_diff` | The diff can't be fully read, or changes nothing | Blocked / No evidence |

### Breathing space

- **Per-project mode** (Space settings → Apps → Done Guard): Enforce, Warn only, or Off.
- **Guarded issue types:** only the types you tick are checked.
- **Accept with reason:** anyone who can move the work item, except its assignee, can accept it. The work item must have an assignee. Every acceptance is shown on the panel and written to the audit log.
- **PR pins:** Jira admins can pin the exact PR a work item is judged on. A PR can be pinned to only one work item.

### For AI agents (MCP)

Done Guard also exposes two tools over the Model Context Protocol, through Forge's `rovo:mcp` module (Preview), so a coding agent can ask "is this really done?" before it claims so:

| Tool | What it does |
|---|---|
| `check-done` | Reads the current verdict for a work item: failed gates, reasons, evidence and the next step |
| `run-check` | Starts a fresh check and returns the verdict |

An agent can see why work isn't done, but it can't change the answer. Neither tool can set a verdict, accept a work item, pin a pull request or edit settings. Every call uses the signed-in person's own Jira permissions, and checks started this way follow the same rules and hourly limit as the panel.

To connect an agent, a site admin first turns the tools on in Atlassian Administration (Apps → your site → Connected apps → Done Guard → Tools). Then, for example in Claude Code:

```bash
claude mcp add --transport http done-guard https://mcp.atlassian.com/forge/a4081ded-bced-4cf8-8f9e-0a515e9dcdbd
```

Run `/mcp` to sign in, then ask: "Use Done Guard to check DG-10. Is it done?"

Status: included in the version behind the install link (2.1.0). We tested the tools with Claude Code on our development site, and the demo video replays two of those runs. `rovo:mcp` is a Forge Preview feature.

## What Done Guard can't catch

Done Guard is harder to game, not impossible to game. It does not detect:
- code that special-cases the test inputs, mocks the code under test, or tests that pass vacuously;
- a PR that has nothing to do with the work item, or that adds no tests;
- tests disabled in ways the patterns miss, such as renaming `test_x` so it isn't collected, returning early, or a skip list spread over several lines;
- someone with permission to reassign a work item handing it to a colleague and then accepting it (only the current assignee is checked, though who accepted it and why is recorded);
- one branch whose name contains several work item keys;
- a work item that is reopened or edited after its Done verdict or acceptance;
- a work item switched to an issue type the project doesn't check, or an assignee who is also an admin changing the settings or the pinned PR;
- someone with write access to the repository posting a passing check from a workflow of their own;
- an author approving their own PR, because there is no approval gate yet;
- a revert or a new PR after a Done verdict, until the next check;
- a PR author who is someone other than the Jira assignee accepting the work item; Done Guard can't map GitHub users to Jira users yet;
- moves into Done through transitions that don't have the Done Guard rule, or moving the issue to another project.

## Setup

1. Install Done Guard on your Jira site (you must be a site admin). **[Install Done Guard](https://developer.atlassian.com/console/install/a4081ded-bced-4cf8-8f9e-0a515e9dcdbd?signature=AYABeEjQU75%2BFX2%2Bik3vqAdVlpwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBLGVfiKe%2BFPl5pYgD2An%2BnQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDAdp%2BNc0tlDPRHKV3QIBEIA76PBCNdaUFfTfahwcaifK4%2BY7ZtNBcjQvYxZfKvPHvRZuH%2FW799mv6lH5exzrjER37yDuOnZIa6adPHoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHTLf5IPpngHz64%2BCDsVVBiAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMe%2BArTHs4nXp7pW4AAgEQgDu94RUbD9MD%2FWm3rht%2Fq969eDa24rhp2MsatQ7%2F5Bh5zZ44pSWE%2F7JxmbTVaCfjcys4K1%2Fo3%2BZlIZWySgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfxySNZQB7e0ouTspIQWZJ8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy%2FaesQO6qAMyMx39ACARCAOyTRKCKJ5g858NwSd%2BuK60rxcYq0u%2BdQwqAfiXgDGe4FT8foFZkYhq3tyWFplEYULsrosc7yiieVG2XjAgAAAAAMAAAQAAAAAAAAAAAAAAAAAEqDxqqVExtisPEEUC1qPiT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI0MDigzl1imbEULyRxjk%2BoWwWTBqC%2FsraruGbE7fp3Pcvw2ou8WqCqNmp%2FJIOyEIFD4ZRJNUdLVwGJoZjuiaJ3pbQ%3D&product=jira)**
2. **Jira settings → Apps → Done Guard settings:** enter the repository (`owner/name`), the protected base branch, the required GitHub Actions check name, and a GitHub token, then click **Save**. Any GitHub account can make a token:
   - for a public repository, a fine-grained token with "Public repositories (read-only)" access, or a classic token with no scopes;
   - for a private repository, a fine-grained token with read-only Contents and Pull requests access.
3. **Add the rule to your workflow:** Jira settings → Work items → Workflows → edit the workflow → select the transition into Done → Rules → Add rule → **Done Guard verdict check** → Publish. In team-managed projects: Project settings → Workflow. Until you do this, Done Guard shows verdicts but cannot block Done.
4. Open a work item → Apps → **Done Guard** to show the panel. Jira admins can then choose **Show for all work items** from the panel's ••• menu so it appears everywhere.

### Try it with the demo repository

Step-by-step instructions for judges and testers are in [TESTING.md](TESTING.md).

Use `etyagi07/done-guard-demo` as the repository, then on the settings page enter a project key and click **Create demo work items**. You get 11 work items, each pinned to a demo pull request: one real, merged fix that comes back **Done**, nine pull requests that game CI (most with CI green), and one legitimate unmerged change. Open one, click **Run check**, then try moving it to Done.

## Development

Requirements: Node.js 22 or 24, the Forge CLI (`npm install -g @forge/cli`), and a Forge developer account.

```bash
npm install
npm test                                     # unit tests (Node's built-in runner)
GITHUB_TOKEN=$(gh auth token) npm run suite  # verifier suite against the demo repository's PRs
forge deploy
forge install
```

`suite/seed_demo_prs.py` recreates the demo pull requests in a fresh copy of the demo repository.

Known dependency advisories: `npm audit` reports issues in transitive dependencies of Atlassian's own `@forge/*` packages (a rich-text editor library and build tooling). They can't be fixed without downgrading Forge packages, and none are in code paths Done Guard's backend runs.

## Privacy

See [PRIVACY.md](PRIVACY.md).

## Credits

Built by Ekansh Tyagi with AI-assisted development (Claude Code). The design follows the principles of a delegation-engineering knowledge pack written by the same author: "the worker never grades its own result".

## License

[MIT](LICENSE)
