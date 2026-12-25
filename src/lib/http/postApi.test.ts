import sharp from "sharp";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage } from "../../../test/memoryStorage";
import { fakeClock, setupTestDb } from "../../../test/mongo";
import { PostService } from "@/lib/blog/postService";
import { TopicService } from "@/lib/blog/topicService";
import { ImageService } from "@/lib/images/imageService";
import { MongoPostRepository } from "@/lib/storage/mongo/postRepository";
import { MongoTopicRepository } from "@/lib/storage/mongo/topicRepository";
import { createPostResponse, listPostsResponse } from "./postApi";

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

describe("blog posts API", () => {
  let storage: MemoryStorage;
  let posts: PostService;
  let topics: TopicService;
  let clock: ReturnType<typeof fakeClock>;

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
    clock = fakeClock();
    const { now } = clock;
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

  it("writes a topic once when two requests arrive together", async () => {
    const both = await Promise.all(["uno", "dos"].map((slug) => send(body({ slug, topicNumber: 8 }))));
    expect(both.map((r) => r.status).sort()).toEqual([201, 422]);
    expect(await posts.listForAdmin()).toHaveLength(1);
  });

  it("never claims the topic for an invalid article", async () => {
    clock.advance(1_000);
    expect((await send(body({ description: "corta", topicNumber: 8 }))).status).toBe(422);
    const { used, createdAt, updatedAt } = await topics.get(8);
    expect({ used, updatedAt }).toEqual({ used: false, updatedAt: createdAt });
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
    expect(Object.keys((await seo.json()).fieldErrors).sort()).toEqual(["contentMarkdown", "cover.alt", "description"]);
    const badAlt = await send(body({ cover: { base64: await pngBase64(), alt: "x" } }));
    expect((await badAlt.json()).fieldErrors).toEqual({ "cover.alt": "El texto alternativo debe tener entre 3 y 150 caracteres." });
    const shape = await send(body({ title: 5, status: "published" }));
    expect(shape.status).toBe(422);
    const notImage = await send(body({ cover: { base64: Buffer.from("hola").toString("base64"), alt: "Piel" } }));
    expect(notImage.status).toBe(422);
    expect(await posts.listForAdmin()).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it("saves the image prompt and alt, or null when missing", async () => {
    const withBrief = await (await send(body({ imagePrompt: " Photorealistic editorial photograph ", imageAlt: "Piel hidratada" }))).json();
    expect(await posts.getById(withBrief.post.id)).toMatchObject({
      imagePrompt: "Photorealistic editorial photograph",
      imageAlt: "Piel hidratada",
      coverImage: null,
    });
    const without = await (await send(body({ slug: "sin-imagen" }))).json();
    expect(await posts.getById(without.post.id)).toMatchObject({ imagePrompt: null, imageAlt: null });
  });

  it("rejects an image prompt or alt outside its limits", async () => {
    const res = await send(body({ imagePrompt: "x".repeat(5_001), imageAlt: "x" }));
    expect(res.status).toBe(422);
    expect(Object.keys((await res.json()).fieldErrors).sort()).toEqual(["imageAlt", "imagePrompt"]);
    expect(await posts.listForAdmin()).toHaveLength(0);
  });

  it("keeps the image prompt when the post is edited in the admin", async () => {
    const { post } = await (await send(body({ imagePrompt: "Editorial photograph", imageAlt: "Piel hidratada" }))).json();
    const { title, slug, description, seoTitle, contentMarkdown, coverImage, updatedAt } = await posts.getById(post.id);
    await posts.update(post.id, { title: `${title} hoy`, slug, description, seoTitle, contentMarkdown, coverImage }, "draft", updatedAt);
    expect(await posts.getById(post.id)).toMatchObject({ imagePrompt: "Editorial photograph", imageAlt: "Piel hidratada" });
  });

  describe("listing", () => {
    const list = (query: string, authorization = `Bearer ${TOKEN}`) =>
      listPostsResponse(new Request(`https://example.com/api/blog/posts${query}`, { headers: { authorization } }), {
        getToken: () => TOKEN,
        getPosts: async () => posts,
      });

    it("returns only drafts, newest first, with exactly the documented fields", async () => {
      const older = await (await send(body({ slug: "viejo", imagePrompt: "Editorial photograph", imageAlt: "Piel hidratada" }))).json();
      clock.advance(1_000);
      const newer = await (await send(body({ slug: "nuevo" }))).json();
      clock.advance(1_000);
      const cover = { url: `${IMAGE_BASE}/blog/a.webp`, alt: "Portada", width: 1, height: 1 };
      await posts.create({ ...body(), slug: "publicado", seoTitle: null, coverImage: cover }, "publish");

      const res = await list("?status=draft");
      expect(res.status).toBe(200);
      const { title } = body();
      expect(await res.json()).toEqual({
        posts: [
          { id: newer.post.id, title, imagePrompt: null, imageAlt: null, adminUrl: newer.post.adminUrl, createdAt: "2026-01-01T00:00:01.000Z" },
          { id: older.post.id, title, imagePrompt: "Editorial photograph", imageAlt: "Piel hidratada", adminUrl: older.post.adminUrl, createdAt: "2026-01-01T00:00:00.000Z" },
        ],
      });
    });

    it("returns null fields for drafts saved before they existed", async () => {
      const { post } = await (await send(body())).json();
      await getDb().collection("posts").updateMany({}, { $unset: { imagePrompt: "", imageAlt: "" } });
      expect((await (await list("?status=draft")).json()).posts).toMatchObject([{ id: post.id, imagePrompt: null, imageAlt: null }]);
      expect(await posts.getById(post.id)).toMatchObject({ imagePrompt: null, imageAlt: null });
    });

    it("rejects a missing or unsupported status and bad tokens", async () => {
      expect(await (await list("?status=draft")).json()).toEqual({ posts: [] });
      expect((await list("")).status).toBe(422);
      expect((await list("?status=published")).status).toBe(422);
      expect((await list("?status=draft", "Bearer wrong")).status).toBe(401);
    });
  });

  it("names the request's own fields in Spanish errors", async () => {
    const shape = await (await send(body({ title: 5, description: undefined, status: "published", cover: { alt: "Piel", url: "x" } }))).json();
    expect(shape).toEqual({
      error: "Datos inválidos",
      fieldErrors: {
        title: expect.stringMatching(/se esperaba/),
        description: "Este campo es obligatorio.",
        status: "Campo desconocido.",
        "cover.base64": "Este campo es obligatorio.",
        "cover.url": "Campo desconocido.",
      },
    });
    expect((await (await send([])).json()).fieldErrors).toEqual({ body: expect.stringMatching(/se esperaba/) });

    const notImage = await send(body({ cover: { base64: Buffer.from("hola").toString("base64"), alt: "Piel" } }));
    expect((await notImage.json()).fieldErrors).toEqual({ cover: expect.stringMatching(/Formato no permitido/) });

    await topics.markUsed(8, "otro-articulo");
    const usedTopic = await send(body({ topicNumber: 8 }));
    expect((await usedTopic.json()).fieldErrors).toEqual({ topicNumber: expect.stringMatching(/ya se usó/) });
  });

  it("rejects malformed JSON and bad tokens", async () => {
    expect((await send("{")).status).toBe(400);
    expect((await send(body(), "Bearer wrong")).status).toBe(401);
    expect(await posts.listForAdmin()).toHaveLength(0);
  });
});
