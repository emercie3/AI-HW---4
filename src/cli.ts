import "dotenv/config";
import { parseArgs } from "node:util";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmdirSync,
} from "node:fs";
import { z } from "zod";
import { Command } from "@langchain/langgraph";
import { traceable, getCurrentRunTree, ROOT } from "langsmith/traceable";
import { RunTree } from "langsmith/run_trees";
import { Client } from "langsmith";
import { studio } from "./graph.js";
import { Input } from "./state.js";
import { SQLiteSaver } from "./storage.js";

async function main() {
  const { positionals, values: v } = parseArgs({
    allowPositionals: true,
    options: {
      topic: { type: "string" },
      audience: { type: "string" },
      language: { type: "string" },
      words: { type: "string" },
      "run-id": { type: "string" },
      approve: { type: "boolean" },
      reject: { type: "boolean" },
    },
  });
  const [action] = z
    .tuple([z.enum(["run", "inspect", "resume"])])
    .parse(positionals);
  const runId = action === "run" ? randomUUID() : z.uuid().parse(v["run-id"]);
  const dir = ".studio/" + runId;
  const brief =
    action === "run"
      ? Input.parse({
          runId,
          topic: v.topic,
          audience: v.audience ?? "široká veřejnost",
          language: v.language ?? "čeština",
          targetWords: v.words ?? 900,
        })
      : null;
  if (!brief && !existsSync(dir + "/state.sqlite")) throw Error();
  if (action === "resume" && !!v.approve === !!v.reject) throw Error();
  const saver = new SQLiteSaver(dir);
  const graph = studio(saver);
  const config = {
    configurable: { thread_id: runId },
    metadata: { runId },
    recursionLimit: 35,
  };
  const headers = dir + "/trace.json";
  const failure = dir + "/failure.json";
  const lock = dir + "/busy";
  let locked = false;
  try {
    const snapshot = await graph.getState(config);
    if (action === "inspect") {
      console.log(
        JSON.stringify(
          {
            ...snapshot.values,
            ...(existsSync(failure)
              ? JSON.parse(readFileSync(failure, "utf8"))
              : {}),
            next: snapshot.next,
          },
          null,
          2,
        ),
      );
      return;
    }
    if (
      !brief &&
      (!snapshot.next.includes("approval_gate") ||
        snapshot.values.status !== "PAUSED")
    )
      throw Error();
    const tracing = process.env.LANGSMITH_TRACING === "true";
    if (
      (brief && !process.env.OPENAI_API_KEY) ||
      (tracing && !process.env.LANGSMITH_API_KEY)
    )
      throw Error();
    mkdirSync(lock);
    locked = true;
    console.log("runId", runId);
    const client = tracing ? new Client() : undefined;
    try {
      const parent =
        tracing && !brief && existsSync(headers)
          ? RunTree.fromHeaders(JSON.parse(readFileSync(headers, "utf8")))
          : undefined;
      const invoke = traceable(
        async (_id: string) => {
          if (tracing && brief)
            writeFileSync(
              headers,
              JSON.stringify(getCurrentRunTree().toHeaders()),
            );
          const result = await graph.invoke(
            brief
              ? {
                  ...brief,
                  status: "RUNNING",
                  revisionCount: 0,
                  draftVersion: 0,
                  maxRevisions: 2,
                  errors: [],
                }
              : new Command({ resume: !!v.approve }),
            config,
          );
          return {
            runId,
            status: result.status,
            revisionCount: result.revisionCount,
            reviewNotes: result.reviewNotes,
          };
        },
        {
          name: brief ? "Content Studio" : "Resume",
          client,
          tracingEnabled: tracing,
          metadata: { runId },
        },
      );
      console.log(JSON.stringify(await invoke(parent ?? ROOT, runId)));
    } catch {
      writeFileSync(
        failure,
        JSON.stringify({
          status: "FAILED",
          errors: ["Selhalo API, validace nebo úložiště."],
        }),
      );
      throw Error();
    } finally {
      await client?.awaitPendingTraceBatches();
    }
  } finally {
    saver.db.close();
    if (locked) rmdirSync(lock);
  }
}
main().catch(() => {
  console.error(
    "Chyba běhu. Zkontrolujte argumenty, klíče, stav běhu a dostupnost API.",
  );
  process.exitCode = 1;
});
