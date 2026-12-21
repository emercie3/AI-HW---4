import { Client } from "langsmith";
import { appendFileSync } from "node:fs";
Client.prototype.createRun = async function (r) {
  appendFileSync("events", JSON.stringify([r.name, r.trace_id, r.id]) + "\n");
};
Client.prototype.updateRun = async () => {};
const mode = process.env.SCENARIO;
let version = 0;
const sentence =
  "Pokus proběhl ve škole za účasti žáků a jejich učitelů. ".repeat(5) + "[S1]";
const sections = ["Úvod", "Závěr"].map((heading) => ({
  heading,
  paragraphs: [sentence],
}));
const article = { title: "Projekt", sections };
globalThis.fetch = async (url, options) => {
  if (!String(url).endsWith("/responses")) throw Error();
  const req = JSON.parse(options.body);
  const role = req.text?.format.name ?? "search";
  appendFileSync("calls", role + "\n");
  if (mode === "error")
    return Response.json({ error: { message: "failure" } }, { status: 400 });
  const data = JSON.parse(req.input);
  let text,
    annotations = [];
  if (role === "search") {
    text = "";
    for (const domain of ["one", "two"]) {
      text += "unknown | " + sentence;
      annotations.push({
        type: "url_citation",
        url: "https://" + domain + ".example/",
        title: domain,
        start_index: text.length,
        end_index: text.length + 3,
      });
      text += "(x)\n";
    }
    if (
      mode === "single" ||
      (mode === "retry" && !req.instructions.includes("one.example"))
    )
      annotations = annotations.slice(0, 1);
    if (mode === "empty") annotations = [];
  } else {
    let value;
    if (role === "outliner")
      value = {
        sections: sections.map(({ heading }) => ({
          heading,
          claims: ["Pokus"],
        })),
      };
    if (role === "writer") {
      version++;
      value = structuredClone(article);
      if (mode === "limit" || (mode === "repair" && version === 1))
        value.sections[0].paragraphs[0] = "Chyba " + sentence;
    }
    if (role === "editor") {
      value = structuredClone(article);
      if (mode === "edit")
        value.sections[0].paragraphs[0] = "Chyba " + sentence;
    }
    if (role === "fact_checker")
      value = data.task
        ? { supported: mode !== "seo", reason: "audit" }
        : {
            reviews: data.markdown
              .split("\n\n")
              .filter((x) => !x.startsWith("#"))
              .map((claim) => ({
                claim,
                verdict: claim.startsWith("Chyba")
                  ? "UNSUPPORTED"
                  : "SUPPORTED",
                reason: "test",
                fix: "remove",
                sourceIds: ["S1"],
              })),
          };
    if (role === "seo")
      value = {
        title: "Projekt",
        description: "Pokus",
        keywords: ["škola"],
        tags: ["test"],
        slug: "skolni-pokus",
      };
    text = JSON.stringify(mode === "invalid" ? {} : value);
  }
  return Response.json({
    id: "resp_test",
    object: "response",
    status: "completed",
    output: [
      ...(role === "search"
        ? [{ type: "web_search_call", status: "completed" }]
        : []),
      {
        type: "message",
        role: "assistant",
        status: "completed",
        content: [{ type: "output_text", text, annotations }],
      },
    ],
  });
};
