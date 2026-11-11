import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import handler, { limits } from "./clinpgx.js";

/** Minimal Vercel-style res double. */
function makeRes() {
  const res = { code: 200, headers: {} };
  res.status = (c) => ((res.code = c), res);
  res.json = (b) => ((res.body = b), res);
  res.setHeader = (k, v) => ((res.headers[k] = v), res);
  return res;
}

// Shapes as returned by https://api.clinpgx.org/v1 with view=min (2026-11-11).
const GENE = { objCls: "Gene", id: "PA145", symbol: "DPYD", name: "dihydropyrimidine dehydrogenase" };
const GUIDELINES = [
  { objCls: "GuidelineAnnotation", id: "PA166109594", name: "Annotation of CPIC Clinical Guideline for capecitabine and DPYD" },
  { objCls: "GuidelineAnnotation", id: "PA166122686", name: "Annotation of CPIC Clinical Guideline for fluorouracil and DPYD" },
  { objCls: "GuidelineAnnotation", id: "PA166104963", name: "Annotation of DPWG Clinical Guideline for capecitabine and DPYD" },
];
const CLINICAL = [
  { accessionId: "PA166153760", levelOfEvidence: { term: "1A" }, name: "rs3918290 (DPYD); capecitabine" },
  { accessionId: "PA166153761", levelOfEvidence: { term: "1A" }, name: "rs55886062 (DPYD); fluorouracil" },
  { accessionId: "PA166169507", levelOfEvidence: { term: "3" }, name: "rs3918290 (DPYD); fluorouracil" },
];
const LABELS = [
  { objCls: "LabelAnnotation", id: "PA166104802", name: "Annotation of FDA Drug Label for capecitabine and DPYD" },
  { objCls: "LabelAnnotation", id: "PA166104807", name: "Annotation of FDA Drug Label for fluorouracil and DPYD" },
  { objCls: "LabelAnnotation", id: "PA166127700", name: "Annotation of EMA Drug Label for capecitabine and DPYD" },
];

const found = (data) => ({ status: 200, payload: { data, status: "success" } });
const NO_RESULTS = {
  status: 404,
  payload: { status: "fail", data: { errors: [{ message: "No results matching criteria." }] } },
};

/** Routes each request by its /v1/data/<resource> path. */
function mockClinPGx(overrides = {}) {
  const routes = {
    gene: found([GENE]),
    guidelineAnnotation: found(GUIDELINES),
    summaryAnnotation: found(CLINICAL),
    label: found(LABELS),
    ...overrides,
  };
  global.fetch = vi.fn(async (url) => {
    const resource = new URL(url).pathname.replace(/^\/v1\/data\//, "");
    const route = routes[resource];
    if (route instanceof Error) throw route;
    if (!route) throw new Error(`unexpected request: ${url}`);
    return {
      ok: route.status >= 200 && route.status < 300,
      status: route.status,
      json: async () => route.payload,
    };
  });
}

const requested = () => global.fetch.mock.calls.map(([url]) => new URL(url));

async function call(gene, method = "GET") {
  const res = makeRes();
  await handler({ method, query: { gene } }, res);
  return res;
}

const DEFAULT_LIMITS = { ...limits };

beforeEach(() => {
  vi.restoreAllMocks();
  limits.minIntervalMs = 0; // no real waits in tests; pacing has its own test
});

afterEach(() => {
  Object.assign(limits, DEFAULT_LIMITS);
  vi.unstubAllEnvs();
  delete global.fetch;
});

describe("clinpgx handler — request validation", () => {
  it("rejects non-GET with 405 and an Allow header", async () => {
    const res = await call("DPYD", "POST");
    expect(res.code).toBe(405);
    expect(res.headers.Allow).toBe("GET");
  });

  it("rejects a missing gene with 400", async () => {
    const res = await call("");
    expect(res.code).toBe(400);
    expect(res.body.error).toMatch(/obrigatório/i);
  });

  it("rejects anything that is not a gene symbol with 400", async () => {
    for (const bad of ["Maria Silva", "DPYD;CYP2D6", "../gene", "123456789 Lisboa"]) {
      const res = await call(bad);
      expect(res.code, bad).toBe(400);
      expect(res.body.error).toMatch(/inválido/i);
    }
  });

  it("does not call the upstream API when validation fails", async () => {
    global.fetch = vi.fn();
    await call("");
    await call("Maria Silva");
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

describe("clinpgx handler — requests sent to ClinPGx", () => {
  it("uses the documented v1 endpoints on api.clinpgx.org", async () => {
    mockClinPGx();
    await call("DPYD");
    const urls = requested();
    expect(urls.map((u) => `${u.origin}${u.pathname}`)).toEqual([
      "https://api.clinpgx.org/v1/data/gene",
      "https://api.clinpgx.org/v1/data/summaryAnnotation",
      "https://api.clinpgx.org/v1/data/guidelineAnnotation",
      "https://api.clinpgx.org/v1/data/label",
    ]);
    expect(urls[0].searchParams.get("symbol")).toBe("DPYD");
    expect(urls[1].searchParams.get("location.genes.symbol")).toBe("DPYD");
    expect(urls[2].searchParams.get("relatedGenes.accessionId")).toBe("PA145");
    expect(urls[3].searchParams.get("relatedGenes.accessionId")).toBe("PA145");
  });

  it("sends nothing but the gene symbol (and ClinPGx's own gene ID)", async () => {
    // Privacy notice (AboutPrivacyModal): only the gene symbol goes to ClinPGx.
    mockClinPGx();
    await call("DPYD");
    for (const url of requested()) {
      for (const [key, value] of url.searchParams) {
        expect(["DPYD", "PA145", "min"], `${key}=${value}`).toContain(value);
      }
    }
    for (const [, init] of global.fetch.mock.calls) {
      expect(init.method ?? "GET").toBe("GET");
      expect(init.body).toBeUndefined();
      expect(init.headers).toEqual({ Accept: "application/json" });
    }
  });

  it("normalises the symbol to HGNC case (ClinPGx is case-sensitive)", async () => {
    mockClinPGx();
    await call("dpyd");
    expect(requested()[0].searchParams.get("symbol")).toBe("DPYD");

    mockClinPGx({ gene: NO_RESULTS });
    await call("c10orf11");
    expect(requested()[0].searchParams.get("symbol")).toBe("C10orf11");
  });

  it("honours CLINPGX_API_BASE given as a host, with or without /v1", async () => {
    for (const base of ["https://api-beta.clinpgx.org", "https://api-beta.clinpgx.org/v1/"]) {
      vi.stubEnv("CLINPGX_API_BASE", base);
      mockClinPGx({ gene: NO_RESULTS });
      await call("DPYD");
      expect(String(requested()[0])).toBe("https://api-beta.clinpgx.org/v1/data/gene?symbol=DPYD&view=min");
    }
  });

  it("starts its requests at least minIntervalMs apart (ClinPGx: max. 2/s)", async () => {
    limits.minIntervalMs = 40;
    const starts = [];
    mockClinPGx();
    const routed = global.fetch.getMockImplementation();
    global.fetch.mockImplementation(async (...args) => {
      starts.push(performance.now());
      return routed(...args);
    });
    await call("DPYD");
    expect(starts).toHaveLength(4);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(35); // timer jitter
    }
  });
});

describe("clinpgx handler — successful response", () => {
  beforeEach(() => mockClinPGx());

  it("keeps the shape the UI expects", async () => {
    const { code, body } = await call("DPYD");
    expect(code).toBe(200);
    expect(body).toMatchObject({ source: "ClinPGx", query: { gene: "DPYD" } });
    expect(typeof body.summary).toBe("string");
    expect(body.url).toBe("https://www.clinpgx.org/search?query=DPYD");
    expect(body.raw.gene).toEqual(GENE);
  });

  it("counts guideline, clinical and drug-label annotations", async () => {
    const { body } = await call("DPYD");
    expect(body).toMatchObject({
      found: true,
      complete: true,
      gene: { id: "PA145", symbol: "DPYD", name: "dihydropyrimidine dehydrogenase" },
      guidelineAnnotationCount: 3,
      guidelineSources: { CPIC: 2, DPWG: 1 },
      clinicalAnnotationCount: 3,
      clinicalAnnotationLevels: { "1A": 2, 3: 1 },
      drugLabelCount: 3,
      drugLabelSources: { EMA: 1, FDA: 2 },
    });
    expect(body.raw.guidelineAnnotations).toHaveLength(3);
  });

  it("summarises name and counts in Portuguese", async () => {
    const { body } = await call("DPYD");
    expect(body.summary).toBe(
      "DPYD (dihydropyrimidine dehydrogenase): 3 anotações de guidelines (CPIC 2, DPWG 1); " +
        "3 anotações clínicas (níveis 1A: 2, 3: 1); " +
        "3 anotações de rótulos de medicamentos (EMA 1, FDA 2).",
    );
  });

  it("lets the CDN cache a complete answer", async () => {
    const { headers } = await call("DPYD");
    expect(headers["Cache-Control"]).toMatch(/s-maxage=\d+/);
  });
});

describe("clinpgx handler — partial and empty answers", () => {
  it("reports zero when ClinPGx has no annotations of a kind", async () => {
    mockClinPGx({ label: NO_RESULTS });
    const { code, body } = await call("DPYD");
    expect(code).toBe(200);
    expect(body.drugLabelCount).toBe(0);
    expect(body.complete).toBe(true);
    expect(body.summary).toContain("sem anotações de rótulos de medicamentos");
  });

  it("still answers when one follow-up query fails, marking it unavailable", async () => {
    mockClinPGx({ summaryAnnotation: { status: 500, payload: {} } });
    const { code, body, headers } = await call("DPYD");
    expect(code).toBe(200);
    expect(body.complete).toBe(false);
    expect(body.clinicalAnnotationCount).toBeNull();
    expect(body.guidelineAnnotationCount).toBe(3);
    expect(body.summary).toContain("anotações clínicas: indisponível");
    expect(headers["Cache-Control"]).toBeUndefined(); // do not cache a partial answer
  });

  it("returns 200 'sem entrada' for a gene ClinPGx does not know, without follow-ups", async () => {
    mockClinPGx({ gene: NO_RESULTS });
    const { code, body } = await call("CD74");
    expect(code).toBe(200);
    expect(body.found).toBe(false);
    expect(body.summary).toMatch(/sem entrada clinpgx/i);
    expect(body.url).toBe("https://www.clinpgx.org/search?query=CD74");
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

describe("clinpgx handler — upstream failures", () => {
  it("returns 502 with a message when the gene lookup fails", async () => {
    mockClinPGx({ gene: { status: 503, payload: {} } });
    const { code, body } = await call("DPYD");
    expect(code).toBe(502);
    expect(body.error).toMatch(/falha ao consultar clinpgx/i);
    expect(body.status).toBe(503);
  });

  it("does not mistake a moved endpoint (plain 404) for 'gene not found'", async () => {
    // The old handler guessed paths; a wrong path must surface as an error,
    // not as an empty "sem entrada" answer for every gene.
    mockClinPGx({
      gene: { status: 404, payload: { status: "fail", data: { errors: [{ message: "HTTP 404 Not Found" }] } } },
    });
    const { code, body } = await call("DPYD");
    expect(code).toBe(502);
    expect(body.details).toEqual(["HTTP 404 Not Found"]);
  });

  it("returns 502 when the API answers 200 without a data array", async () => {
    mockClinPGx({ gene: { status: 200, payload: { status: "success" } } });
    const { code } = await call("DPYD");
    expect(code).toBe(502);
  });

  it("passes on ClinPGx's rate limit as 429 with an explanation", async () => {
    mockClinPGx({ gene: { status: 429, payload: {} } });
    const { code, body } = await call("DPYD");
    expect(code).toBe(429);
    expect(body.error).toMatch(/2 por segundo/);
  });

  it("returns 502 when ClinPGx cannot be reached", async () => {
    mockClinPGx({ gene: new TypeError("fetch failed") });
    const { code, body } = await call("DPYD");
    expect(code).toBe(502);
    expect(body.error).toMatch(/contactar o clinpgx/i);
    expect(body.details).toBe("fetch failed");
  });

  it("returns 504 when the lookup is aborted by the timeout", async () => {
    mockClinPGx({ gene: Object.assign(new Error("aborted"), { name: "AbortError" }) });
    const { code, body } = await call("DPYD");
    expect(code).toBe(504);
    expect(body.error).toMatch(/não respondeu/i);
  });
});
