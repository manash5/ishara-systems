import { readFileSync } from "node:fs";
import path from "node:path";
import request from "supertest";
import { SignsContentFileDto } from "../src/dtos/sign-content.dto";
import { profiles, signs, type NewSign } from "../src/models";
import { as, createTestUser, type TestUser } from "./helpers/auth";
import { createTestDb } from "./helpers/seed-fixtures";
import { resetSigning, state } from "./helpers/route-mocks";

jest.mock("../src/database/db", () => jest.requireActual("./helpers/route-mocks").dbModule);
jest.mock("../src/config/supabase.client", () => jest.requireActual("./helpers/route-mocks").supabaseModule);
jest.mock("../src/services/auth/token-verifier", () => jest.requireActual("./helpers/auth").tokenVerifierModule);
jest.mock("../src/services/auth/auth.gateway", () => jest.requireActual("./helpers/fake-auth-gateway").authGatewayModule);

// Imported after the mocks above (jest hoists jest.mock calls).
import app from "../src/app";

let user: TestUser;
const learner = as(app, () => user.header);

const API = "/api/v1/signs";
const RESPONSE_KEYS = [
  "id",
  "slug",
  "kind",
  "category",
  "letterGroup",
  "glyph",
  "meaningEn",
  "meaningNe",
  "howTo",
  "recognitionMethod",
  "recognitionKey",
  "verification",
  "attribution",
  "animationUrl",
  "posterUrl",
  "videoUrl",
].sort();

let test: Awaited<ReturnType<typeof createTestDb>>;

function sign(over: Partial<NewSign> & { slug: string }): NewSign {
  return {
    kind: "letter",
    category: "vowel",
    letterGroup: "vowel",
    glyph: "अ",
    meaningEn: over.slug,
    source: "nsl23",
    sortOrder: 1,
    isPublished: true,
    ...over,
  };
}

function media(slug: string) {
  return {
    animationPath: `signs/${slug}/animation-0123456789.webp`,
    posterPath: `signs/${slug}/poster-0123456789.webp`,
    videoPath: `signs/${slug}/video-0123456789.mp4`,
  };
}

/** The real 49 letters from content/signs.json, inserted in shuffled order, each with media keys. */
async function insertRealLetters() {
  const file = path.resolve(__dirname, "../content/signs.json");
  const { signs: content } = SignsContentFileDto.parse(JSON.parse(readFileSync(file, "utf8")));
  const rows = content.map((s) => ({ ...s, ...media(s.slug) }) as NewSign);
  const shuffled = [...rows].sort((a, b) => (a.slug < b.slug ? 1 : -1)); // reverse-alphabetical, not by sortOrder
  await test.db.insert(signs).values(shuffled);
  return rows;
}

beforeAll(async () => {
  test = await createTestDb();
  state.db = test.db;
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  resetSigning();
  await test.db.delete(signs);
  await test.db.delete(profiles);
  user = await createTestUser();
});

describe("sign routes need a signed-in learner", () => {
  it.each([API, `${API}/ka`])("GET %s returns 401 without a token", async (url) => {
    const res = await request(app).get(url);
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ status: 401, success: false });
  });
});

describe(`GET ${API}`, () => {
  it("lists the letters in alphabet order (अ … ज्ञ) with the envelope and meta", async () => {
    await insertRealLetters();

    const res = await learner.get(`${API}?kind=letter&limit=100`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 200, success: true, message: "Signs fetched successfully" });
    expect(res.body.meta).toEqual({ page: 1, limit: 100, total: 49, totalPages: 1 });
    const glyphs: string[] = res.body.data.map((s: { glyph: string }) => s.glyph);
    expect(glyphs).toHaveLength(49);
    expect(glyphs[0]).toBe("अ");
    expect(glyphs[48]).toBe("ज्ञ");
    expect(res.body.data.map((s: { slug: string }) => s.slug).slice(0, 3)).toEqual(["a", "aa", "i"]);
  });

  it("orders kind first (letters before words), then sortOrder", async () => {
    await test.db
      .insert(signs)
      .values([
        sign({ slug: "namaste", kind: "word", category: "greeting", letterGroup: null, glyph: null, sortOrder: 1 }),
        sign({ slug: "ka", sortOrder: 2 }),
        sign({ slug: "a", sortOrder: 1 }),
      ]);

    const res = await learner.get(API);

    expect(res.body.data.map((s: { slug: string }) => s.slug)).toEqual(["a", "ka", "namaste"]);
  });

  it("filters by kind and by category", async () => {
    await test.db
      .insert(signs)
      .values([
        sign({ slug: "a", category: "vowel" }),
        sign({ slug: "ka", category: "consonant", letterGroup: "ka_varga", sortOrder: 2 }),
        sign({ slug: "namaste", kind: "word", category: "greeting", letterGroup: null, glyph: null }),
      ]);

    const words = await learner.get(`${API}?kind=word`);
    expect(words.body.data.map((s: { slug: string }) => s.slug)).toEqual(["namaste"]);
    expect(words.body.meta.total).toBe(1);

    const consonants = await learner.get(`${API}?category=consonant`);
    expect(consonants.body.data.map((s: { slug: string }) => s.slug)).toEqual(["ka"]);

    const none = await learner.get(`${API}?kind=word&category=vowel`);
    expect(none.status).toBe(200);
    expect(none.body.data).toEqual([]);
    expect(none.body.meta).toMatchObject({ total: 0, totalPages: 0 });
  });

  it("paginates with correct meta (default limit 50)", async () => {
    await insertRealLetters();

    const def = await learner.get(API);
    expect(def.body.meta).toEqual({ page: 1, limit: 50, total: 49, totalPages: 1 });

    const p3 = await learner.get(`${API}?limit=20&page=3`);
    expect(p3.body.meta).toEqual({ page: 3, limit: 20, total: 49, totalPages: 3 });
    expect(p3.body.data).toHaveLength(9);
    expect(p3.body.data[8].glyph).toBe("ज्ञ");

    const beyond = await learner.get(`${API}?limit=20&page=4`);
    expect(beyond.body.data).toEqual([]);
  });

  it("hides unpublished signs from the list", async () => {
    await test.db
      .insert(signs)
      .values([sign({ slug: "a" }), sign({ slug: "ka", sortOrder: 2, isPublished: false })]);

    const res = await learner.get(API);

    expect(res.body.data.map((s: { slug: string }) => s.slug)).toEqual(["a"]);
    expect(res.body.meta.total).toBe(1);
  });

  it.each([
    ["kind=banana"],
    ["category=nope"],
    ["page=0"],
    ["page=abc"],
    ["limit=0"],
    ["limit=101"],
  ])("returns a 400 envelope for ?%s", async (query) => {
    const res = await learner.get(`${API}?${query}`);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ status: 400, success: false });
    expect(typeof res.body.message).toBe("string");
    expect(state.createSignedUrls).not.toHaveBeenCalled();
  });

  it("returns exactly the documented fields and no storage keys", async () => {
    await test.db.insert(signs).values(sign({ slug: "a", ...media("a") }));

    const res = await learner.get(API);

    expect(Object.keys(res.body.data[0]).sort()).toEqual(RESPONSE_KEYS);
    expect(JSON.stringify(res.body)).not.toMatch(/animationPath|posterPath|videoPath|isPublished|sortOrder/);
    expect(res.body.data[0].animationUrl).toBe("https://signed.test/signs/a/animation-0123456789.webp?token=t");
  });

  it("gives null URLs for missing media and signed URLs for the rest", async () => {
    await test.db.insert(signs).values([
      sign({ slug: "a" }), // no media at all
      sign({ slug: "aa", sortOrder: 2, posterPath: "signs/aa/poster-0123456789.webp" }), // poster only
    ]);

    const res = await learner.get(API);

    expect(res.body.data[0]).toMatchObject({ slug: "a", animationUrl: null, posterUrl: null, videoUrl: null });
    expect(res.body.data[1]).toMatchObject({
      slug: "aa",
      animationUrl: null,
      posterUrl: "https://signed.test/signs/aa/poster-0123456789.webp?token=t",
      videoUrl: null,
    });
  });

  it("makes exactly one signing call per request, with deduplicated keys, 3600 s expiry and the private bucket", async () => {
    const shared = "signs/shared/animation-0123456789.webp";
    await test.db.insert(signs).values([
      sign({ slug: "a", sortOrder: 1, animationPath: shared, posterPath: "signs/a/poster-0123456789.webp" }),
      sign({ slug: "aa", sortOrder: 2, animationPath: shared }), // same key as "a"
    ]);

    const res = await learner.get(API);

    expect(res.status).toBe(200);
    expect(state.createSignedUrls).toHaveBeenCalledTimes(1);
    const [keys, expiresIn] = state.createSignedUrls.mock.calls[0];
    expect([...keys].sort()).toEqual([shared, "signs/a/poster-0123456789.webp"].sort());
    expect(expiresIn).toBe(3600);
    expect(state.buckets).toEqual(["sign-videos"]);
    expect(res.body.data[1].animationUrl).toBe(`https://signed.test/${shared}?token=t`);
  });

  it("does not call the signing API when no sign has media", async () => {
    await test.db.insert(signs).values(sign({ slug: "a" }));

    const res = await learner.get(API);

    expect(res.status).toBe(200);
    expect(state.createSignedUrls).not.toHaveBeenCalled();
  });

  it("returns 502 when the signing request throws", async () => {
    await test.db.insert(signs).values(sign({ slug: "a", ...media("a") }));
    state.createSignedUrls.mockRejectedValueOnce(new Error("boom"));
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});

    const res = await learner.get(API);
    consoleError.mockRestore();

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ status: 502, success: false, message: "Media unavailable" });
  });

  it("returns 502 when Storage answers with an error result", async () => {
    await test.db.insert(signs).values(sign({ slug: "a", ...media("a") }));
    state.createSignedUrls.mockResolvedValueOnce({ data: null, error: { message: "bucket missing" } } as never);
    const consoleError = jest.spyOn(console, "error").mockImplementation(() => {});

    const res = await learner.get(API);
    consoleError.mockRestore();

    expect(res.status).toBe(502);
    expect(res.body).toEqual({ status: 502, success: false, message: "Media unavailable" });
  });
});

describe(`GET ${API}/:slug`, () => {
  it("returns one published sign with signed URLs and a single signing call", async () => {
    await test.db.insert(signs).values([sign({ slug: "ka", ...media("ka") }), sign({ slug: "a", sortOrder: 2 })]);

    const res = await learner.get(`${API}/ka`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 200, success: true, message: "Sign fetched successfully" });
    expect(res.body.meta).toBeUndefined();
    expect(Object.keys(res.body.data).sort()).toEqual(RESPONSE_KEYS);
    expect(res.body.data.slug).toBe("ka");
    expect(res.body.data.videoUrl).toBe("https://signed.test/signs/ka/video-0123456789.mp4?token=t");
    expect(state.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(state.createSignedUrls.mock.calls[0][0]).toHaveLength(3);
  });

  it("returns the 404 envelope for an unknown slug, without signing anything", async () => {
    const res = await learner.get(`${API}/xyz`);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ status: 404, success: false, message: "Sign not found" });
    expect(state.createSignedUrls).not.toHaveBeenCalled();
  });

  it("returns 404 for an unpublished sign", async () => {
    await test.db.insert(signs).values(sign({ slug: "ka", isPublished: false, ...media("ka") }));

    const res = await learner.get(`${API}/ka`);

    expect(res.status).toBe(404);
    expect(state.createSignedUrls).not.toHaveBeenCalled();
  });

  it("returns 400 for a malformed slug", async () => {
    const res = await learner.get(`${API}/Not-A-Slug`);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ status: 400, success: false });
  });

  it("returns null URLs for a sign without media", async () => {
    await test.db.insert(signs).values(sign({ slug: "a" }));

    const res = await learner.get(`${API}/a`);

    expect(res.body.data).toMatchObject({ animationUrl: null, posterUrl: null, videoUrl: null });
    expect(state.createSignedUrls).not.toHaveBeenCalled();
  });
});
