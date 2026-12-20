import { appendFileSync, readFileSync } from "node:fs";
import { COMMENT_MARKER, compare, jsonReport, markdownReport } from "@ghostdiff/core";

function input(name: string, fallback?: string): string | undefined {
  return process.env[`INPUT_${name.toUpperCase().replace(/-/g, "_")}`] || fallback;
}

function log(msg: string) {
  process.stderr.write(`${msg}\n`);
}

function setOutput(name: string, value: string) {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${name}<<GHEOF\n${value}\nGHEOF\n`);
}

async function ghApi(path: string, options: RequestInit = {}): Promise<Response> {
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const token = input("token", process.env.GITHUB_TOKEN);
  return fetch(`${api}${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...options.headers,
    },
  });
}

interface Comment {
  id: number;
  body?: string;
}

async function findComment(repo: string, prNumber: number): Promise<Comment | undefined> {
  let page = 1;
  while (page <= 10) {
    const res = await ghApi(`/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`);
    if (!res.ok) break;
    const comments = (await res.json()) as Comment[];
    if (comments.length === 0) break;
    const found = comments.find((c) => c.body?.includes(COMMENT_MARKER));
    if (found) return found;
    page++;
  }
  return undefined;
}

async function upsertComment(repo: string, prNumber: number, body: string) {
  const existing = await findComment(repo, prNumber);
  if (existing) {
    await ghApi(`/repos/${repo}/issues/comments/${existing.id}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    });
    log("Updated existing Ghostdiff comment.");
  } else {
    await ghApi(`/repos/${repo}/issues/${prNumber}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    log("Posted Ghostdiff comment.");
  }
}

async function writeSummary(markdown: string) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${markdown}\n`);
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!repo || !eventPath) {
    log("::error::This action must run in a GitHub Actions environment.");
    process.exitCode = 1;
    return;
  }

  const event = JSON.parse(readFileSync(eventPath, "utf8"));
  const prNumber: number | undefined = event.pull_request?.number ?? event.number;
  const baseRef = input("base-ref") ?? event.pull_request?.base?.ref ?? "main";
  const command = input("test-command") ?? "npm test";
  const doInstall = input("install") !== "false";
  const token = input("token", process.env.GITHUB_TOKEN);

  log(`Ghostdiff: comparing ${baseRef} → HEAD`);
  log(`Command: ${command}`);

  try {
    const result = await compare({
      baseRef,
      command,
      install: doInstall,
      onProgress: log,
    });

    const md = markdownReport(result);
    const json = jsonReport(result, "0.1.0");

    const hasChanges =
      result.diff.added.length > 0 ||
      result.diff.removed.length > 0 ||
      result.newDeps.length > 0 ||
      result.untested.length > 0 ||
      result.weakenedTests.length > 0 ||
      result.madeUpApis.length > 0;

    setOutput("has-changes", String(hasChanges));
    setOutput("json", JSON.stringify(json));

    await writeSummary(md);

    if (prNumber && token) {
      await upsertComment(repo, prNumber, md);
    } else {
      log("No PR number or token: skipping comment.");
      process.stdout.write(`${md}\n`);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log(`::error::Ghostdiff failed: ${msg}`);
    process.exitCode = 1;
  }
}

main();
