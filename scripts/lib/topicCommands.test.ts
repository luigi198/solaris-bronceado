import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeClock, setupTestDb } from "../../test/mongo";
import { TopicService } from "@/lib/blog/topicService";
import { ValidationError } from "@/lib/errors";
import { MongoTopicRepository } from "@/lib/storage/mongo/topicRepository";
import { runTopicCommand } from "./topicCommands";

const getDb = setupTestDb();
const TOPICS = [
  { number: 1, title: "Primer tema", keyword: "uno", rationale: "Datos" },
  { number: 2, title: "Segundo tema", keyword: "dos", rationale: "Datos" },
];

describe("runTopicCommand", () => {
  let dir: string;
  let run: (...args: string[]) => Promise<string>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "blog-topics-"));
    const topics = new TopicService(new MongoTopicRepository(getDb()), fakeClock().now);
    run = (...args) => runTopicCommand(args, topics);
    await writeFile(join(dir, "topics.json"), JSON.stringify(TOPICS));
    await run("add", join(dir, "topics.json"));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("lists every topic with its usage and the totals", async () => {
    await run("use", "1", "primer-articulo");
    const output = await run("list");
    expect(output).toMatch(/1\s+usado\s.*Primer tema.*primer-articulo/);
    expect(output).toMatch(/2\s+libre\s.*Segundo tema/);
    expect(output).toContain("2 temas: 1 usados, 1 libres");
  });

  it("prints the next unused topic, and says so when none is left", async () => {
    await run("use", "1", "primer-articulo");
    expect(JSON.parse(await run("next"))).toMatchObject({ number: 2 });
    await run("use", "2", "segundo-articulo");
    expect(await run("next")).toBe("No quedan temas libres.");
  });

  it("shows and releases a topic", async () => {
    await run("use", "1", "primer-articulo");
    await run("release", "1");
    expect(JSON.parse(await run("show", "1"))).toMatchObject({ number: 1, used: false });
  });

  it("rejects unknown commands, bad arguments and unreadable files", async () => {
    await writeFile(join(dir, "broken.json"), "{");
    const invalid = [[], ["borrar"], ["use", "1"], ["use", "uno", "slug"], ["show"], ["add"], ["add", join(dir, "nope.json")], ["add", join(dir, "broken.json")]];
    for (const args of invalid) await expect(run(...args)).rejects.toThrow(ValidationError);
  });
});
