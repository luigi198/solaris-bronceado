import { beforeEach, describe, expect, it } from "vitest";
import { fakeClock, setupTestDb } from "../../../test/mongo";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { MongoTopicRepository } from "@/lib/storage/mongo/topicRepository";
import { TopicService } from "./topicService";

const getDb = setupTestDb();

function topic(number: number, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    number,
    title: `Tema de prueba ${number}`,
    keyword: `keyword ${number}`,
    rationale: "Datos de Search Console",
    links: "/#servicios",
    plannedFor: "2026-12-29",
    notes: null,
    ...overrides,
  };
}

describe("TopicService", () => {
  let service: TopicService;

  beforeEach(() => {
    service = new TopicService(new MongoTopicRepository(getDb()), fakeClock().now);
  });

  it("stores new topics as unused, listed by number", async () => {
    await service.add([topic(2), topic(1, { plannedFor: null })]);
    const topics = await service.list();
    expect(topics.map((t) => t.number)).toEqual([1, 2]);
    expect(topics[0]).toMatchObject({ title: "Tema de prueba 1", plannedFor: null, used: false, postSlug: null });
  });

  it("rejects the whole batch when one topic is invalid", async () => {
    await expect(service.add([topic(1), topic(2, { title: "", plannedFor: "29/12/2026" })])).rejects.toMatchObject({
      fieldErrors: { "1.title": expect.any(String), "1.plannedFor": expect.any(String) },
    });
    expect(await service.list()).toEqual([]);
  });

  it("rejects input that is not a list of topics", async () => {
    await expect(service.add({ number: 1 })).rejects.toThrow(ValidationError);
    await expect(service.add([])).rejects.toThrow(ValidationError);
  });

  it("rejects numbers that exist or repeat, without storing anything", async () => {
    await service.add([topic(1)]);
    await expect(service.add([topic(2), topic(1)])).rejects.toThrow(ValidationError);
    await expect(service.add([topic(3), topic(3)])).rejects.toThrow(ValidationError);
    expect((await service.list()).map((t) => t.number)).toEqual([1]);
  });

  it("stores nothing from a batch that loses a race for a number", async () => {
    const repo = new MongoTopicRepository(getDb());
    await service.add([topic(2)]);
    const stored = await service.get(2);
    const batch = [10, 2, 11].map((number) => ({ ...stored, number }));
    await expect(repo.insertMany(batch)).rejects.toThrow(ConflictError);
    expect((await service.list()).map((t) => t.number)).toEqual([2]);
  });

  it("skips used topics when picking the next one", async () => {
    await service.add([topic(1), topic(2)]);
    await service.markUsed(1, "mi-articulo");
    expect(await service.get(1)).toMatchObject({ used: true, postSlug: "mi-articulo" });
    expect(await service.next()).toMatchObject({ number: 2, used: false });
    await service.markUsed(2, "otro-articulo");
    expect(await service.next()).toBeNull();
  });

  it("refuses to reuse a topic and keeps its original post", async () => {
    await service.add([topic(1)]);
    await service.markUsed(1, "mi-articulo");
    await expect(service.markUsed(1, "otro-articulo")).rejects.toThrow(ValidationError);
    expect(await service.get(1)).toMatchObject({ postSlug: "mi-articulo" });
  });

  it("makes a released topic available again", async () => {
    await service.add([topic(1)]);
    await service.markUsed(1, "mi-articulo");
    await service.release(1);
    expect(await service.next()).toMatchObject({ number: 1, used: false, postSlug: null });
  });

  it("fails on an unknown topic or a malformed slug", async () => {
    await service.add([topic(1)]);
    await expect(service.get(99)).rejects.toThrow(NotFoundError);
    await expect(service.markUsed(99, "mi-articulo")).rejects.toThrow(NotFoundError);
    await expect(service.release(99)).rejects.toThrow(NotFoundError);
    await expect(service.markUsed(1, "No Es Slug")).rejects.toThrow(ValidationError);
  });
});
