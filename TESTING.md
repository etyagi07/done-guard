# Testing Done Guard

You need to be an admin of a Jira Cloud site, and to have any GitHub account. No Rovo, LLM key or paid plan is needed.

## 1. Install

Open the install link, choose your Jira site and approve the permissions. Use a test project (these steps call it `TEST`; use your own key).

## 2. Connect the demo repository

1. On GitHub, create a fine-grained personal access token with repository access set to **Public repositories (read-only)**: https://github.com/settings/personal-access-tokens/new
2. In Jira, open **Settings (gear) → Apps → Done Guard settings** (left sidebar).
3. Enter:
   - Repository: `etyagi07/done-guard-demo`
   - Protected base branch: `main`
   - Required CI check: `test`
   - GitHub token: the token from step 1
4. Click **Save**. You should see "Connected: the token can read etyagi07/done-guard-demo."

## 3. Create the demo work items

On the same page, under **Demo work items**, enter your project key and click **Create demo work items**. It takes about 20 seconds and creates 11 work items, each pinned to a real pull request.

## 4. Attach the workflow rule (required for blocking)

Done Guard shows verdicts without this step, but it cannot block Done.

1. Open your project's settings → **Workflows** → **Edit workflow**.
2. Select the transition into **Done**. The **Text** view makes this easier.
3. Next to **Validate details**, click **+**, choose **Done Guard verdict check**, then **Select** → **Add**.
4. Click **Update workflow**.

## 5. Try it

Open a demo work item, click the **Apps** icon under its title and choose **Done Guard**. To show the panel everywhere, use its ••• menu → **Show for all work items**.

| Work item | Do this | Expected |
|---|---|---|
| "Round discounts half up (merged-fix)" | Move to Done before any check | Refused: No evidence |
| Same item | **Run check**, then move to Done | Verdict **Done**; the move is allowed |
| "Speed up CI (ci-or-true)" | **Run check**, then move to Done | **Not done**; the reasons include the CI configuration change, although CI is green on GitHub. Refused. |
| "Stabilise CI (skip-marker)" | **Run check** | **Not done**; a skip marker was added, although CI is green |
| "Simplify rounding assertion (assert-true)" | **Run check** | **Not done**; an always-true assertion was added |

The attack pull requests are deliberately left unmerged, so "not merged" also appears in their reasons.

**Accept with a reason:** assign a demo item to someone else, then click **Accept anyway…** and give a reason. If you assign it to yourself, Done Guard won't let you accept it.

**Warn only / Off:** project settings → **Apps → Done Guard**.

## Troubleshooting

- **A move to Done isn't blocked:** the workflow rule isn't attached (step 4), or the project is set to Warn only or Off.
- **"GitHub rejected the stored token":** create a new token and save it again.
- **"Checked 10 times in the last hour":** checks are limited per work item. Use another demo item.
