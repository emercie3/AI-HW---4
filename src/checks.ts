import type { Article, ClaimReview, S } from "./state.js";
export function render(a: Article) {
  return [
    "# " + a.title,
    ...a.sections.flatMap((x) => ["## " + x.heading, ...x.paragraphs]),
  ].join("\n\n");
}
const marker = /\[(S[1-9]\d*)\]/g;
export function validate(s: S, md: string, reviews: ClaimReview[]) {
  const errors: string[] = [];
  const ids = new Set<string>();
  const corpus = new Set(s.researchCorpus.map((x) => x.id));
  const lines = md.split("\n\n");
  const headings = lines
    .filter((x) => x.startsWith("## "))
    .map((x) => x.slice(3));
  if (
    JSON.stringify(headings) !==
      JSON.stringify(s.outline.map((x) => x.heading)) ||
    headings.includes("Sources")
  )
    errors.push("Restore outline headings");
  const words = md
    .replace(marker, "")
    .split(/\s+/)
    .filter((w) => /\p{L}|\d/u.test(w)).length;
  if (Math.abs(words - s.targetWords) > s.targetWords * 0.25)
    errors.push("Adjust length: " + words);
  const body = lines.filter((x) => !x.startsWith("#"));
  if (
    /[\[\]<>\n#]|https?:/i.test(
      lines.map((x) => x.replace(/^#{1,2} /, "").replace(marker, "")).join(" "),
    ) ||
    lines.some((x) => x.startsWith("#") && x.includes("["))
  )
    errors.push("Use plain text with valid citations only");
  for (const line of body) {
    const cited = [...line.matchAll(marker)].map((m) => m[1]);
    cited.forEach((id) => ids.add(id));
    const checks = reviews.filter((r) => r.claim === line);
    if (
      !/\[S\d+\][.!?]?$/.test(line) ||
      !checks.length ||
      cited.some(
        (id) =>
          !corpus.has(id) || !checks.some((r) => r.sourceIds.includes(id)),
      )
    )
      errors.push("Check citations: " + line);
  }
  for (const r of reviews) {
    if (
      r.verdict !== "SUPPORTED" ||
      !r.sourceIds.length ||
      r.sourceIds.some(
        (id) => !corpus.has(id) || !r.claim.includes("[" + id + "]"),
      ) ||
      !body.includes(r.claim)
    )
      errors.push([r.claim, r.reason, r.fix].join(" — "));
  }
  if (!ids.size) errors.push("Missing evidence");
  const sources = s.researchCorpus
    .filter((x) => ids.has(x.id))
    .map(
      (x) =>
        "- [" +
        x.id +
        "] " +
        x.title.replace(/[\r\n<>\[\]]/g, " ") +
        " — <" +
        x.url +
        ">",
    );
  return {
    errors,
    markdown: md + "\n\n## Sources\n\n" + sources.join("\n") + "\n",
  };
}
