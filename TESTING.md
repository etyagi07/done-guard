# Testing Done Guard

You need to be an admin of a Jira Cloud site, and to have any GitHub account. No Rovo, LLM key or paid plan is needed.

## 1. Install

Open **[the install link](https://developer.atlassian.com/console/install/a4081ded-bced-4cf8-8f9e-0a515e9dcdbd?signature=AYABeEjQU75%2BFX2%2Bik3vqAdVlpwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBLGVfiKe%2BFPl5pYgD2An%2BnQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDAdp%2BNc0tlDPRHKV3QIBEIA76PBCNdaUFfTfahwcaifK4%2BY7ZtNBcjQvYxZfKvPHvRZuH%2FW799mv6lH5exzrjER37yDuOnZIa6adPHoAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHTLf5IPpngHz64%2BCDsVVBiAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMe%2BArTHs4nXp7pW4AAgEQgDu94RUbD9MD%2FWm3rht%2Fq969eDa24rhp2MsatQ7%2F5Bh5zZ44pSWE%2F7JxmbTVaCfjcys4K1%2Fo3%2BZlIZWySgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAfxySNZQB7e0ouTspIQWZJ8AAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAy%2FaesQO6qAMyMx39ACARCAOyTRKCKJ5g858NwSd%2BuK60rxcYq0u%2BdQwqAfiXgDGe4FT8foFZkYhq3tyWFplEYULsrosc7yiieVG2XjAgAAAAAMAAAQAAAAAAAAAAAAAAAAAEqDxqqVExtisPEEUC1qPiT%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADI0MDigzl1imbEULyRxjk%2BoWwWTBqC%2FsraruGbE7fp3Pcvw2ou8WqCqNmp%2FJIOyEIFD4ZRJNUdLVwGJoZjuiaJ3pbQ%3D&product=jira)**, choose your Jira site and approve the permissions. Use a test project (these steps call it `TEST`; use your own key).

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

On the same page, under **Demo work items**, enter your project key and click **Create demo work items**. It takes about 20 seconds and creates 11 work items, each pinned to a real pull request. If it shows an error, click it again: it skips the ones already made. Don't delete the demo items, because their pull requests stay linked to them.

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

## 6. Optional: ask from an AI agent (MCP)

1. In [Atlassian Administration](https://admin.atlassian.com), open **Apps → Sites → your site → Connected apps**, find Done Guard and click **View app details**.
2. Under **Tools**, click **Enable tools** and confirm.
3. Connect an MCP client. In Claude Code:

   ```bash
   claude mcp add --transport http done-guard https://mcp.atlassian.com/forge/a4081ded-bced-4cf8-8f9e-0a515e9dcdbd
   ```

4. Run `/mcp`, choose **done-guard** and sign in with your Atlassian account.
5. Ask: "Use Done Guard to run a check on TEST-1. Is it done? If not, what has to change?" Use one of your demo work items.

The agent gets the same verdict and reasons as the Jira panel. It can't change the verdict, accept a work item or edit settings.

## Troubleshooting

- **A move to Done isn't blocked:** the workflow rule isn't attached (step 4), or the project is set to Warn only or Off.
- **"GitHub rejected the stored token":** create a new token and save it again.
- **"Checked 10 times in the last hour":** checks are limited per work item. Use another demo item.
