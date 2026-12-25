import { ObjectId, type Db } from "mongodb";
import type { Topic, TopicRepository } from "@/lib/contracts/topics";
import { ConflictError } from "@/lib/errors";
import { COLLECTIONS, isDuplicateKeyError } from "./collections";

const WITHOUT_ID = { projection: { _id: 0 } } as const;

export class MongoTopicRepository implements TopicRepository {
  constructor(private readonly db: Db) {}

  private get topics() {
    return this.db.collection<Topic>(COLLECTIONS.topics);
  }

  async insertMany(topics: readonly Topic[]): Promise<void> {
    const docs = topics.map((t) => ({ ...t, _id: new ObjectId() }));
    try {
      await this.topics.insertMany(docs);
    } catch (err) {
      // The driver keeps what it inserted before the failure; a batch is all or nothing.
      await this.topics.deleteMany({ _id: { $in: docs.map((d) => d._id) } });
      if (isDuplicateKeyError(err)) throw new ConflictError("Topic number already in use", "number");
      throw err;
    }
  }

  async listAll(): Promise<Topic[]> {
    return this.topics.find({}, WITHOUT_ID).sort({ number: 1 }).toArray();
  }

  async findByNumber(number: number): Promise<Topic | null> {
    return this.topics.findOne({ number }, WITHOUT_ID);
  }

  async findNextUnused(): Promise<Topic | null> {
    return this.topics.findOne({ used: false }, { ...WITHOUT_ID, sort: { number: 1 } });
  }

  async claim(number: number, postSlug: string, at: Date): Promise<boolean> {
    const { matchedCount } = await this.topics.updateOne(
      { number, used: false },
      { $set: { used: true, postSlug, updatedAt: at } },
    );
    return matchedCount === 1;
  }

  async release(number: number, at: Date): Promise<boolean> {
    const { matchedCount } = await this.topics.updateOne(
      { number },
      { $set: { used: false, postSlug: null, updatedAt: at } },
    );
    return matchedCount === 1;
  }
}
