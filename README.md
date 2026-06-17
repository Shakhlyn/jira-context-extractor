# Jira Local Proxy Script

A local Node.js script that fetches a Jira issue — including description, comments, tables, and images — and outputs it as clean text ready to paste into Claude (or any LLM). Credentials never leave your machine.

---

## Why this exists

Connecting Claude to Jira via a cloud connector exposes your credentials to a third-party service and may be visible to your company's Atlassian admins. This script authenticates directly from your machine using the official Jira REST API — nothing goes through Claude or Anthropic.

---

## What it extracts

- Title, status, type, priority
- Assignee, reporter, created/updated dates
- Labels, components, fix versions
- Full description (paragraphs, headings, bullet lists, numbered lists, tables, code blocks, blockquotes)
- Acceptance criteria (if present)
- All comments with author and date
- Embedded images — downloaded to a local folder, with `[IMAGE: filename.png]` placeholders in the text

---

## Requirements

- Node.js v16 or later — https://nodejs.org
- A Jira account with access to the issues you want to fetch
- A Jira API token (free — see setup below)

---

## Setup

### 1. Clone or download the script

```bash
git clone <your-repo-url> jira-extracting-script
cd jira-extracting-script
```

Or just copy `jira.js`, `.env.example`, and `package.json` into a folder.

### 2. Install the one dependency

```bash
npm install
```

This installs `dotenv` — the only external package used.

### 3. Generate a Jira API token

1. Go to https://id.atlassian.com/manage-profile/security/api-tokens
2. Click **Create API token**
3. Give it a label (e.g. `jira-local-script`)
4. Copy the token — you won't be able to see it again after closing the dialog

> The API token is free. It works on all Jira plans including the Free tier.

### 4. Create your `.env` file

```bash
cp .env.example .env
```

Open `.env` and fill in your details:

```env
JIRA_DOMAIN=yourcompany.atlassian.net
JIRA_EMAIL=you@yourcompany.com
JIRA_API_TOKEN=your_api_token_here
```

- `JIRA_DOMAIN` — your Atlassian subdomain, e.g. `acme.atlassian.net` (no `https://`)
- `JIRA_EMAIL` — the email address you log into Jira with
- `JIRA_API_TOKEN` — the token you just generated

> The `.env` file is gitignored and never leaves your machine.

### 5. Set up a global alias (optional but recommended)

Add this line to your `~/.zshrc` (or `~/.bashrc`):

```bash
alias jira="node /full/path/to/jira-extracting-script/jira.js"
```

Replace `/full/path/to/` with the actual path to the script folder. Then reload your shell:

```bash
source ~/.zshrc
```

Now you can run `jira PROJ-123` from any directory.

---

## Usage

### Basic

```bash
node jira.js PROJ-123
```

Or with the alias:

```bash
jira PROJ-123
```

### What happens when you run it

1. Fetches the issue and all comments in parallel via the Jira REST API
2. Renders the full issue as clean text with inline `[IMAGE: filename.png]` markers
3. Downloads any embedded images into a `PROJ-123-images/` folder in your **current working directory**
4. Saves the full text output to `PROJ-123.txt` in your current working directory
5. Copies the text to your clipboard automatically

### Output files

Running `jira NS-18063` from `/home/you/myproject/` produces:

```
/home/you/myproject/
  NS-18063.txt          ← full issue text
  NS-18063-images/
    image-20260529.png
    Screenshot_2026.png
    ...
```

### Using the output with Claude

1. Open Claude
2. Paste the contents of `NS-18063.txt` (it's already in your clipboard)
3. Drag and drop the images from `NS-18063-images/` into the Claude chat
4. Claude now has the full issue context including all images

---

## Security

- Credentials are stored only in your local `.env` file
- The script communicates directly with your Jira instance — no third-party services involved
- Image downloads follow Jira's CDN redirects (typically AWS S3) but strip the `Authorization` header before hitting the CDN, which is the correct and required behaviour
- Never commit `.env` to version control — it is already listed in `.gitignore`

### Recommended `.gitignore`

```
.env
node_modules/
*-images/
*.txt
```

---

## Troubleshooting

**`Cannot find module 'dotenv'`**
Run `npm install` in the script folder first.

**`Missing credentials. Check your .env file`**
Make sure `.env` exists in the same folder as `jira.js` and has all three variables set with no extra spaces or quotes.

**`HTTP 401` or `HTTP 403`**
Your API token may be wrong or expired. Generate a new one at https://id.atlassian.com/manage-profile/security/api-tokens.

**`HTTP 404`**
The issue key doesn't exist or you don't have access to it. Double-check the key (e.g. `NS-18063`, not `ns-18063`).

**Images download but can't be opened**
This was a bug in earlier versions where the `Authorization` header was sent to the CDN. Make sure you are using the latest `jira.js`.

**Images show `⚠️ Could not download`**
Check your internet connection. If the error says `HTTP 403`, your API token may not have attachment access — confirm you can view attachments in the Jira web UI for that issue.

---

## How it works (brief)

Jira stores issue content in **ADF (Atlassian Document Format)** — a nested JSON tree. The script walks this tree recursively, converting each node type (paragraph, heading, bulletList, table, mediaSingle, etc.) into plain text. Image nodes (`mediaSingle`/`media`) are converted to `[IMAGE: filename]` placeholders and queued for download. Downloads follow HTTP 301/302/303/307/308 redirects and strip the `Authorization` header when redirected to external CDN domains (S3), which is required for the download to succeed.

---

## Files

```
jira-extracting-script/
  jira.js          — the main script
  .env             — your credentials (not committed)
  .env.example     — template for .env
  package.json     — declares dotenv dependency
  README.md        — this file
```

