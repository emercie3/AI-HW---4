import { DatabaseSync } from "node:sqlite";
import { serialize, deserialize } from "node:v8";
import { MemorySaver } from "@langchain/langgraph";
import { mkdirSync, writeFileSync, renameSync, mkdtempSync } from "node:fs";
import { join } from "node:path";
import type { S } from "./state.js";
// One database per thread. Commit both channel bytes and pending interrupt writes.
export class SQLiteSaver extends MemorySaver {
  db: DatabaseSync;
  constructor(dir: string) {
    super();
    mkdirSync(dir, { recursive: true });
    this.db = new DatabaseSync(join(dir, "state.sqlite"));
    this.db.exec(
      "CREATE TABLE IF NOT EXISTS snapshot(id INTEGER PRIMARY KEY, data BLOB)",
    );
    const row = this.db.prepare("SELECT data FROM snapshot WHERE id=1").get();
    if (row) [this.storage, this.writes] = deserialize(row.data as Uint8Array);
  }
  private save() {
    this.db
      .prepare("INSERT OR REPLACE INTO snapshot VALUES(1,?)")
      .run(serialize([this.storage, this.writes]));
  }
  override async put(...args: Parameters<MemorySaver["put"]>) {
    const result = await super.put(...args);
    this.save();
    return result;
  }
  override async putWrites(...args: Parameters<MemorySaver["putWrites"]>) {
    await super.putWrites(...args);
    this.save();
  }
  override async deleteThread(id: string) {
    await super.deleteThread(id);
    this.save();
  }
}
export function publish(s: S, root: string) {
  mkdirSync(root, { recursive: true });
  const tmp = mkdtempSync(join(root, ".pending-"));
  writeFileSync(join(tmp, "post.md"), s.finalMarkdown);
  writeFileSync(join(tmp, "seo.json"), JSON.stringify(s.seoMetadata, null, 2));
  writeFileSync(
    join(tmp, "run.json"),
    JSON.stringify(
      {
        runId: s.runId,
        status: "PUBLISHED",
        revisionCount: s.revisionCount,
        sources: s.researchCorpus,
      },
      null,
      2,
    ),
  );
  renameSync(tmp, join(root, s.runId));
}
