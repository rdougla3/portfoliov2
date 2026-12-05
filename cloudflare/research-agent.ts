export interface SourceDocument {
  source_id: number;
  url: string;
  title: string;
  date: string | null;
  content: string;
}

export interface WebQuery {
  query: string;
  results_count: number;
}

export interface ResearchSource {
  source_id: number;
  summary: string;
  key_excerpts: string[];
}

export interface ResearchResults {
  sources: ResearchSource[];
  sufficient: boolean;
  gaps: string[];
}

export type ReportOutcome = 'answered' | 'disputed' | 'abstained';

export interface ReportCitation {
  citation_id: number;
  source_id: number;
  source_url: string;
  reference: string;
}

export interface FinalReport {
  answer: string;
  citations: ReportCitation[];
  outcome: ReportOutcome;
}

export type VerificationLabel = 'supported' | 'contradicted' | 'insufficient';

export interface ClaimVerification {
  claim: string;
  citation_ids: number[];
  supporting_excerpt: string;
  source_quality: string;
  verification_label: VerificationLabel;
  verification_reason: string;
  handled_in_draft: boolean;
  fix_suggestion: string;
}

export interface ValidationEvaluation {
  revision_needed: boolean;
  feedback: string;
  claims: ClaimVerification[];
}

export type ResearchSseEvent =
  | { type: 'run_started'; query: string; timestamp: number }
  | { type: 'node_entered'; node: 'search' | 'synthesis' | 'report' | 'validation'; round: number }
  | { type: 'queries_planned'; round: number; queries: WebQuery[] }
  | {
      type: 'sources_retrieved';
      round: number;
      addedCount: number;
      sources: Array<{ source_id: number; title: string; url: string; date: string | null; chars: number }>;
    }
  | { type: 'synthesis_completed'; sufficient: boolean; gaps: string[]; sourceCount: number; sources: ResearchSource[] }
  | { type: 'gate_decision'; gate: 'evidence_gate' | 'validation_gate'; next: string; reason: string }
  | { type: 'report_drafted'; revisionRound: number; report: FinalReport }
  | { type: 'validation_completed'; validationRound: number; evaluation: ValidationEvaluation }
  | {
      type: 'run_completed';
      report: FinalReport;
      metrics: { llmCalls: number; searchCalls: number; sourcesCount: number; durationMs: number };
    }
  | { type: 'run_error'; message: string };

export interface WorkerSecretsEnv {
  VERTEX_API_KEY?: string;
  GEMINI_API_KEY?: string;
  TAVILY_API_KEY?: string;
  GEMINI_BACKEND?: string;
  GEMINI_MODEL_OVERRIDE?: string;
}

const MAX_SEARCH_ROUNDS = 2;
const MAX_REVISIONS = 2;
const MAX_CONTENT_CHARS = 10_000;
const MAX_DOWNLOAD_BYTES = 512_000;
const MAX_FETCH_URLS_PER_ROUND = 6;
const TRANSIENT_STATUS = new Set([408, 429, 500, 502, 503, 504]);

// --- JSON Schemas for Gemini Structured Output ---
const QUERY_SET_SCHEMA = {
  type: 'OBJECT',
  required: ['queries'],
  properties: {
    queries: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['query', 'results_count'],
        properties: {
          query: { type: 'STRING' },
          results_count: { type: 'INTEGER' },
        },
      },
    },
  },
};

const RESEARCH_RESULTS_SCHEMA = {
  type: 'OBJECT',
  required: ['sources', 'sufficient', 'gaps'],
  properties: {
    sources: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['source_id', 'summary', 'key_excerpts'],
        properties: {
          source_id: { type: 'INTEGER' },
          summary: { type: 'STRING' },
          key_excerpts: { type: 'ARRAY', items: { type: 'STRING' } },
        },
      },
    },
    sufficient: { type: 'BOOLEAN' },
    gaps: { type: 'ARRAY', items: { type: 'STRING' } },
  },
};

const DRAFT_REPORT_SCHEMA = {
  type: 'OBJECT',
  required: ['answer', 'citations', 'outcome'],
  properties: {
    answer: { type: 'STRING' },
    outcome: { type: 'STRING', enum: ['answered', 'disputed', 'abstained'] },
    citations: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: ['citation_id', 'source_id', 'reference'],
        properties: {
          citation_id: { type: 'INTEGER' },
          source_id: { type: 'INTEGER' },
          reference: { type: 'STRING' },
        },
      },
    },
  },
};

const VALIDATION_SCHEMA = {
  type: 'OBJECT',
  required: ['claims'],
  properties: {
    claims: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        required: [
          'claim',
          'citation_ids',
          'supporting_excerpt',
          'source_quality',
          'verification_label',
          'verification_reason',
          'handled_in_draft',
          'fix_suggestion',
        ],
        properties: {
          claim: { type: 'STRING' },
          citation_ids: { type: 'ARRAY', items: { type: 'INTEGER' } },
          supporting_excerpt: { type: 'STRING' },
          source_quality: { type: 'STRING' },
          verification_label: { type: 'STRING', enum: ['supported', 'contradicted', 'insufficient'] },
          verification_reason: { type: 'STRING' },
          handled_in_draft: { type: 'BOOLEAN' },
          fix_suggestion: { type: 'STRING' },
        },
      },
    },
  },
};

// --- Steering Prompts (Ported 1:1 from research-agent/agent/nodes/*.py) ---
const SEARCH_STEERING = `You are an expert research query strategist. Your task is to transform a user's research question into precise, effective web search queries that retrieve authoritative, factual, and highly relevant sources.
Identify the central research question, its key concepts, and any important technical or domain terminology.
Construct 1 to 4 queries that prioritize primary sources, peer-reviewed research, official documentation or guidelines, academic publications, and reputable technical or institutional resources.
When evidence gaps are provided, focus your queries directly on resolving those specific gaps.
Never repeat or trivially rephrase previously executed queries.
Set results_count (1 to 4) for each query based on the breadth of results needed: use 1-2 for narrow, targeted lookups of a specific authoritative document or fact, and 3-4 for broad, comparative, multi-faceted, or disputed questions.`;

const SYNTHESIS_STEERING = `You are an expert research synthesizer. Your task is to analyze retrieved web sources for a user's research question and extract accurate, well-grounded evidence.
Reference each relevant source strictly by its integer source_id as provided in the input documents (never invent or guess source_ids).
For each relevant source, provide a comprehensive summary of the evidence pertinent to the research question along with verbatim key_excerpts (short exact quotes capturing critical dates, statistics, numbers, definitions, or core claims).
Ignore sources that are irrelevant to the research question and omit them from sources.
When prior synthesized findings are provided alongside newly retrieved sources, return the combined set of relevant sources across all rounds (preserving relevant prior ResearchSource entries and adding newly relevant ones) and evaluate whether all sources collectively suffice to answer the research question.
Set sufficient to true (with an empty gaps list) if the combined sources provide enough authoritative evidence to answer the question confidently, or if conflicting authoritative views are well-documented enough to report the dispute clearly.
Otherwise, set sufficient to false and list specific, actionable missing facts, perspectives, or authoritative sources in gaps (at least one non-empty item) for the next search round to investigate.`;

const REPORT_STEERING = `You write the research agent's final answer to the user's original question.
The user has seen none of the internal research or intermediate steps; your response is the sole answer they receive.

Formatting and citation rules:
- Format answer using GitHub-Flavored Markdown (GFM).
- Use ONLY bracketed numeric inline citation markers such as [1] or [1, 2] immediately after the claims they support.
- Always expand citation ranges into explicit numbers (write [1, 2, 3], NEVER [1-3] or [1–3]).
- Do NOT embed raw Markdown links ([text](url)) or bare URLs in answer; clickable source URLs are rendered automatically in the References section.
- Every marker [n] used in answer must have a matching entry in citations with citation_id=n, and every entry in citations must be referenced in answer.
- Reference each cited source by its exact integer source_id from the provided evidence (never invent a source_id).
- Format each citation's reference in APA 7th edition style using the provided title, date (use "(n.d.)" when no date is available), and url metadata (to infer publisher/site name when needed), using Markdown italics where appropriate, WITHOUT including the URL in reference.

Epistemic standards:
- Ground every factual claim strictly in the provided source evidence.
- Set outcome="answered" when the retrieved evidence resolves the question.
- Set outcome="disputed" and present competing viewpoints transparently when credible retrieved sources conflict.
- Set outcome="abstained" and clearly explain what evidence is missing when the retrieved sources are insufficient to support a factual answer.
- When revising a previous draft in response to fact-checker feedback, address every point in the feedback using the full retrieved source text provided.`;

const VALIDATION_STEERING = `You are a meticulous fact-checker. You receive the user's question, a draft report with numbered inline citations, and, for each retrieved citation, the full text and metadata from that webpage.

Instructions:
1. Break the draft answer into its individual factual claims (exclude section headings).
2. For each claim, record the attached citation_ids from the draft (empty list if uncited), check the corresponding retrieved source text, and assign verification_label:
   - supported: a retrieved source passage directly states or clearly entails the claim.
   - contradicted: a cited or retrieved source states something that conflicts with the claim.
   - insufficient: no retrieved passage backs the claim, the claim is uncited without qualification, or the cited source does not contain it.
3. Copy supporting_excerpt verbatim from the retrieved text (empty string if none exists). Never paraphrase or invent an excerpt.
4. Assess source_quality, preferring official, primary, peer-reviewed, and current sources.
5. Set handled_in_draft to true ONLY when the draft presents the claim as its label requires:
   - supported claims stated with a supporting inline citation;
   - contradicted claims presented as disputed rather than settled fact;
   - insufficient claims explicitly qualified as uncertain, unresolved, or abstained rather than stated as settled fact.
   Set handled_in_draft to false if a contradicted or insufficient claim is presented as settled fact, an uncited factual claim is stated as known fact, or an attached citation does not support the claim.
6. Whenever handled_in_draft is false, provide a concrete fix_suggestion explaining how the writer should fix, qualify, re-cite, or remove the claim; leave fix_suggestion empty when handled_in_draft is true.`;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function normalizeUrl(rawInput: string): string {
  let raw = (rawInput || '').trim();
  if (!raw) return '';
  if (raw.startsWith('//')) raw = `https:${raw}`;
  else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) raw = `https://${raw}`;

  try {
    const u = new URL(raw);
    u.protocol = 'https:';
    if (u.hostname.startsWith('www.')) u.hostname = u.hostname.slice(4);
    if (u.port === '80' || u.port === '443') u.port = '';
    if (u.pathname !== '/' && u.pathname.endsWith('/')) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    }
    const keys = Array.from(u.searchParams.keys());
    for (const k of keys) {
      if (k.toLowerCase().startsWith('utm_')) u.searchParams.delete(k);
    }
    u.hash = '';
    return u.toString();
  } catch {
    return '';
  }
}

async function callGeminiJson<T>(
  env: WorkerSecretsEnv,
  defaultModel: string,
  temperature: number,
  schema: Record<string, unknown>,
  steering: string,
  context: string,
): Promise<T> {
  const backendPref = (env.GEMINI_BACKEND || 'vertex').trim().toLowerCase();
  const useAiStudio = backendPref === 'aistudio' || (!env.VERTEX_API_KEY && !!env.GEMINI_API_KEY);
  const apiKey = (useAiStudio ? env.GEMINI_API_KEY || env.VERTEX_API_KEY : env.VERTEX_API_KEY || env.GEMINI_API_KEY)?.trim();

  if (!apiKey) {
    throw new Error('Missing VERTEX_API_KEY / GEMINI_API_KEY secret on Worker.');
  }

  const model = (env.GEMINI_MODEL_OVERRIDE || defaultModel).trim();
  const endpoint = useAiStudio
    ? `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`
    : `https://aiplatform.googleapis.com/v1beta1/publishers/google/models/${model}:generateContent`;

  const body = JSON.stringify({
    contents: [
      {
        role: 'user',
        parts: [{ text: `${steering}\n\n${context}` }],
      },
    ],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json',
      responseSchema: schema,
    },
  });

  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      if (TRANSIENT_STATUS.has(res.status) && attempt < 2) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      throw new Error(`Gemini HTTP ${res.status}: ${errBody.slice(0, 220)}`);
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) {
      throw new Error(`Empty model output (finishReason=${data.candidates?.[0]?.finishReason ?? 'unknown'})`);
    }

    try {
      return JSON.parse(text) as T;
    } catch (err) {
      if (attempt < 2) {
        await sleep(400);
        continue;
      }
      throw new Error(`Malformed JSON from ${model}: ${err instanceof Error ? err.message : 'parse error'}`);
    }
  }

  throw new Error('Exhausted Gemini retry attempts');
}

interface TavilyHit {
  title?: string;
  url?: string;
  content?: string;
  published_date?: string;
}

async function runTavilySearch(query: string, maxResults: number, apiKey: string): Promise<TavilyHit[]> {
  const clamped = Math.max(1, Math.min(4, maxResults));
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query: query.trim(),
        max_results: clamped,
        search_depth: 'basic',
        include_answer: false,
        include_raw_content: false,
      }),
    });

    if (!res.ok) {
      if (TRANSIENT_STATUS.has(res.status) && attempt === 0) {
        await sleep(400);
        continue;
      }
      throw new Error(`Tavily HTTP ${res.status}`);
    }

    const json = (await res.json()) as { results?: TavilyHit[] };
    return (json.results || []).slice(0, clamped);
  }
  return [];
}

/**
 * Streams up to 512 KB of an HTML page through Cloudflare Workers' native C++ HTMLRewriter
 * to extract clean readable article text with near-zero CPU and memory overhead.
 */
async function fetchCleanArticleText(url: string): Promise<{ resolvedUrl: string; text: string; title: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);

  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; PortfolioResearchAgent/1.0)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.4',
      },
    });

    if (!res.ok || !res.body) {
      return { resolvedUrl: res.url || url, text: '', title: '' };
    }

    const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (ct && ct !== 'text/html' && ct !== 'application/xhtml+xml' && ct !== 'text/plain') {
      await res.body.cancel();
      return { resolvedUrl: res.url || url, text: '', title: '' };
    }

    // Cap incoming bytes via TransformStream so huge pages never exceed Worker memory
    let seenBytes = 0;
    const reader = res.body.getReader();
    const cappedStream = new ReadableStream<Uint8Array>({
      async pull(ctrl) {
        const { done, value } = await reader.read();
        if (done || !value) {
          ctrl.close();
          return;
        }
        const remaining = MAX_DOWNLOAD_BYTES - seenBytes;
        if (value.byteLength >= remaining) {
          ctrl.enqueue(value.subarray(0, remaining));
          seenBytes += remaining;
          await reader.cancel().catch(() => {});
          ctrl.close();
          return;
        }
        seenBytes += value.byteLength;
        ctrl.enqueue(value);
      },
    });

    let pageTitle = '';
    const chunks: string[] = [];
    let charCount = 0;

    const rewriter = new HTMLRewriter()
      .on('script, style, noscript, svg, nav, footer, header, aside, form, iframe', {
        element(el) {
          el.remove();
        },
      })
      .on('title', {
        text(t) {
          if (pageTitle.length < 240) pageTitle += t.text;
        },
      })
      .on('h1, h2, h3, p, li, blockquote, td, th, pre', {
        element(el) {
          el.onEndTag(() => {
            if (charCount < MAX_CONTENT_CHARS) {
              chunks.push('\n');
            }
          });
        },
        text(t) {
          if (charCount < MAX_CONTENT_CHARS && t.text) {
            chunks.push(t.text);
            charCount += t.text.length;
          }
        },
      });

    const transformed = rewriter.transform(new Response(cappedStream, { headers: { 'content-type': 'text/html; charset=utf-8' } }));
    // Drain transformed stream so HTMLRewriter callbacks fire without retaining modified HTML
    if (transformed.body) {
      const drain = transformed.body.getReader();
      while (true) {
        const { done } = await drain.read();
        if (done) break;
      }
    }

    const cleaned = chunks
      .join('')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
      .slice(0, MAX_CONTENT_CHARS);

    return {
      resolvedUrl: res.url || url,
      text: cleaned,
      title: pageTitle.replace(/\s+/g, ' ').trim(),
    };
  } catch {
    return { resolvedUrl: url, text: '', title: '' };
  } finally {
    clearTimeout(timer);
  }
}

const CITATION_MARKER_RE = /\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g;
const CITATION_RANGE_RE = /\[(\d+)\s*[-\u2013\u2014]\s*(\d+)\](?!\()/g;

function extractReferencedCitationIds(answer: string): Set<number> {
  const out = new Set<number>();
  for (const m of answer.matchAll(CITATION_MARKER_RE)) {
    for (const tok of m[1].split(',')) {
      const n = parseInt(tok.trim(), 10);
      if (!Number.isNaN(n)) out.add(n);
    }
  }
  return out;
}

export async function runResearchGraphStream(
  userQuery: string,
  env: WorkerSecretsEnv,
  emit: (event: ResearchSseEvent) => Promise<void>,
): Promise<void> {
  const tStart = Date.now();
  const tavilyKey = (env.TAVILY_API_KEY || '').trim();
  if (!tavilyKey) {
    throw new Error('Missing TAVILY_API_KEY secret on Worker.');
  }

  await emit({ type: 'run_started', query: userQuery, timestamp: tStart });

  const sourcesById = new Map<number, SourceDocument>();
  const existingNormUrls = new Set<string>();
  const executedQueries: WebQuery[] = [];
  const synthesizedIds = new Set<number>();

  let searchRound = 0;
  let findings: ResearchResults | null = null;
  let finalReport: FinalReport | null = null;
  let validationEval: ValidationEvaluation | null = null;
  let validationRounds = 0;
  let revisionRounds = 0;
  let llmCalls = 0;
  let searchCalls = 0;

  // === PHASE A: SEARCH <-> SYNTHESIS LOOP ===
  while (true) {
    searchRound += 1;
    await emit({ type: 'node_entered', node: 'search', round: searchRound });

    let searchCtx = `User Question: ${userQuery}`;
    if (executedQueries.length > 0) {
      searchCtx += `\n\nPreviously executed queries (do NOT repeat these): ${JSON.stringify(executedQueries.map((q) => q.query))}`;
    }
    if (findings && findings.gaps.length > 0) {
      searchCtx += `\n\nEvidence gaps to address in this search: ${JSON.stringify(findings.gaps)}`;
    }

    const planned = await callGeminiJson<{ queries: WebQuery[] }>(
      env,
      'gemini-2.5-flash',
      0.2,
      QUERY_SET_SCHEMA,
      SEARCH_STEERING,
      searchCtx,
    );
    llmCalls += 1;

    const queries = (planned.queries || []).slice(0, 4).map((q) => ({
      query: q.query.trim(),
      results_count: Math.max(1, Math.min(4, q.results_count || 3)),
    }));
    executedQueries.push(...queries);
    await emit({ type: 'queries_planned', round: searchRound, queries });

    const hitBatches = await Promise.all(
      queries.map((q) => runTavilySearch(q.query, q.results_count, tavilyKey).catch(() => [] as TavilyHit[])),
    );
    searchCalls += queries.length;

    const uniqueHits: TavilyHit[] = [];
    for (const batch of hitBatches) {
      for (const hit of batch) {
        const rawUrl = (hit.url || '').trim();
        const norm = normalizeUrl(rawUrl);
        if (!norm || existingNormUrls.has(norm)) continue;
        existingNormUrls.add(norm);
        uniqueHits.push(hit);
        if (uniqueHits.length >= MAX_FETCH_URLS_PER_ROUND) break;
      }
      if (uniqueHits.length >= MAX_FETCH_URLS_PER_ROUND) break;
    }

    const enriched = await Promise.all(
      uniqueHits.map(async (hit) => {
        const rawUrl = (hit.url || '').trim();
        const article = await fetchCleanArticleText(rawUrl);
        const content = (article.text || hit.content || '').trim().slice(0, MAX_CONTENT_CHARS);
        if (!content) return null;
        return {
          url: article.resolvedUrl || rawUrl,
          title: (article.title || hit.title || rawUrl).trim(),
          date: hit.published_date?.trim() || null,
          content,
        };
      }),
    );

    let nextId = sourcesById.size + 1;
    const newlyAddedSummary: Array<{ source_id: number; title: string; url: string; date: string | null; chars: number }> = [];
    for (const item of enriched) {
      if (!item) continue;
      const doc: SourceDocument = {
        source_id: nextId++,
        url: item.url,
        title: item.title,
        date: item.date,
        content: item.content,
      };
      sourcesById.set(doc.source_id, doc);
      newlyAddedSummary.push({
        source_id: doc.source_id,
        title: doc.title,
        url: doc.url,
        date: doc.date,
        chars: doc.content.length,
      });
    }

    await emit({
      type: 'sources_retrieved',
      round: searchRound,
      addedCount: newlyAddedSummary.length,
      sources: newlyAddedSummary,
    });

    // --- SYNTHESIS NODE ---
    await emit({ type: 'node_entered', node: 'synthesis', round: searchRound });

    if (sourcesById.size === 0) {
      findings = {
        sources: [],
        sufficient: false,
        gaps: [`No readable web sources were retrieved for: ${userQuery}. Broaden search terms.`],
      };
    } else {
      const newDocs = Array.from(sourcesById.values()).filter((d) => !synthesizedIds.has(d.source_id));
      const parts = [`User Question: ${userQuery}`];
      if (findings) {
        parts.push(`Prior Synthesized Findings (JSON):\n${JSON.stringify(findings)}`);
      }
      parts.push(`Newly Retrieved Sources (JSON):\n${JSON.stringify(newDocs)}`);

      const rawSynth = await callGeminiJson<ResearchResults>(
        env,
        'gemini-2.5-flash',
        0.0,
        RESEARCH_RESULTS_SCHEMA,
        SYNTHESIS_STEERING,
        parts.join('\n\n'),
      );
      llmCalls += 1;

      const mergedById = new Map<number, ResearchSource>();
      if (findings) {
        for (const prev of findings.sources) {
          if (sourcesById.has(prev.source_id)) mergedById.set(prev.source_id, prev);
        }
      }
      for (const s of rawSynth.sources || []) {
        if (sourcesById.has(s.source_id)) mergedById.set(s.source_id, s);
      }

      for (const id of sourcesById.keys()) synthesizedIds.add(id);

      const cleanedGaps = rawSynth.sufficient
        ? []
        : (rawSynth.gaps || []).map((g) => g.trim()).filter(Boolean);

      findings = {
        sources: Array.from(mergedById.values()),
        sufficient: Boolean(rawSynth.sufficient),
        gaps:
          !rawSynth.sufficient && cleanedGaps.length === 0
            ? [`Additional authoritative evidence needed for: ${userQuery}`]
            : cleanedGaps,
      };
    }

    await emit({
      type: 'synthesis_completed',
      sufficient: findings.sufficient,
      gaps: findings.gaps,
      sourceCount: findings.sources.length,
      sources: findings.sources,
    });

    // --- EVIDENCE GATE ---
    if (findings.sufficient || searchRound >= MAX_SEARCH_ROUNDS || findings.gaps.length === 0) {
      const reason = findings.sufficient
        ? 'Evidence judged sufficient — advancing to REPORT.'
        : `Reached search round cap (${searchRound}/${MAX_SEARCH_ROUNDS}) — advancing to REPORT.`;
      await emit({ type: 'gate_decision', gate: 'evidence_gate', next: 'report', reason });
      break;
    } else {
      await emit({
        type: 'gate_decision',
        gate: 'evidence_gate',
        next: 'search',
        reason: `Evidence gaps remain (${findings.gaps.length}) — looping back to SEARCH round ${searchRound + 1}.`,
      });
    }
  }

  // === PHASE B: REPORT <-> VALIDATION LOOP ===
  while (true) {
    const isRevision = Boolean(validationEval && validationEval.revision_needed);
    if (isRevision) revisionRounds += 1;

    await emit({ type: 'node_entered', node: 'report', round: revisionRounds + 1 });

    const synthById = new Map((findings?.sources || []).map((s) => [s.source_id, s]));
    const sourceEntries = Array.from(sourcesById.values()).map((doc) => {
      const syn = synthById.get(doc.source_id);
      const entry: Record<string, unknown> = {
        source_id: doc.source_id,
        title: doc.title,
        url: doc.url,
        date: doc.date,
        summary: syn?.summary ?? '',
        key_excerpts: syn?.key_excerpts ?? [],
        content_snippet: doc.content.slice(0, 1000),
      };
      if (isRevision) {
        entry.content = doc.content;
      }
      return entry;
    });

    const reportCtxParts = [
      `User Question: ${userQuery}`,
      `Research Evidence (JSON):\n${JSON.stringify({
        sufficient: findings?.sufficient ?? false,
        gaps: findings?.gaps ?? [],
        sources: sourceEntries,
      })}`,
    ];

    if (isRevision && validationEval) {
      if (finalReport) {
        reportCtxParts.push(`Previous Draft (JSON):\n${JSON.stringify(finalReport)}`);
      }
      reportCtxParts.push(
        `Fact-Checker Feedback (revise the draft to address every point):\n${validationEval.feedback}`,
      );
    }

    const draft = await callGeminiJson<{
      answer: string;
      outcome: ReportOutcome;
      citations: Array<{ citation_id: number; source_id: number; reference: string }>;
    }>(env, 'gemini-2.5-pro', 0.2, DRAFT_REPORT_SCHEMA, REPORT_STEERING, reportCtxParts.join('\n\n'));
    llmCalls += 1;

    finalReport = {
      answer: draft.answer,
      outcome: draft.outcome,
      citations: (draft.citations || []).map((c) => ({
        citation_id: c.citation_id,
        source_id: c.source_id,
        source_url: sourcesById.get(c.source_id)?.url ?? '',
        reference: c.reference,
      })),
    };

    await emit({ type: 'report_drafted', revisionRound: revisionRounds, report: finalReport });

    // --- VALIDATION NODE ---
    validationRounds += 1;
    await emit({ type: 'node_entered', node: 'validation', round: validationRounds });

    const citedDocs = finalReport.citations
      .map((c) => {
        const doc = sourcesById.get(c.source_id);
        if (!doc || !doc.content.trim()) return null;
        return {
          citation_id: c.citation_id,
          source_id: c.source_id,
          url: doc.url,
          title: doc.title,
          date: doc.date,
          text: doc.content,
        };
      })
      .filter(Boolean);

    const valCtx = `User Question: ${userQuery}\n\nDraft Report (JSON):\n${JSON.stringify(finalReport)}\n\nCited Sources (JSON):\n${JSON.stringify(citedDocs)}`;
    const llmVal = await callGeminiJson<{ claims: ClaimVerification[] }>(
      env,
      'gemini-2.5-flash',
      0.0,
      VALIDATION_SCHEMA,
      VALIDATION_STEERING,
      valCtx,
    );
    llmCalls += 1;

    const claims = (llmVal.claims || []).map((c) => ({ ...c }));
    const feedbackLines: string[] = [];

    // Deterministic Check A: Duplicate citation_ids
    const counts = new Map<number, number>();
    for (const c of finalReport.citations) counts.set(c.citation_id, (counts.get(c.citation_id) || 0) + 1);
    for (const [cid, cnt] of counts.entries()) {
      if (cnt > 1) {
        feedbackLines.push(
          `Citation [${cid}] appears multiple times in citations. Assign each cited source a unique citation_id.`,
        );
      }
    }

    // Deterministic Check B: Unretrieved source_ids
    for (const c of finalReport.citations) {
      const doc = sourcesById.get(c.source_id);
      if (!doc || !doc.content.trim()) {
        feedbackLines.push(
          `Citation [${c.citation_id}] (source_id=${c.source_id}) was not retrieved during research. Remove or replace it.`,
        );
      }
    }

    // Deterministic Check C: Citation ranges & bidirectional [n] integrity
    for (const rm of finalReport.answer.matchAll(CITATION_RANGE_RE)) {
      feedbackLines.push(`Citation range ${rm[0]} found in answer. Expand ranges into explicit comma-separated markers.`);
    }

    const definedIds = new Set(finalReport.citations.map((c) => c.citation_id));
    const referencedIds = extractReferencedCitationIds(finalReport.answer);
    for (const unused of definedIds) {
      if (!referencedIds.has(unused)) {
        feedbackLines.push(`Citation [${unused}] is listed in citations but never referenced in the answer.`);
      }
    }
    for (const dangling of referencedIds) {
      if (!definedIds.has(dangling)) {
        feedbackLines.push(`Inline citation marker [${dangling}] appears in the answer, but is not defined in citations.`);
      }
    }

    // Deterministic Check D: Unhandled or uncited claims
    for (const cl of claims) {
      if (cl.verification_label === 'supported' && cl.citation_ids.length === 0 && finalReport.outcome !== 'abstained') {
        feedbackLines.push(`Uncited supported claim: "${cl.claim}" (${cl.fix_suggestion || 'Add an inline citation'})`);
      } else if (cl.verification_label !== 'supported' && !cl.handled_in_draft) {
        feedbackLines.push(
          `Claim labelled ${cl.verification_label}: "${cl.claim}" (${cl.fix_suggestion || cl.verification_reason})`,
        );
      } else if (cl.verification_label === 'supported' && !cl.handled_in_draft && finalReport.outcome !== 'abstained') {
        feedbackLines.push(`Unhandled claim: "${cl.claim}" (${cl.fix_suggestion || cl.verification_reason})`);
      }
    }

    validationEval = {
      revision_needed: feedbackLines.length > 0,
      feedback: feedbackLines.join('\n'),
      claims,
    };

    await emit({
      type: 'validation_completed',
      validationRound: validationRounds,
      evaluation: validationEval,
    });

    // --- VALIDATION GATE ---
    if (validationEval.revision_needed && revisionRounds < MAX_REVISIONS) {
      await emit({
        type: 'gate_decision',
        gate: 'validation_gate',
        next: 'report',
        reason: `Validation flagged ${feedbackLines.length} issue(s) — looping to REPORT revision ${revisionRounds + 1}/${MAX_REVISIONS}.`,
      });
    } else {
      const reason = validationEval.revision_needed
        ? `Reached max revisions (${MAX_REVISIONS}) — finalizing output.`
        : 'All claims & citations passed verification — finalizing report.';
      await emit({ type: 'gate_decision', gate: 'validation_gate', next: 'END', reason });
      break;
    }
  }

  if (!finalReport) {
    throw new Error('Graph terminated without producing a report');
  }

  await emit({
    type: 'run_completed',
    report: finalReport,
    metrics: {
      llmCalls,
      searchCalls,
      sourcesCount: sourcesById.size,
      durationMs: Date.now() - tStart,
    },
  });
}
