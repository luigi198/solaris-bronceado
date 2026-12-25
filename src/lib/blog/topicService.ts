import type { Clock } from "@/lib/contracts/auth";
import type { Topic, TopicRepository } from "@/lib/contracts/topics";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isValidSlug } from "./slug";
import { parseTopics } from "./topicInput";

function numbersTaken(numbers: readonly number[]): ValidationError {
  return new ValidationError("Topic number taken", { number: `Números repetidos o ya existentes: ${numbers.join(", ")}.` });
}

/** The blog's topic plan: what to write next, and what was already written. */
export class TopicService {
  constructor(
    private readonly repo: TopicRepository,
    private readonly clock: Clock,
  ) {}

  /** Adds unused topics from untrusted input; stores nothing if any is invalid. O(n). */
  async add(raw: unknown): Promise<number> {
    const inputs = parseTopics(raw);
    await this.assertNumbersFree(inputs.map((t) => t.number));
    const now = new Date(this.clock());
    try {
      await this.repo.insertMany(
        inputs.map((t) => ({ ...t, used: false, postSlug: null, createdAt: now, updatedAt: now })),
      );
    } catch (err) {
      // A concurrent add can still win the unique index.
      if (err instanceof ConflictError) throw numbersTaken(inputs.map((t) => t.number));
      throw err;
    }
    logger.info("blog.topics.added", { count: inputs.length });
    return inputs.length;
  }

  list(): Promise<Topic[]> {
    return this.repo.listAll();
  }

  next(): Promise<Topic | null> {
    return this.repo.findNextUnused();
  }

  async get(number: number): Promise<Topic> {
    const topic = await this.repo.findByNumber(number);
    if (!topic) throw new NotFoundError(`No existe el tema ${number}.`);
    return topic;
  }

  async markUsed(number: number, postSlug: string): Promise<void> {
    if (!isValidSlug(postSlug)) throw new ValidationError("Invalid slug", { slug: `Slug inválido: ${postSlug}` });
    if (!(await this.repo.claim(number, postSlug, new Date(this.clock())))) {
      const topic = await this.get(number);
      throw new ValidationError("Topic already used", { number: `El tema ${number} ya se usó en "${topic.postSlug}".` });
    }
    logger.info("blog.topic.used", { number, postSlug });
  }

  /** For when the article was discarded and the topic should be written again. */
  async release(number: number): Promise<void> {
    if (!(await this.repo.release(number, new Date(this.clock())))) {
      throw new NotFoundError(`No existe el tema ${number}.`);
    }
    logger.info("blog.topic.released", { number });
  }

  private async assertNumbersFree(numbers: readonly number[]): Promise<void> {
    const seen = new Set((await this.repo.listAll()).map((t) => t.number));
    const taken = numbers.filter((n) => {
      const isTaken = seen.has(n);
      seen.add(n);
      return isTaken;
    });
    if (taken.length > 0) throw numbersTaken(taken);
  }
}
