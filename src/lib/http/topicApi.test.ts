import { beforeEach, describe, expect, it } from "vitest";
import { fakeClock, setupTestDb } from "../../../test/mongo";
import { TopicService } from "@/lib/blog/topicService";
import { ConfigError } from "@/lib/errors";
import { MongoTopicRepository } from "@/lib/storage/mongo/topicRepository";
import { nextTopicResponse } from "./topicApi";

const getDb = setupTestDb();
const TOKEN = "t".repeat(43);
const URL_NEXT = "https://example.com/api/blog/topics/next";

const request = (authorization?: string) =>
  new Request(URL_NEXT, authorization ? { headers: { authorization } } : undefined);

describe("nextTopicResponse", () => {
  let service: TopicService;
  const get = (authorization?: string) =>
    nextTopicResponse(request(authorization), { getToken: () => TOKEN, getTopics: async () => service });

  beforeEach(async () => {
    service = new TopicService(new MongoTopicRepository(getDb()), fakeClock().now);
    await service.add([
      { number: 1, title: "Primer tema", keyword: "uno", rationale: "Datos" },
      { number: 2, title: "Segundo tema", keyword: "dos", rationale: "Datos" },
    ]);
  });

  it("returns the next unused topic without consuming it", async () => {
    await service.markUsed(1, "primer-articulo");
    for (let i = 0; i < 2; i++) {
      const res = await get(`Bearer ${TOKEN}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toMatchObject({ topic: { number: 2, title: "Segundo tema", used: false } });
    }
  });

  it("answers a specific error when no unused topic is left", async () => {
    await service.markUsed(1, "primer-articulo");
    await service.markUsed(2, "segundo-articulo");
    const res = await get(`Bearer ${TOKEN}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      code: "NO_TOPICS_LEFT",
      error: "No quedan temas sin usar en el plan del blog. Agrega temas nuevos para seguir creando artículos.",
    });
  });

  it("rejects a missing, malformed or wrong token without revealing topics", async () => {
    for (const auth of [undefined, TOKEN, "Bearer ", "Bearer wrong", `Basic ${TOKEN}`]) {
      const res = await get(auth);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
      expect(await res.json()).toEqual({ error: "No autorizado" });
    }
  });

  it("answers a generic 500 when misconfigured or the database is down", async () => {
    const fail = () => {
      throw new ConfigError("BLOG_API_TOKEN missing");
    };
    const responses = [
      await nextTopicResponse(request(`Bearer ${TOKEN}`), { getToken: fail, getTopics: async () => service }),
      await nextTopicResponse(request(`Bearer ${TOKEN}`), { getToken: () => TOKEN, getTopics: async () => fail() }),
    ];
    for (const res of responses) {
      expect(res.status).toBe(500);
      expect(await res.json()).toEqual({ error: "Error interno" });
    }
  });
});
