/**
 * Boundary contract between the blog topic plan (src/lib/blog) and its storage
 * adapter (src/lib/storage/mongo). Neither side imports the other.
 */

export interface Topic {
  /** Stable, unique handle people use to refer to the topic; also the plan's order. */
  number: number;
  title: string;
  /** Primary search keyword(s) the article targets. */
  keyword: string;
  /** Why the topic is worth writing, with the search data behind it. */
  rationale: string;
  /** Internal links to include, as written in the plan ("#3" means topic 3). */
  links: string;
  /** Target week as YYYY-MM-DD; null for ideas without a date. */
  plannedFor: string | null;
  /** Facts to respect, or questions for the owner, when drafting. */
  notes: string | null;
  /** True once an article exists for the topic (draft or published). */
  used: boolean;
  /** Slug of the article written for it; null while unused. */
  postSlug: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TopicRepository {
  /** All or nothing. Throws ConflictError when a number is already used. */
  insertMany(topics: readonly Topic[]): Promise<void>;
  /** Every topic, by number. */
  listAll(): Promise<Topic[]>;
  findByNumber(number: number): Promise<Topic | null>;
  /** Lowest-numbered unused topic. */
  findNextUnused(): Promise<Topic | null>;
  /** Atomically marks an unused topic as used. False when it is missing or already used. */
  claim(number: number, postSlug: string, at: Date): Promise<boolean>;
  /** Marks the topic as unused again. False when it does not exist. */
  release(number: number, at: Date): Promise<boolean>;
}
