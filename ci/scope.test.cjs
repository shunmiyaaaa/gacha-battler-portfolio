const { test } = require("node:test");
const assert = require("node:assert/strict");
const { scope, compare } = require("./scope.cjs");
const head = "a".repeat(40), base = "b".repeat(40);
const context = { eventName: "push", sha: head, payload: { before: "c".repeat(40) } };
const file = filename => ({ status: "modified", filename });
const art = file("game/home-art/stars.webp");
function api(files, status = "ahead") {
  return { rest: {
    actions: { listWorkflowRuns: async () => ({ data: { workflow_runs: [{ head_sha: base }] } }) },
    repos: { compareCommitsWithBasehead: async ({ basehead }) => {
      assert.equal(basehead, base + "..." + head);
      return { data: { files, status } };
    } }
  } };
}

test("main compares against successful CI, not a cancelled parent", async () => {
  assert.deepEqual(await scope(api([file("README.md")]), context), { game: "docs", terraform: false });
  assert.deepEqual(await scope(api([art]), context), { game: "home", terraform: false });
  for (const path of ["game/app.tsx", "game/server/index.ts", "game/package-lock.json", "game/style.css"]) {
    assert.equal((await scope(api([art, file(path)]), context)).game, "full");
  }
  const move = { status: "renamed", filename: "docs/test.md", previous_filename: "infra/main.tf" };
  assert.deepEqual(await scope(api([move]), context), { game: "full", terraform: true });
});

test("restrict home CSS to complete colour-only patches", async () => {
  const css = { ...file("game/cpu-records.css"), additions: 1, deletions: 1,
    patch: "@@ -1 +1 @@\n- color: #112233;\n+ color: #112234;" };
  assert.equal((await scope(api([css]), context)).game, "home");
  for (const change of [{ patch: undefined }, { additions: 2 }, { status: "removed" },
    { patch: css.patch + " display: none;" }, { patch: css.patch.replace("color:", "background-color:") }]) {
    assert.equal((await scope(api([{ ...css, ...change }]), context)).game, "full");
  }
});

test("incomplete comparisons, dispatch and divergent main require all checks", async () => {
  for (const github of [{}, api([]), api(Array(300).fill(art)), api([art], "diverged"), api([{}])]) {
    assert.deepEqual(await scope(github, context), { game: "full", terraform: true });
  }
  assert.equal(await compare(api([art]), {}, "invalid", head), null);
  assert.deepEqual(await scope(api([art]), { ...context, eventName: "workflow_dispatch" }),
    { game: "full", terraform: true });
});
