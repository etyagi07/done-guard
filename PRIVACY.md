# Done Guard privacy and data handling

Done Guard is a Forge app. It runs on Atlassian's infrastructure, and everything it keeps is stored in Forge app storage for your Jira site. Done Guard has no servers of its own.

## What Done Guard stores

| Data | Why |
|---|---|
| A GitHub token, encrypted with Forge secret storage | To read the configured repository. It is never shown again or sent anywhere except GitHub. |
| Repository settings: owner/name, base branch, required check name | To know which evidence to fetch |
| Verdicts: state, reasons, failed gate IDs, PR number and URL, commit SHAs, timestamps | To decide whether a work item may move to Done |
| Acceptances: the accepting person's Jira account ID, their reason, and the time | To show who accepted a work item and why |
| PR pins: the work item and PR number, the Jira admin's account ID | To judge a work item on a chosen PR |
| Project policies: mode and guarded issue types | To apply each project's settings |
| An audit log of admin and acceptance actions, with Jira account IDs | Accountability |
| Recent check timestamps per work item | Rate limiting (10 checks per work item per hour) |

Done Guard does not store files or diffs. It reads a pull request's changed files from GitHub while a check runs, and keeps only the verdict. A verdict's reasons can quote the line of test code that triggered a check.

## Where data goes

- **GitHub (`api.github.com`)** is the only external service Done Guard contacts. It sends your token to read pull requests, check runs and changed files in the configured repository.
- Done Guard uses no analytics, no tracking and no AI or LLM services of its own, and shares nothing with third parties.
- **AI agents you connect yourself (MCP):** if a site admin turns on Done Guard's agent tools and someone connects an agent, that agent receives the verdict, reasons, failed gates, pull request number and commit SHA for the work items it asks about, limited to what that person can already see in Jira. The tools are off until an admin turns them on.

## Who can see it

- Verdicts and acceptances: people who can view the work item in Jira.
- Settings, PR pins, demo tools and the audit log: Jira admins. Project modes: project admins.
- The GitHub token: no one. Admins can replace or remove it.

## Retention and removal

Data is kept while Done Guard is installed. A Jira admin can remove the GitHub token at any time from Done Guard settings. Uninstalling Done Guard removes its access to your site; Atlassian handles deletion of Forge app storage under its own data-retention policy.

## Contact

Questions or security reports: contact the developer through the Done Guard project page on Devpost (Codegeist 2026).
