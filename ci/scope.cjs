const sha = /^[a-f0-9]{40}$/;
const full = { game: "full", terraform: true };
const docs = path => /^(README\.md|docs\/.+\.md)$/.test(path);
const infra = path => /^(infra\/|\.github\/|game\/Dockerfile$|game\/\.dockerignore$|compose\.yaml$)/.test(path);

// GitHub's comparison API returns at most 300 paths, including on the first page.
async function compare(github, repo, base, head, pr = false) {
  if (!sha.test(base) || !sha.test(head)) return null;
  if (base === head) return [];
  const { data } = await github.rest.repos.compareCommitsWithBasehead({
    ...repo, basehead: `${base}...${head}`, per_page: 1
  });
  if (data.status !== "ahead" && !(pr && data.status === "diverged")) return null;
  if (!Array.isArray(data.files) || !data.files.length || data.files.length >= 300) return null;
  if (data.files.some(f => !f || typeof f.filename !== "string" || !f.filename ||
      !["added", "modified", "removed", "renamed"].includes(f.status) ||
      (f.status === "renamed" && !f.previous_filename))) return null;
  return data.files;
}

function cosmetic(file) {
  if (file.status !== "modified" || file.previous_filename) return false;
  if (/^game\/home-art\/[a-z-]+\.webp$/.test(file.filename)) return true;
  // Only literal colour substitutions. No selectors, layout, URLs or missing patches.
  if (!/^game\/(cpu-records|home-announcements)\.css$/.test(file.filename) || !file.patch) return false;
  const lines = file.patch.split("\n").filter(line => /^[+-]/.test(line));
  if (!file.additions || file.additions !== file.deletions || lines.length !== 2 * file.additions) return false;
  const normalized = [];
  for (const line of lines) {
    const match = line.match(/^([+-])\s*(color|background-color|border-color):\s*#[a-fA-F0-9]{6};\s*$/);
    if (!match) return false;
    if (match[1] === "-") normalized.push(match[2]);
    else if (normalized.shift() !== match[2]) return false;
  }
  return normalized.length === 0;
}

async function scope(github, context) {
  try {
    const pr = context.payload.pull_request;
    let base = pr?.base.sha;
    if (context.eventName === "push") {
      const { data } = await github.rest.actions.listWorkflowRuns({ ...context.repo,
        workflow_id: "ci.yml", branch: "main", event: "push", status: "success", per_page: 10 });
      base = data.workflow_runs.find(run => run.head_sha !== context.sha)?.head_sha;
    } else if (!pr) return full;
    const files = await compare(github, context.repo, base, pr?.head.sha ?? context.sha, !!pr);
    if (!files?.length) return full;
    const paths = files.flatMap(f => [f.filename, f.previous_filename].filter(Boolean));
    const changed = files.filter(f => !docs(f.filename) || (f.previous_filename && !docs(f.previous_filename)));
    // A PR head is not the test merge commit. Keep full review checks.
    const game = pr ? "full" : !changed.length ? "docs" : changed.every(cosmetic) ? "home" : "full";
    return { game, terraform: paths.some(infra) };
  } catch {
    return full;
  }
}

module.exports = { compare, scope };
