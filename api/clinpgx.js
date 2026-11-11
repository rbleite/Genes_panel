// ClinPGx (formerly PharmGKB) REST API — documented at https://api.clinpgx.org/swagger/
// (spec: https://api.clinpgx.org/openapi.json). Endpoints used, all GET + JSON:
//   /v1/data/gene?symbol=…                                    gene record (ClinPGx ID, name)
//   /v1/data/guidelineAnnotation?relatedGenes.accessionId=…   CPIC/DPWG/… guideline annotations
//   /v1/data/summaryAnnotation?location.genes.symbol=…        clinical annotations (levels 1A–4)
//   /v1/data/label?relatedGenes.accessionId=…                 drug-label annotations (FDA/EMA/…)
// "No results" comes back as 404 with the message "No results matching criteria.".
//
// Privacy: the only value taken from the request and sent upstream is the gene
// symbol. The accession ID used in two of the queries is ClinPGx's own, read
// from its answer to the first one.
//
// ClinPGx asks for at most 2 requests per second (429 beyond that), so each
// lookup starts its requests at least 500 ms apart, and complete answers are
// cached by the Vercel CDN for a day. A lookup takes ~3–5 s (the clinical
// annotations query alone can take 4 s); if a follow-up query fails or times
// out, the answer is still returned, with that count marked "indisponível".

const DEFAULT_API_BASE = 'https://api.clinpgx.org';
const SITE = 'https://www.clinpgx.org';

// Exposed so the tests can shorten the waits; production uses these values.
export const limits = {
  minIntervalMs: 500, // ClinPGx: "please limit requests to 2 per second"
  // Whole lookup. Must stay below the browser's wait for this endpoint (15 s,
  // src/App.jsx) and the function's maxDuration (15 s, vercel.json).
  timeoutMs: 12000,
};

// HGNC-style symbols only (letters, digits, '-', '.', '_'). Anything else is
// refused before any request is made, so free text never leaves the server.
const SYMBOL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/;
const CLINICAL_LEVELS = ['1A', '1B', '2A', '2B', '3', '4'];
const GUIDELINE_FIRST = ['CPIC', 'DPWG'];
const LABEL_FIRST = ['EMA', 'FDA'];

// ClinPGx matches symbols case-sensitively. HGNC symbols are upper case except
// the "orf" in open-reading-frame genes (e.g. C10orf11).
function normaliseSymbol(gene) {
  return gene.toUpperCase().replace(/^(C(?:\d+|X|Y))ORF(\d+)$/, '$1orf$2');
}

function apiRoot() {
  // CLINPGX_API_BASE keeps its old meaning: the host, without /v1.
  const base = (process.env.CLINPGX_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, '').replace(/\/v1$/, '');
  return `${base}/v1`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Reserves start slots `intervalMs` apart, in call order.
function makePacer(intervalMs) {
  let next = 0;
  return async () => {
    const now = Date.now();
    const wait = Math.max(0, next - now);
    next = Math.max(now, next) + intervalMs;
    if (wait) await sleep(wait);
  };
}

async function getJson(url, signal) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, signal });
  const payload = await response.json().catch(() => null);
  const messages = (payload?.data?.errors || []).map((e) => e?.message).filter(Boolean);
  return {
    ok: response.ok && Array.isArray(payload?.data),
    status: response.status,
    data: Array.isArray(payload?.data) ? payload.data : null,
    noResults: response.status === 404 && messages.some((m) => /no results matching/i.test(m)),
    messages,
  };
}

// A follow-up list: [] when ClinPGx has none, null when it could not be read.
async function settleList(request) {
  try {
    const result = await request;
    if (result.ok) return result.data;
    if (result.noResults) return [];
    return null;
  } catch {
    return null;
  }
}

// "Annotation of CPIC Clinical Guideline for …" / "Annotation of EMA Drug Label for …".
// view=min carries only the name; view=base also has `source`, but is ~100× larger.
function sourceOf(item) {
  if (item?.source) return String(item.source);
  const match = String(item?.name || '').match(/^Annotation of (.+?) (?:Clinical Guideline|Drug Label)\b/);
  return match ? match[1] : 'outra';
}

function countBy(items, keyOf) {
  const counts = {};
  for (const item of items) {
    const key = keyOf(item);
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

function formatSources(counts, first) {
  const rank = (s) => (first.includes(s) ? first.indexOf(s) : first.length);
  return Object.entries(counts)
    .sort(([a, x], [b, y]) => rank(a) - rank(b) || y - x || a.localeCompare(b))
    .map(([source, n]) => `${source} ${n}`)
    .join(', ');
}

function formatLevels(levels) {
  const parts = Object.entries(levels)
    .sort(([a], [b]) => {
      const ia = CLINICAL_LEVELS.indexOf(a);
      const ib = CLINICAL_LEVELS.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    })
    .map(([level, n]) => `${level}: ${n}`);
  return `níveis ${parts.join(', ')}`;
}

function phrase(n, singular, plural, detail) {
  if (n === null) return `${plural}: indisponível`;
  if (n === 0) return `sem ${plural}`;
  return `${n} ${n === 1 ? singular : plural}${detail ? ` (${detail})` : ''}`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const gene = String(req.query?.gene || '').trim();
  if (!gene) {
    return res.status(400).json({ error: 'Parâmetro gene é obrigatório.' });
  }
  if (!SYMBOL_RE.test(gene)) {
    return res.status(400).json({ error: 'Símbolo de gene inválido.' });
  }

  const symbol = normaliseSymbol(gene);
  const url = `${SITE}/search?query=${encodeURIComponent(symbol)}`;
  const root = apiRoot();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  const paced = makePacer(limits.minIntervalMs);
  const get = async (path, params) => {
    await paced();
    return getJson(`${root}${path}?${new URLSearchParams(params)}`, controller.signal);
  };

  try {
    let lookup;
    try {
      lookup = await get('/data/gene', { symbol, view: 'min' });
    } catch (error) {
      const aborted = error?.name === 'AbortError';
      return res.status(aborted ? 504 : 502).json({
        error: aborted
          ? `ClinPGx não respondeu em ${limits.timeoutMs / 1000}s.`
          : 'Não foi possível contactar o ClinPGx.',
        details: error instanceof Error ? error.message : String(error),
      });
    }

    if (lookup.noResults) {
      res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=86400');
      return res.status(200).json({
        source: 'ClinPGx',
        query: { gene },
        found: false,
        complete: true,
        summary: `Sem entrada ClinPGx encontrada para ${symbol}.`,
        guidelineAnnotationCount: 0,
        clinicalAnnotationCount: 0,
        drugLabelCount: 0,
        url,
        raw: null,
      });
    }

    if (lookup.status === 429) {
      return res.status(429).json({
        error: 'O ClinPGx limitou os pedidos (máximo de 2 por segundo). Tenta novamente dentro de instantes.',
      });
    }

    const record = lookup.ok
      ? lookup.data.find((g) => g?.symbol === symbol) || lookup.data[0]
      : null;
    if (!record?.id) {
      return res.status(502).json({
        error: 'Falha ao consultar ClinPGx.',
        status: lookup.status,
        details: lookup.messages.length ? lookup.messages : undefined,
      });
    }

    // Slowest query first: the pacer starts them in this order.
    const [clinical, guidelines, labels] = await Promise.all([
      settleList(get('/data/summaryAnnotation', { 'location.genes.symbol': record.symbol || symbol, view: 'min' })),
      settleList(get('/data/guidelineAnnotation', { 'relatedGenes.accessionId': record.id, view: 'min' })),
      settleList(get('/data/label', { 'relatedGenes.accessionId': record.id, view: 'min' })),
    ]);

    const guidelineSources = guidelines && countBy(guidelines, sourceOf);
    const clinicalLevels = clinical && countBy(clinical, (a) => a?.levelOfEvidence?.term || '?');
    const labelSources = labels && countBy(labels, sourceOf);
    const complete = guidelines !== null && clinical !== null && labels !== null;

    const name = record.name ? `${record.symbol || symbol} (${record.name})` : record.symbol || symbol;
    const parts = [
      phrase(guidelines?.length ?? null, 'anotação de guideline', 'anotações de guidelines',
        guidelineSources && formatSources(guidelineSources, GUIDELINE_FIRST)),
      phrase(clinical?.length ?? null, 'anotação clínica', 'anotações clínicas',
        clinicalLevels && formatLevels(clinicalLevels)),
      phrase(labels?.length ?? null, 'anotação de rótulo de medicamento', 'anotações de rótulos de medicamentos',
        labelSources && formatSources(labelSources, LABEL_FIRST)),
    ];

    if (complete) res.setHeader('Cache-Control', 's-maxage=86400, stale-while-revalidate=86400');
    return res.status(200).json({
      source: 'ClinPGx',
      query: { gene },
      found: true,
      complete,
      gene: { id: record.id, symbol: record.symbol || symbol, name: record.name || null },
      summary: `${name}: ${parts.join('; ')}.`,
      guidelineAnnotationCount: guidelines?.length ?? null,
      guidelineSources,
      clinicalAnnotationCount: clinical?.length ?? null,
      clinicalAnnotationLevels: clinicalLevels,
      drugLabelCount: labels?.length ?? null,
      drugLabelSources: labelSources,
      url,
      raw: {
        gene: record,
        guidelineAnnotations: guidelines ? guidelines.map(({ id, name: title }) => ({ id, name: title })) : null,
      },
    });
  } catch (error) {
    return res.status(500).json({
      error: 'Erro inesperado ao consultar ClinPGx.',
      details: error instanceof Error ? error.message : String(error),
    });
  } finally {
    clearTimeout(timer);
  }
}
