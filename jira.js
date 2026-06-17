#!/usr/bin/env node

require("dotenv").config({ path: require("path").join(__dirname, ".env") });

const https = require("https");
const fs = require("fs");
const path = require("path");

const JIRA_DOMAIN = process.env.JIRA_DOMAIN;
const JIRA_EMAIL = process.env.JIRA_EMAIL;
const JIRA_API_TOKEN = process.env.JIRA_API_TOKEN;

if (!JIRA_DOMAIN || !JIRA_EMAIL || !JIRA_API_TOKEN) {
  console.error("❌ Missing credentials. Check your .env file.");
  console.error("   Required: JIRA_DOMAIN, JIRA_EMAIL, JIRA_API_TOKEN");
  process.exit(1);
}

const issueKey = process.argv[2];
if (!issueKey) {
  console.error("❌ Usage: node jira.js <ISSUE-KEY>   e.g. node jira.js PROJ-123");
  process.exit(1);
}

const hostname = JIRA_DOMAIN.replace(/^https?:\/\//, "");
const auth = Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString("base64");

function jiraGet(path) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname,
      path,
      method: "GET",
      headers: { Authorization: `Basic ${auth}`, Accept: "application/json" },
    };
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error("Failed to parse response: " + data)); }
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function fetchUrl(urlOrPath, useAuth, dest) {
  return new Promise((resolve, reject) => {
    let reqUrl;
    if (urlOrPath.startsWith("http")) {
      reqUrl = new URL(urlOrPath);
    } else {
      reqUrl = new URL(`https://${hostname}${urlOrPath}`);
    }
    const options = {
      hostname: reqUrl.hostname,
      path: reqUrl.pathname + reqUrl.search,
      method: "GET",
      headers: useAuth ? { Authorization: `Basic ${auth}` } : {},
    };
    const req = https.request(options, (res) => {
      // Follow redirects — strip auth when leaving Jira domain (e.g. to S3/CDN)
      if (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303 || res.statusCode === 307 || res.statusCode === 308) {
        const location = res.headers.location;
        if (!location) return reject(new Error("Redirect with no Location header"));
        res.resume(); // discard body
        const isSameDomain = location.includes(hostname);
        return fetchUrl(location, isSameDomain, dest).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} for ${reqUrl.href}`));
      }
      const fileStream = fs.createWriteStream(dest);
      res.pipe(fileStream);
      fileStream.on("finish", () => { fileStream.close(); resolve(dest); });
      fileStream.on("error", reject);
    });
    req.on("error", reject);
    req.end();
  });
}

function downloadImage(attachmentId, filename, destFolder) {
  const dest = path.join(destFolder, filename);
  return fetchUrl(`/rest/api/3/attachment/content/${attachmentId}`, true, dest);
}

// Collect media nodes from ADF for later download
const mediaNodes = [];

function extractText(adfNode, depth = 0) {
  if (!adfNode) return "";
  if (typeof adfNode === "string") return adfNode;
  if (adfNode.type === "text") return adfNode.text || "";
  if (adfNode.type === "hardBreak") return "\n";

  if (adfNode.type === "paragraph") {
    const text = (adfNode.content || []).map(n => extractText(n, depth)).join("");
    return text + "\n";
  }
  if (adfNode.type === "heading") {
    const level = "#".repeat(adfNode.attrs?.level || 1);
    return level + " " + (adfNode.content || []).map(n => extractText(n, depth)).join("") + "\n";
  }
  if (adfNode.type === "bulletList" || adfNode.type === "orderedList") {
    return (adfNode.content || []).map((item, i) => {
      const prefix = adfNode.type === "orderedList" ? `${i + 1}. ` : "• ";
      return prefix + (item.content || []).map(n => extractText(n, depth)).join("").trim();
    }).join("\n") + "\n";
  }
  if (adfNode.type === "codeBlock") {
    return "```\n" + (adfNode.content || []).map(n => extractText(n, depth)).join("") + "```\n";
  }
  if (adfNode.type === "blockquote") {
    return (adfNode.content || []).map(n => extractText(n, depth)).join("").split("\n").map(l => "> " + l).join("\n") + "\n";
  }
  if (adfNode.type === "rule") return "\n---\n";
  if (adfNode.type === "table") {
    return (adfNode.content || []).map(n => extractText(n, depth)).join("") + "\n";
  }
  if (adfNode.type === "tableRow") {
    const cells = (adfNode.content || []).map(n => extractText(n, depth).replace(/\n/g, " ").trim());
    return "| " + cells.join(" | ") + " |\n";
  }
  if (adfNode.type === "tableCell" || adfNode.type === "tableHeader") {
    return (adfNode.content || []).map(n => extractText(n, depth)).join("");
  }

  // Media / images
  if (adfNode.type === "mediaSingle" || adfNode.type === "media") {
    const attrs = adfNode.attrs || {};
    const id = attrs.id || attrs.mediaId || null;
    const mimeType = attrs.mimeType || "";
    const name = attrs.__fileName || attrs.alt || (id ? `image-${mediaNodes.length + 1}` : "unknown");

    if (id && (mimeType.startsWith("image/") || !mimeType)) {
      const ext = mimeType ? "." + mimeType.split("/")[1] : path.extname(name) || ".png";
      const safeFilename = name.replace(/[^a-zA-Z0-9._-]/g, "_") + (name.includes(".") ? "" : ext);
      const placeholder = `[IMAGE: ${safeFilename}]`;
      mediaNodes.push({ id, filename: safeFilename, placeholder });
      return placeholder + "\n";
    }
    if (mimeType && !mimeType.startsWith("image/")) {
      return `[ATTACHMENT: ${name}]\n`;
    }
    return "";
  }

  // Inline images / emoji
  if (adfNode.type === "inlineCard") {
    return `[LINK: ${adfNode.attrs?.url || ""}]`;
  }
  if (adfNode.type === "emoji") {
    return adfNode.attrs?.text || adfNode.attrs?.shortName || "";
  }
  if (adfNode.type === "mention") {
    return `@${adfNode.attrs?.text || adfNode.attrs?.id || "someone"}`;
  }

  if (adfNode.content) return adfNode.content.map(n => extractText(n, depth)).join("");
  return "";
}

async function main() {
  console.log(`\n🔍 Fetching ${issueKey}...\n`);

  const [issue, commentsData] = await Promise.all([
    jiraGet(`/rest/api/3/issue/${issueKey}`),
    jiraGet(`/rest/api/3/issue/${issueKey}/comment?maxResults=50&orderBy=created`),
  ]);

  const f = issue.fields;
  const lines = [];

  lines.push(`${"=".repeat(60)}`);
  lines.push(`JIRA ISSUE: ${issueKey}`);
  lines.push(`${"=".repeat(60)}`);
  lines.push(`Title:       ${f.summary}`);
  lines.push(`Status:      ${f.status?.name}`);
  lines.push(`Type:        ${f.issuetype?.name}`);
  lines.push(`Priority:    ${f.priority?.name || "None"}`);
  lines.push(`Assignee:    ${f.assignee?.displayName || "Unassigned"}`);
  lines.push(`Reporter:    ${f.reporter?.displayName || "Unknown"}`);
  lines.push(`Created:     ${f.created?.slice(0, 10)}`);
  lines.push(`Updated:     ${f.updated?.slice(0, 10)}`);

  if (f.labels?.length)      lines.push(`Labels:      ${f.labels.join(", ")}`);
  if (f.components?.length)  lines.push(`Components:  ${f.components.map((c) => c.name).join(", ")}`);
  if (f.fixVersions?.length) lines.push(`Fix Version: ${f.fixVersions.map((v) => v.name).join(", ")}`);

  lines.push(`\n${"─".repeat(60)}`);
  lines.push(`DESCRIPTION`);
  lines.push(`${"─".repeat(60)}`);
  lines.push(f.description ? extractText(f.description).trim() : "(no description)");

  // Acceptance criteria (common custom field)
  const ac = f.acceptance_criteria || f.customfield_10016;
  if (ac) {
    lines.push(`\n${"─".repeat(60)}`);
    lines.push(`ACCEPTANCE CRITERIA`);
    lines.push(`${"─".repeat(60)}`);
    lines.push(typeof ac === "object" ? extractText(ac).trim() : ac);
  }

  const comments = commentsData.comments || [];
  if (comments.length > 0) {
    lines.push(`\n${"─".repeat(60)}`);
    lines.push(`COMMENTS (${comments.length})`);
    lines.push(`${"─".repeat(60)}`);
    for (const c of comments) {
      lines.push(`\n👤 ${c.author?.displayName} — ${c.created?.slice(0, 10)}`);
      lines.push(extractText(c.body).trim());
    }
  }

  // Attachments list from fields
  const attachments = f.attachment || [];
  const imageAttachments = attachments.filter(a => a.mimeType?.startsWith("image/"));
  if (imageAttachments.length > 0 && mediaNodes.length === 0) {
    // Images exist as attachments but weren't referenced inline — list them
    lines.push(`\n${"─".repeat(60)}`);
    lines.push(`ATTACHMENTS (${imageAttachments.length} images)`);
    lines.push(`${"─".repeat(60)}`);
    for (const att of imageAttachments) {
      mediaNodes.push({ id: att.id, filename: att.filename, placeholder: `[IMAGE: ${att.filename}]` });
      lines.push(`[IMAGE: ${att.filename}]`);
    }
  }

  lines.push(`\n${"=".repeat(60)}\n`);

  // Download images if any
  if (mediaNodes.length > 0) {
    const imgFolder = path.join(process.cwd(), `${issueKey}-images`);
    if (!fs.existsSync(imgFolder)) fs.mkdirSync(imgFolder, { recursive: true });

    console.log(`\n🖼️  Downloading ${mediaNodes.length} image(s) to ./${issueKey}-images/...\n`);
    for (const m of mediaNodes) {
      try {
        const saved = await downloadImage(m.id, m.filename, imgFolder);
        console.log(`   ✅ ${m.filename}`);
      } catch (err) {
        console.warn(`   ⚠️  Could not download ${m.filename}: ${err.message}`);
      }
    }
    lines.push(`📁 Images saved to: ./${issueKey}-images/`);
  }

  const output = lines.join("\n");
  console.log("\n" + output);

  console.log(`\n📋 Writing text to file...`);

  // Writing context to file in cwd
  const outputFile = path.join(process.cwd(), `${issueKey}.txt`);
  fs.writeFileSync(outputFile, output, "utf8");
  console.log(`📄 Context saved to: ${outputFile}`);


  const { exec } = require("child_process");
  const clipCmd = process.platform === "darwin"
    ? `echo ${JSON.stringify(output)} | pbcopy`
    : `echo ${JSON.stringify(output)} | xclip -selection clipboard 2>/dev/null || echo ${JSON.stringify(output)} | xsel --clipboard --input 2>/dev/null`;

  exec(clipCmd, (err) => {
    if (!err) console.log("📋 Text copied to clipboard!");
    if (mediaNodes.length > 0) {
      console.log(`💡 Tip: Attach the images from ./${issueKey}-images/.`);
    }
  });
}

main().catch((err) => {
  console.error("❌ Error:", err.message);
  process.exit(1);
});
