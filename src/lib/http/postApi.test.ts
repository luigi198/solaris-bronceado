import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage } from "../../../test/memoryStorage";
import { fakeClock, setupTestDb } from "../../../test/mongo";
import { PostService } from "@/lib/blog/postService";
import { TopicService } from "@/lib/blog/topicService";
import { ImageService } from "@/lib/images/imageService";
import { MongoPostRepository } from "@/lib/storage/mongo/postRepository";
import { MongoTopicRepository } from "@/lib/storage/mongo/topicRepository";
import { createPostResponse } from "./postApi";

const getDb = setupTestDb();
const TOKEN = "t".repeat(43);
const IMAGE_BASE = "https://img.example.com";

const body = (overrides: Record<string, unknown> = {}) => ({
  title: "Cómo preparar tu piel para la playa",
  description: "D".repeat(140),
  contentMarkdown: "## Antes de tu sesión\n\n" + "Hidrata tu piel. ".repeat(40),
  ...overrides,
});

const pngBase64 = async () =>
  (await sharp({ create: { width: 160, height: 90, channels: 3, background: "#f5a520" } }).png().toBuffer()).toString("base64");

describe("createPostResponse", () => {
  let storage: MemoryStorage;
  let posts: PostService;
  let topics: TopicService;

  const send = (payload: unknown, authorization = `Bearer ${TOKEN}`) =>
    createPostResponse(
      new Request("https://example.com/api/blog/posts", {
        method: "POST",
        headers: { authorization },
        body: typeof payload === "string" ? payload : JSON.stringify(payload),
      }),
      {
        getToken: () => TOKEN,
        getDraftDeps: async () => ({ posts, topics, images: new ImageService(storage, IMAGE_BASE), imageBaseUrl: IMAGE_BASE }),
      },
    );

  beforeEach(async () => {
    const { now } = fakeClock();
    storage = new MemoryStorage(IMAGE_BASE);
    posts = new PostService(new MongoPostRepository(getDb()), now, IMAGE_BASE, new ImageService(storage, IMAGE_BASE));
    topics = new TopicService(new MongoTopicRepository(getDb()), now);
    await topics.add([{ number: 8, title: "Antes de la playa", keyword: "playa", rationale: "Datos" }]);
  });

  it("creates an unpublished draft without a cover", async () => {
    const res = await send(body());
    expect(res.status).toBe(201);
    const { post } = await res.json();
    expect(post).toMatchObject({ slug: "como-preparar-tu-piel-para-la-playa", status: "draft" });
    expect(post.adminUrl).toMatch(new RegExp(`/admin/posts/${post.id}$`));
    expect(await posts.getById(post.id)).toMatchObject({ status: "draft", publishedAt: null, coverImage: null });
    expect(await posts.findPublished(post.slug)).toEqual({ kind: "missing" });
  });

  it("stores the cover when one is sent", async () => {
    const res = await send(body({ slug: "piel-lista", cover: { base64: await pngBase64(), alt: "Piel hidratada" } }));
    expect(res.status).toBe(201);
    const { post } = await res.json();
    expect(await posts.getById(post.id)).toMatchObject({
      slug: "piel-lista",
      coverImage: { alt: "Piel hidratada", width: 160, height: 90 },
    });
    expect(storage.objects.size).toBe(1);
  });

  it("marks the topic as used, and refuses to write it twice", async () => {
    expect((await send(body({ topicNumber: 8 }))).status).toBe(201);
    expect(await topics.get(8)).toMatchObject({ used: true, postSlug: "como-preparar-tu-piel-para-la-playa" });
    expect((await send(body({ slug: "otro", topicNumber: 8 }))).status).toBe(422);
    expect(await topics.get(8)).toMatchObject({ used: true, postSlug: "como-preparar-tu-piel-para-la-playa" });
    expect(await posts.listForAdmin()).toHaveLength(1);
  });

  it("keeps the topic free when the post cannot be created", async () => {
    await send(body());
    const res = await send(body({ topicNumber: 8 }));
    expect(res.status).toBe(422);
    expect((await res.json()).fieldErrors.slug).toBeDefined();
    expect(await topics.get(8)).toMatchObject({ used: false, postSlug: null });
  });

  it("answers 404 for an unknown topic without creating a post", async () => {
    expect((await send(body({ topicNumber: 99 }))).status).toBe(404);
    expect(await posts.listForAdmin()).toHaveLength(0);
  });

  it("reports every invalid field and creates nothing", async () => {
    const seo = await send(body({ description: "corta", contentMarkdown: "x", cover: { base64: await pngBase64(), alt: "" } }));
    expect(seo.status).toBe(422);
    expect(Object.keys((await seo.json()).fieldErrors).sort()).toEqual(["contentMarkdown", "coverAlt", "description"]);
    const shape = await send(body({ title: 5, status: "published" }));
    expect(shape.status).toBe(422);
    const notImage = await send(body({ cover: { base64: Buffer.from("hola").toString("base64"), alt: "Piel" } }));
    expect(notImage.status).toBe(422);
    expect(await posts.listForAdmin()).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it("rejects malformed JSON and bad tokens", async () => {
    expect((await send("{")).status).toBe(400);
    expect((await send(body(), "Bearer wrong")).status).toBe(401);
    expect(await posts.listForAdmin()).toHaveLength(0);
  });
});
