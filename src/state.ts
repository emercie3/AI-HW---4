import { z } from "zod";
import { Annotation as A } from "@langchain/langgraph";
const str = z.string().trim().min(1);
export const Input = z.object({
  runId: z.uuid(),
  topic: str.max(300),
  audience: str.max(200),
  language: str.max(40),
  targetWords: z.coerce.number().int().min(100).max(2000),
});
export const Source = z.object({
  id: str.regex(/^S[1-9]\d*$/),
  title: str,
  url: z.httpUrl(),
  publisher: str,
  date: str.nullable(),
  notes: str,
});
export const OutlineSection = z.object({
  heading: str,
  claims: z.array(str).min(1),
});
export const Outline = z.object({ sections: z.array(OutlineSection).min(2) });
export const Article = z.object({
  title: str,
  sections: z
    .array(
      z.object({
        heading: str,
        paragraphs: z.array(str.regex(/^[^#\r\n][^\r\n]*$/)).min(1),
      }),
    )
    .min(2),
});
export const ClaimReview = z.object({
  claim: str,
  verdict: z.enum(["SUPPORTED", "UNSUPPORTED", "CONTRADICTED"]),
  sourceIds: z.array(str),
  reason: str,
  fix: z.string(),
});
export const FactCheckReport = z.object({
  reviews: z.array(ClaimReview).min(1),
});
export const SeoMetadata = z.object({
  title: str,
  description: str,
  keywords: z.array(str).min(1),
  tags: z.array(str).min(1),
  slug: str.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
});
export type Source = z.infer<typeof Source>;
export type OutlineSection = z.infer<typeof OutlineSection>;
export type ClaimReview = z.infer<typeof ClaimReview>;
export type FactCheckReport = z.infer<typeof FactCheckReport>;
export type SeoMetadata = z.infer<typeof SeoMetadata>;
export type Article = z.infer<typeof Article>;
export type Brief = z.infer<typeof Input>;
export const State = A.Root({
  runId: A<string>(),
  topic: A<string>(),
  audience: A<string>(),
  language: A<string>(),
  targetWords: A<number>(),
  researchCorpus: A<Source[]>(),
  outline: A<OutlineSection[]>(),
  draftSections: A<Article["sections"]>(),
  draftMarkdown: A<string>(),
  draftVersion: A<number>(),
  factCheckReport: A<ClaimReview[]>(),
  reviewNotes: A<string[]>(),
  revisionCount: A<number>(),
  maxRevisions: A<number>(),
  editedMarkdown: A<string>(),
  seoMetadata: A<SeoMetadata>(),
  finalMarkdown: A<string>(),
  approvalStatus: A<"PENDING" | "APPROVED" | "REJECTED">(),
  status: A<
    "RUNNING" | "NEEDS_REVIEW" | "PAUSED" | "REJECTED" | "PUBLISHED" | "FAILED"
  >(),
  errors: A<string[]>(),
});
export type S = typeof State.State;
