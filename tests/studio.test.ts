import { it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, existsSync, cpSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { validate } from "../src/checks.js";
import { SeoMetadata } from "../src/state.js";
function run(mode: string) {
  const cwd = mkdtempSync(tmpdir() + "/studio-");
  cpSync(resolve("prompts"), cwd + "/prompts", { recursive: true });
  const read = (path: string) => readFileSync(cwd + "/" + path, "utf8");
  function cli(...args: string[]) {
    return spawnSync(
      process.execPath,
      [
        "--import",
        import.meta.resolve("tsx"),
        "--import",
        new URL("./mock.mjs", import.meta.url).href,
        resolve("src/cli.ts"),
        ...args,
      ],
      {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          OPENAI_API_KEY: "fake",
          LANGSMITH_API_KEY: "fake",
          LANGSMITH_TRACING: String(mode === "repair"),
          SCENARIO: mode,
        },
      },
    );
  }
  const result = cli("run", "--topic", "Projekt", "--words", "100");
  const id = result.stdout.match(/runId ([\da-f-]+)/)?.[1]!;
  const inspect = () => JSON.parse(cli("inspect", "--run-id", id).stdout);
  return {
    read,
    result,
    inspect,
    id,
    output: () => existsSync(cwd + "/output"),
    resume: (flag: string) => cli("resume", "--run-id", id, flag),
  };
}
it("repairs, pauses, restores in another process and exports", () => {
  const r = run("repair");
  expect(r.result.status, r.result.stderr).toBe(0);
  const s = r.inspect();
  expect(s).toMatchObject({
    status: "PAUSED",
    draftVersion: 2,
    revisionCount: 1,
    next: ["approval_gate"],
    topic: "Projekt",
  });
  expect(r.read("calls")).toContain(
    "writer\nfact_checker\nwriter\nfact_checker\neditor\nfact_checker\nseo",
  );
  expect(r.output()).toBe(false);
  expect(
    validate(s, s.editedMarkdown.replace("S1", "S9"), s.factCheckReport).errors
      .length,
  ).toBeGreaterThan(0);
  expect(
    SeoMetadata.safeParse({ ...s.seoMetadata, slug: "Bad slug" }).success,
  ).toBe(false);
  expect(r.resume("--approve").status).toBe(0);
  const path = "output/" + r.id;
  expect(r.read(path + "/post.md")).toBe(s.finalMarkdown);
  expect(s.finalMarkdown).toContain(
    "## Sources\n\n- [S1] one — <https://one.example/>",
  );
  expect(s.finalMarkdown).not.toContain("two.example");
  expect(JSON.parse(r.read(path + "/seo.json"))).toEqual(s.seoMetadata);
  expect(r.inspect().status).toBe("PUBLISHED");
  const events = r
    .read("events")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  expect(events.map((e) => e[0])).toEqual(
    expect.arrayContaining([
      "researcher",
      "OpenAI web_search",
      "OpenAI writer",
      "approval_gate",
      "Resume",
      "artifact_writer",
    ]),
  );
  expect(new Set(events.map((e) => e[1])).size).toBe(1);
}, 20000);
it("rejects without export", () => {
  const r = run("reject");
  expect(r.resume("--reject").status).toBe(0);
  expect(r.inspect().status).toBe("REJECTED");
  expect(r.output()).toBe(false);
});
it.each(["limit", "edit", "empty", "seo", "error", "invalid"])(
  "%s stops safely",
  (mode) => {
    const r = run(mode);
    const s = r.inspect();
    expect(s.status).toBe(
      ["error", "invalid"].includes(mode) ? "FAILED" : "NEEDS_REVIEW",
    );
    if (["limit", "edit"].includes(mode)) expect(s.revisionCount).toBe(2);
    expect(r.output()).toBe(false);
  },
);
it("collects a second publisher after one retry", () => {
  const r = run("retry");
  const s = r.inspect();
  expect(s.status).toBe("PAUSED");
  expect(s.researchCorpus.map((x: { id: string }) => x.id)).toEqual([
    "S1",
    "S2",
  ]);
  expect(r.read("calls")).toMatch(/^search\nsearch\noutliner/);
});
it("stops after three searches when the publisher repeats", () => {
  const r = run("single");
  expect(r.inspect().status).toBe("NEEDS_REVIEW");
  expect(r.read("calls")).toBe("search\n".repeat(3));
});
