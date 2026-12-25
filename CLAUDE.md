# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

---

## Important: Next.js Version Notice

This project runs **Next.js 16** — a breaking-change release. APIs, conventions, and file structure may differ significantly from training data. Before writing any code, read the relevant guide in `node_modules/next/dist/docs/`. Heed all deprecation notices.

---

## Commands

```bash
npm run dev       # Start dev server
npm run build     # Production build (also type-checks)
npm run start     # Serve production build
npm run lint      # Run ESLint
npm test          # Vitest (uses an in-memory mongod; first run downloads it)
npm run setup:admin  # Generate admin credential env vars (interactive)
npm run blog:draft -- .blog-drafts/<slug>  # Upload an AI-prepared article + cover as a draft
npm run blog:topics -- list  # Topic plan in MongoDB: list, next, show, add, use, release
```

`npm run build` prerenders `/blog` from MongoDB, so it needs `MONGODB_URI`. Locally: `docker run -d --name solaris-mongo -p 127.0.0.1:27018:27017 mongo:8` and copy `.env.example` to `.env.local`.

**ESLint is mandatory.** After any code change, run `npm run lint` and fix every reported issue. Never suppress a rule with `// eslint-disable`, `/* eslint-disable */`, `@ts-ignore`, or `@ts-expect-error` — fix the root cause instead.

---

## Architecture

- **Framework:** Next.js 16 App Router (`src/app/`)
- **Language:** TypeScript (strict mode)
- **Styling:** Tailwind CSS v4 (PostCSS plugin, no config file needed)
- **Fonts:** `next/font/google` loaded in `src/app/layout.tsx` as CSS variables (`--font-geist-sans`, `--font-geist-mono`)
- **Path alias:** `@/*` maps to `src/*`

All routes live under `src/app/`. Shared UI components go in `src/components/`, utilities in `src/lib/`. Co-locate page-specific components with their route segment rather than hoisting them globally unless they are reused.

Public pages live in the `(site)` route group (its layout adds Navbar, WhatsApp float and GA4). `/admin` sits outside it on purpose: no site chrome, no analytics.

---

## Blog & Admin

Self-hosted blog: MongoDB for posts, S3 for images, a single admin whose credentials live only in env vars.

**Layers** (domain never imports storage; storage never imports domain — both depend on `src/lib/contracts/`):

| Layer | Path |
|---|---|
| Presentation | `src/app/(site)/blog/*`, `src/app/admin/*` (pages + Server Actions) |
| Composition root | `src/lib/server/container.ts` — the only place that wires concrete adapters |
| Domain | `src/lib/auth/*`, `src/lib/blog/*`, `src/lib/images/*` |
| Contracts | `src/lib/contracts/*` — interfaces + entity types at the boundary |
| Storage | `src/lib/storage/mongo/*`, `src/lib/storage/s3/*` |

**Security rules — do not weaken:**
- Every admin page and Server Action calls `requireAdmin()` first. `src/proxy.ts` is only an optimistic cookie check.
- Login order in `LoginService`: lock check → count attempt → verify username, password and TOTP unconditionally → burn TOTP step. Do not short-circuit.
- A valid trusted-device cookie (`src/lib/auth/trustedDevice.ts`) exempts a browser from the *global* login cap only, so a distributed flood cannot lock the admin out. Never let it bypass per-client limits, the password or TOTP.
- `revalidatePath` for dynamic blog routes must include the route group (`/(site)/blog/[slug]`), or it silently matches nothing.
- Sessions are opaque random tokens stored as SHA-256 in `auth_sessions`; never store or log raw tokens, passwords, TOTP codes or raw IPs (use `pseudonymize`).
- Markdown renders with `skipHtml`; only images from `NEXT_PUBLIC_IMAGE_BASE_URL` render. JSON-LD goes through `<JsonLd>` (escapes `<`).
- Uploads are sniffed by magic bytes and re-encoded with sharp; keys are server-generated.
- Deleting a post deletes only images no other post references (`PostService.delete`). The app's IAM user must never get `s3:DeleteObjectVersion`: bucket versioning is what keeps deletes recoverable.

**AI drafts:** the `blog-draft` skill (`.claude/skills/blog-draft/`) runs unattended in the cloud: it takes the next topic from the blog API and submits the article as a draft, and must never publish or call the cover endpoint. The cloud environment adds the API token. For manual uploads, `scripts/blog-draft.ts` sends a local `.blog-drafts/<slug>/` folder (gitignored; `article.md` + `cover.*`) through the container's services, always as a draft, validated against publish rules before any upload. It reads credentials from `.env.blog-draft` and runs on plain Node through `scripts/lib/aliasHooks.ts` (resolves `@/` and extensionless imports).

**Topic plan:** `blog_topics` in MongoDB holds what to write next; `used` is true once an article exists for the topic (draft or published), and `postSlug` names it. `TopicService` owns it, `scripts/blog-topics.ts` is its CLI, and it uses the `.env.blog-draft` database (production). `GET /api/blog/topics/next` returns the next unused topic (`{ topic }`) without marking it, or a 404 with `code: "NO_TOPICS_LEFT"` when none is left; it requires `Authorization: Bearer <BLOG_API_TOKEN>` and must never be public.

**Post API:** `POST /api/blog/posts` (same token) saves a post as a draft and returns its `id`. JSON body: `title`, `description`, `contentMarkdown`, optional `slug`, `seoTitle`, `imagePrompt` and `imageAlt` (saved with the draft for whoever makes the cover), `cover: { base64, alt }` (about 3 MB max, Vercel caps bodies at 4.5 MB) and `topicNumber`, which marks that topic as used. It shares `createDraft` (`src/lib/blog/draftCreation.ts`) with the CLI, so publish rules apply to everything but a missing cover. `POST /api/blog/posts/{id}/cover` (multipart: `image`, optional `alt`, defaulting to the saved `imageAlt`, then the title, and `publish=true`) sets the cover and can publish, so the token can put content live. It saves nothing if the post fails the publish rules. Whatever changes a public post must call `revalidateBlog()` (`src/lib/http/revalidateBlog.ts`). `GET /api/blog/posts?status=draft` lists drafts newest first with their image prompt and alt; no other status is supported.

**Infra:** AWS resources (S3 bucket, upload-only IAM user) are Terraform in `infra/` — see `infra/README.md`. Always run `aws sts get-caller-identity --profile solaris` before plan/apply.

**Caching:** blog pages are ISR (`revalidate = 3600`) and admin Server Actions call `revalidateBlog()`. Do not add `loading.tsx` under `/blog` — the Suspense boundary makes `notFound()`/redirects return HTTP 200 (soft 404s).

---

## Frontend Practices

- **Server Components by default.** Only add `"use client"` when the component needs browser APIs, event handlers, or React state/effects. Keep client boundaries as deep (small) as possible.
- **Data fetching in Server Components.** Fetch directly in async Server Components; avoid redundant client-side fetching for data that can be server-rendered.
- **TypeScript strict mode is on.** Every value must be properly typed; no `any`, no unsafe casts.
- **Tailwind only.** Do not introduce CSS Modules, CSS-in-JS, or inline `style` props unless a dynamic value cannot be expressed with Tailwind utilities.
- **No magic numbers in JSX class strings.** Extract repeated utility combinations into semantic component abstractions or Tailwind `@apply` if they repeat more than twice.
- **Images:** Always use `next/image`. Provide explicit `width`/`height` or `fill` with a sized container. Never use raw `<img>`.
- **Links:** Always use `next/link`. Never use `<a>` for internal navigation.
- **Fonts:** Load all fonts via `next/font` to prevent layout shift. Never import fonts via `<link>` in the `<head>`.

---

## Sitemap

The sitemap is generated by `next-sitemap` and configured in `next-sitemap.config.js`. It runs automatically via the `postbuild` script on every `npm run build`.

**Rule:** After adding, removing, or renaming any route segment under `src/app/` (i.e., any `page.tsx`), run `npm run build` to regenerate `public/sitemap.xml`, `public/sitemap-0.xml`, and `public/robots.txt`. Never edit those files by hand — they are build artifacts and will be overwritten.

Blog URLs are excluded from `next-sitemap` and served instead by the dynamic `/blog/sitemap.xml` (`src/app/(site)/blog/sitemap.ts`), which `robots.txt` lists via `additionalSitemaps`.

---

## SEO

- Every page must export a `metadata` object (or a `generateMetadata` function for dynamic pages) with at minimum `title` and `description`.
- **Canonical origin is `https://www.solarisbronceado.com`** (Vercel's primary domain; the apex 308-redirects to it). Use `SITE_URL` from `src/lib/constants.ts`; `next-sitemap.config.js` keeps its own copy — change both together and never hard-code the domain.
- Indexable pages set their own `alternates.canonical`; the root layout deliberately sets no canonical or robots (they would leak into 404s and `/admin`).
- `openGraph` is merged shallowly: spread `DEFAULT_OPEN_GRAPH` from `src/lib/seo.ts` so pages keep the default share image (`public/og-default.png`).
- Titles follow the pattern `Page Name | Site Name` using Next.js `metadata.title.template` set in the root layout.
- `description` must be unique per page, 120–160 characters, and describe actual page content.
- Use semantic HTML: one `<h1>` per page, logical heading hierarchy (`h2` → `h3`), landmark elements (`<main>`, `<nav>`, `<footer>`, `<article>`, `<section>`).
- Every `next/image` must have a descriptive, non-empty `alt` prop. Decorative images use `alt=""`.
- Add `robots`, `openGraph`, and `twitter` metadata fields for pages that are publicly indexed.
- Use `next/link` with `prefetch` defaults; avoid client-side navigation that prevents the browser from receiving a proper URL for crawling.
- Structured data (JSON-LD) goes in a `<script type="application/ld+json">` inside the relevant Server Component, not in a client component.

---

## UI/UX

- **Mobile-first.** All layouts are designed at `sm` width first, then extended upward with responsive prefixes (`md:`, `lg:`, `xl:`).
- **Accessible by default.** Interactive elements must be keyboard-navigable. Use native `<button>` for actions and `<a>` (via `next/link`) for navigation — never make a `<div>` clickable.
- **Focus styles must be visible.** Never remove `:focus-visible` outlines. Tailwind's `focus-visible:ring-*` utilities are preferred.
- **Color contrast.** Text must meet WCAG AA (4.5:1 for body text, 3:1 for large text). Do not rely on color alone to convey meaning.
- **Loading states.** Any async UI must have a loading skeleton or spinner. Use Next.js `loading.tsx` segment files for route-level loading UI.
- **Error states.** Provide descriptive, actionable error messages. Use `error.tsx` segment files for route-level error boundaries.
- **Motion.** Respect `prefers-reduced-motion`. Wrap animations in `@media (prefers-reduced-motion: no-preference)` or use Tailwind's `motion-safe:` variant.
- **Touch targets.** Minimum 44×44 px for all interactive elements on mobile.

---

## Analytics — GA4 Conversion Tracking

**Do not rename, move, or delete `src/lib/analytics.ts` or `src/components/TrackedLink.tsx` without updating GA4 first.**

GA4 property `G-01W27QZDQL` has three events registered as conversions:

| Event name | Fires from |
|---|---|
| `whatsapp_click` | `WhatsAppFloat`, Hero CTA, ContactCTA WA button, Services "Consultas" links |
| `phone_click` | ContactCTA phone link (`tel:`) |
| `cta_click` | Hero CTA (`source: "hero"`), ContactCTA primary button (`source: "contact_cta"`) |

Rules:
- All GA4 `gtag('event', ...)` calls go through `src/lib/analytics.ts`. Never call `window.gtag` directly in a component.
- Tracked `<a>` elements use `<TrackedLink>` from `src/components/TrackedLink.tsx` (a client component).
- If you add a new WhatsApp link anywhere, wrap it in `<TrackedLink tracking={{ event: "whatsapp_click", source: "<location>" }}>`.
- Adding a new conversion event requires a code change in `analytics.ts` **and** a manual step in GA4 Admin → Events → "Mark as conversion".

---

## Code Quality Rules

- Run `npm run lint` after every change. Zero warnings, zero errors — no exceptions.
- Fix ESLint issues at the source. Do not disable, ignore, or suppress rules.
- `npm run build` must pass cleanly before marking any task complete. TypeScript errors are build failures.
- Prefer named exports over default exports for components (except page/layout files that Next.js requires as default exports).
- Keep components small and single-purpose. Extract logic into custom hooks (`src/hooks/`) when a component accumulates business logic.
