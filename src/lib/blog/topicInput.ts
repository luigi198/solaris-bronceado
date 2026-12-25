import { z } from "zod";
import { ValidationError } from "@/lib/errors";

const TITLE_MAX = 200;
const TEXT_MAX = 1_000;

const requiredText = (max: number) => z.string().trim().min(1).max(max);

const topicSchema = z.strictObject({
  number: z.int().positive(),
  title: requiredText(TITLE_MAX),
  keyword: requiredText(TITLE_MAX),
  rationale: requiredText(TEXT_MAX),
  links: z.string().trim().max(TEXT_MAX).default(""),
  plannedFor: z.iso.date().nullable().default(null),
  notes: requiredText(TEXT_MAX).nullable().default(null),
});

const topicListSchema = z.array(topicSchema).min(1);

export type TopicInput = z.infer<typeof topicSchema>;

/** Parses untrusted JSON. Field errors are keyed by position, e.g. "0.title". */
export function parseTopics(raw: unknown): TopicInput[] {
  const result = topicListSchema.safeParse(raw);
  if (result.success) return result.data;
  const errors = result.error.issues.map((issue) => [issue.path.join(".") || "topics", issue.message]);
  throw new ValidationError("Invalid topics", Object.fromEntries(errors));
}
