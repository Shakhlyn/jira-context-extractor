# Jira Local Proxy Script

Fetches a Jira issue and prints it in clean text format — credentials stay on your machine.

## Setup

1. Install Node.js (https://nodejs.org)
2. Copy `.env.example` to `.env` and fill in your credentials:
   - JIRA_DOMAIN: e.g. `yourcompany.atlassian.net`
   - JIRA_EMAIL: your Atlassian account email
   - JIRA_API_TOKEN: generate at https://id.atlassian.com → Security → API tokens

3. No npm install needed — uses only built-in Node.js modules!

## Usage

```bash
node jira.js PROJ-123
```

Output is printed to terminal AND copied to clipboard automatically.

## Security
- Credentials live only in your local `.env` file
- Script talks directly to your Jira instance — nothing goes through Claude/Anthropic
- Add `.env` to your `.gitignore` if you use version control
