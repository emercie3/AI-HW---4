import { StateGraph, START, END, interrupt } from "@langchain/langgraph";
import { z } from "zod";
import {
  Article,
  Outline,
  State,
  Source,
  FactCheckReport,
  SeoMetadata,
  type S,
} from "./state.js";
import { gateway, type Gateway } from "./client.js";
import { render, validate } from "./checks.js";
import { publish, SQLiteSaver } from "./storage.js";
const brief = (s: S) => ({
  runId: s.runId,
  topic: s.topic,
  audience: s.audience,
  language: s.language,
  targetWords: s.targetWords,
});
export function studio(
  saver: SQLiteSaver,
  api: Gateway = gateway,
  output = "output",
) {
  const ask = async <T extends z.ZodType>(
    role: string,
    data: unknown,
    schema: T,
  ) => schema.parse(await api.ask(role, data, schema));
  const check = async (s: S, markdown: string) => {
    const { reviews } = await ask(
      "fact_checker",
      { markdown, sources: s.researchCorpus },
      FactCheckReport,
    );
    return { ...validate(s, markdown, reviews), reviews };
  };
  const route = (s: S) =>
    s.reviewNotes.length === 0
      ? "PASS"
      : s.revisionCount < s.maxRevisions
        ? "REVISION_REQUIRED"
        : "NEEDS_REVIEW";
  return new StateGraph(State)
    .addNode("researcher", async (s: S) => {
      const researchCorpus = z.array(Source).parse(await api.search(brief(s)));
      const ok =
        new Set(researchCorpus.map((x) => new URL(x.url).hostname)).size >= 2 &&
        researchCorpus.every((x, i) => x.id === "S" + (i + 1));
      return {
        researchCorpus,
        reviewNotes: ok ? [] : ["Nedostatek nezávislých zdrojů."],
      };
    })
    .addNode("outliner", async (s: S) => ({
      outline: (
        await ask(
          "outliner",
          { ...brief(s), sources: s.researchCorpus },
          Outline,
        )
      ).sections,
    }))
    .addNode("writer", async (s: S) => {
      const a = await ask(
        "writer",
        {
          ...brief(s),
          sources: s.researchCorpus,
          outline: s.outline,
          previous: s.editedMarkdown || s.draftMarkdown,
          feedback: s.reviewNotes,
        },
        Article,
      );
      return {
        draftSections: a.sections,
        draftMarkdown: render(a),
        draftVersion: s.draftVersion + 1,
        revisionCount: s.draftVersion,
        editedMarkdown: "",
        reviewNotes: [],
        factCheckReport: [],
      };
    })
    .addNode("fact_checker", async (s: S) => {
      const r = await check(s, s.draftMarkdown);
      return { factCheckReport: r.reviews, reviewNotes: r.errors };
    })
    .addNode("editor", async (s: S) => {
      const editedMarkdown = render(
        await ask(
          "editor",
          { ...brief(s), markdown: s.draftMarkdown },
          Article,
        ),
      );
      const { reviews } = await ask(
        "fact_checker",
        { markdown: editedMarkdown, sources: s.researchCorpus },
        FactCheckReport,
      );
      return { editedMarkdown, factCheckReport: reviews };
    })
    .addNode("final_validator", (s: S) => {
      const r = validate(s, s.editedMarkdown, s.factCheckReport);
      return {
        reviewNotes: r.errors,
        finalMarkdown: r.errors.length ? "" : r.markdown,
      };
    })
    .addNode("seo", async (s: S) => {
      const markdown = s.editedMarkdown;
      const seoMetadata = await ask(
        "seo",
        { markdown, language: s.language },
        SeoMetadata,
      );
      const audit = await ask(
        "fact_checker",
        { markdown, seoMetadata, task: "SEO" },
        z.object({ supported: z.boolean(), reason: z.string().min(1) }),
      );
      return {
        seoMetadata,
        reviewNotes: audit.supported ? [] : [audit.reason],
      };
    })
    .addNode("ready", () => ({
      status: "PAUSED" as const,
      approvalStatus: "PENDING" as const,
    }))
    .addNode("approval_gate", (s: S) => {
      const approved = z
        .boolean()
        .parse(
          interrupt({
            runId: s.runId,
            article: s.finalMarkdown,
            seo: s.seoMetadata,
          }),
        );
      return approved
        ? { approvalStatus: "APPROVED" as const, status: "RUNNING" as const }
        : { approvalStatus: "REJECTED" as const, status: "REJECTED" as const };
    })
    .addNode("artifact_writer", (s: S) => {
      if (s.approvalStatus !== "APPROVED") throw Error();
      publish(s, output);
      return { status: "PUBLISHED" as const };
    })
    .addNode("NEEDS_REVIEW", () => ({ status: "NEEDS_REVIEW" as const }))
    .addEdge(START, "researcher")
    .addConditionalEdges(
      "researcher",
      (s) => (s.reviewNotes.length ? "NEEDS_REVIEW" : "outliner"),
      ["NEEDS_REVIEW", "outliner"],
    )
    .addEdge("outliner", "writer")
    .addEdge("writer", "fact_checker")
    .addConditionalEdges("fact_checker", route, {
      PASS: "editor",
      REVISION_REQUIRED: "writer",
      NEEDS_REVIEW: "NEEDS_REVIEW",
    })
    .addEdge("editor", "final_validator")
    .addConditionalEdges("final_validator", route, {
      PASS: "seo",
      REVISION_REQUIRED: "writer",
      NEEDS_REVIEW: "NEEDS_REVIEW",
    })
    .addConditionalEdges(
      "seo",
      (s) => (s.reviewNotes.length ? "NEEDS_REVIEW" : "ready"),
      ["NEEDS_REVIEW", "ready"],
    )
    .addEdge("ready", "approval_gate")
    .addConditionalEdges(
      "approval_gate",
      (s) => (s.approvalStatus === "APPROVED" ? "artifact_writer" : END),
      ["artifact_writer", END],
    )
    .addEdge("artifact_writer", END)
    .addEdge("NEEDS_REVIEW", END)
    .compile({ checkpointer: saver });
}
