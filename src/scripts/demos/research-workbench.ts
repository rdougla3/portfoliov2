import doubleChevron from '../../icons/double-chevron.svg?raw';
import type {
  ClaimVerification,
  FinalReport,
  ResearchSource,
  ResearchSseEvent,
} from '../../../cloudflare/research-agent';
import { RESEARCH_REPLAYS } from '../../data/research-replays';
import { clearStoredAccessPass, getStoredAccessPass, setStoredAccessPass } from '../state/access-pass-client';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(raw: string): string {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

/**
 * Safely renders escaped GFM subset (paragraphs, bullets, bold, italics, and interactive [n] citation pills)
 * without ever trusting raw HTML from scraped pages or model outputs.
 */
function renderSafeReportHtml(markdown: string): string {
  const escaped = escapeHtml(markdown);
  const withInline = escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (_match, nums: string) => {
      return nums
        .split(',')
        .map((n) => {
          const id = n.trim();
          return `<a href="#cite-${id}" class="cite-pill osd-mono" data-cite-jump="${id}">[${id}]</a>`;
        })
        .join('');
    });

  const blocks = withInline.split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.trim().split('\n');
      if (lines.every((l) => /^[-*]\s+/.test(l.trim()) || /^\d+\.\s+/.test(l.trim()))) {
        const items = lines
          .map((l) => l.trim().replace(/^([-*]|\d+\.)\s+/, ''))
          .map((item) => `<li>${item}</li>`)
          .join('');
        return `<ul>${items}</ul>`;
      }
      return `<p>${lines.join('<br>')}</p>`;
    })
    .join('');
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => window.setTimeout(r, ms));
}

export function initResearchWorkbench(): void {
  const root = document.querySelector<HTMLElement>('[data-research-workbench]');
  if (!root || root.dataset.bound === 'true') return;
  root.dataset.bound = 'true';

  // Auth & Quota UI
  const authBadge = root.querySelector<HTMLElement>('[data-ra-auth-badge]')!;
  const authNote = root.querySelector<HTMLElement>('[data-ra-auth-note]')!;
  const togglePassBtn = root.querySelector<HTMLButtonElement>('[data-ra-toggle-pass]')!;
  const passDrawer = root.querySelector<HTMLElement>('[data-ra-pass-drawer]')!;
  const passInput = root.querySelector<HTMLInputElement>('[data-ra-pass-input]')!;
  const savePassBtn = root.querySelector<HTMLButtonElement>('[data-ra-save-pass]')!;
  const clearPassBtn = root.querySelector<HTMLButtonElement>('[data-ra-clear-pass]')!;

  // Live Query Form & Replay Bar
  const queryInput = root.querySelector<HTMLInputElement>('[data-ra-query]')!;
  const liveRunBtn = root.querySelector<HTMLButtonElement>('[data-ra-run-live]')!;
  const replayBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-ra-replay]'));

  // Graph SVG Nodes & Loopback Arcs
  const nodeEls: Record<string, HTMLElement | null> = {
    search: root.querySelector('[data-gnode="search"]'),
    synthesis: root.querySelector('[data-gnode="synthesis"]'),
    report: root.querySelector('[data-gnode="report"]'),
    validation: root.querySelector('[data-gnode="validation"]'),
  };
  const loopEvidence = root.querySelector<SVGElement>('[data-gloop="evidence"]');
  const loopValidation = root.querySelector<SVGElement>('[data-gloop="validation"]');
  const gateStatusEl = root.querySelector<HTMLElement>('[data-ra-gate-status]')!;
  const metricsEl = root.querySelector<HTMLElement>('[data-ra-metrics]')!;

  // Output Panes & Tabs
  const outcomeBadge = root.querySelector<HTMLElement>('[data-ra-outcome]')!;
  const reportBody = root.querySelector<HTMLElement>('[data-ra-report]')!;
  const citationsList = root.querySelector<HTMLElement>('[data-ra-citations]')!;
  const tabBtns = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-ra-tab]'));
  const logPane = root.querySelector<HTMLElement>('[data-ra-pane="log"]')!;
  const claimsPane = root.querySelector<HTMLElement>('[data-ra-pane="claims"]')!;
  const sourcesPane = root.querySelector<HTMLElement>('[data-ra-pane="sources"]')!;

  let liveAuthorized = false;
  let running = false;
  let activeRunToken = 0;

  const retrievedSources = new Map<number, { title: string; url: string; date: string | null; chars: number }>();
  const synthSummaries = new Map<number, ResearchSource>();

  function setActiveNode(nodeName: string | null): void {
    for (const [k, el] of Object.entries(nodeEls)) {
      if (!el) continue;
      el.classList.toggle('is-active', k === nodeName);
      if (k === nodeName) el.classList.add('was-visited');
    }
  }

  function resetVisualState(questionText: string): void {
    retrievedSources.clear();
    synthSummaries.clear();
    for (const el of Object.values(nodeEls)) {
      el?.classList.remove('is-active', 'was-visited');
    }
    loopEvidence?.classList.remove('is-pulsing');
    loopValidation?.classList.remove('is-pulsing');
    gateStatusEl.textContent = 'INITIALIZING GRAPH // START → SEARCH';
    metricsEl.textContent = 'LLM: 0 · TAVILY: 0 · SOURCES: 0';
    outcomeBadge.textContent = 'IN PROGRESS';
    outcomeBadge.dataset.outcome = 'pending';
    reportBody.innerHTML = `<p class="ra-placeholder">Executing multi-agent research cycle for:<br><strong>${escapeHtml(questionText)}</strong></p>`;
    citationsList.replaceChildren();
    logPane.replaceChildren();
    claimsPane.innerHTML = '<p class="ra-empty">Awaiting VALIDATION node fact-check…</p>';
    sourcesPane.innerHTML = '<p class="ra-empty">Awaiting SEARCH node retrieval…</p>';
  }

  function appendLog(tag: string, text: string, tone: 'normal' | 'warn' | 'crit' = 'normal'): void {
    const row = document.createElement('div');
    row.className = `ra-log-row tone-${tone}`;
    row.innerHTML = `<span class="osd-mono ra-log-tag">${escapeHtml(tag)}</span><span>${escapeHtml(text)}</span>`;
    logPane.appendChild(row);
    logPane.scrollTop = logPane.scrollHeight;
  }

  function renderSourcesPane(): void {
    if (retrievedSources.size === 0) return;
    sourcesPane.replaceChildren();
    for (const [sid, src] of retrievedSources.entries()) {
      const syn = synthSummaries.get(sid);
      const card = document.createElement('div');
      card.className = 'ra-src-card';
      const safeUrl = safeHttpUrl(src.url);
      const titleHtml = safeUrl
        ? `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(src.title)} ${doubleChevron}</a>`
        : escapeHtml(src.title);
      const excerptsHtml =
        syn && syn.key_excerpts.length > 0
          ? `<blockquote class="ra-excerpt">“${escapeHtml(syn.key_excerpts[0])}”</blockquote>`
          : '';
      card.innerHTML = `
        <div class="ra-src-top osd-mono">
          <span>[SOURCE #${sid}]</span>
          <span>${src.date ? escapeHtml(src.date) + ' · ' : ''}${src.chars.toLocaleString()} chars</span>
        </div>
        <div class="ra-src-title">${titleHtml}</div>
        ${syn ? `<p class="ra-src-sum">${escapeHtml(syn.summary)}</p>` : ''}
        ${excerptsHtml}
      `;
      sourcesPane.appendChild(card);
    }
  }

  function renderClaimsPane(claims: ClaimVerification[], feedback: string): void {
    claimsPane.replaceChildren();
    if (feedback) {
      const fb = document.createElement('div');
      fb.className = 'ra-feedback-banner';
      fb.innerHTML = `<strong>FACT-CHECKER REVISION ORDER:</strong><p>${escapeHtml(feedback)}</p>`;
      claimsPane.appendChild(fb);
    }
    if (!claims.length) {
      const p = document.createElement('p');
      p.className = 'ra-empty';
      p.textContent = 'No individual factual claims extracted.';
      claimsPane.appendChild(p);
      return;
    }

    for (const c of claims) {
      const item = document.createElement('div');
      const ok = c.verification_label === 'supported' && c.handled_in_draft;
      item.className = `ra-claim-card ${ok ? 'is-ok' : 'is-flagged'}`;
      const cites = c.citation_ids.length ? c.citation_ids.map((n) => `[${n}]`).join(', ') : 'UNCITED';
      item.innerHTML = `
        <div class="ra-claim-head osd-mono">
          <span class="claim-pill ${escapeHtml(c.verification_label)}">${escapeHtml(c.verification_label.toUpperCase())}</span>
          <span>CITES: ${escapeHtml(cites)} · ${escapeHtml(c.source_quality || 'Source check')}</span>
        </div>
        <p class="ra-claim-text">${escapeHtml(c.claim)}</p>
        ${c.supporting_excerpt ? `<blockquote class="ra-excerpt">“${escapeHtml(c.supporting_excerpt)}”</blockquote>` : ''}
        ${!c.handled_in_draft && c.fix_suggestion ? `<p class="ra-fix">↳ Fix: ${escapeHtml(c.fix_suggestion)}</p>` : ''}
      `;
      claimsPane.appendChild(item);
    }
  }

  function renderReport(report: FinalReport, isDraftRevision: number): void {
    outcomeBadge.textContent =
      report.outcome.toUpperCase() + (isDraftRevision > 0 ? ` (REV ${isDraftRevision})` : '');
    outcomeBadge.dataset.outcome = report.outcome;
    reportBody.innerHTML = renderSafeReportHtml(report.answer);

    citationsList.replaceChildren();
    for (const c of report.citations) {
      const li = document.createElement('li');
      li.id = `cite-${c.citation_id}`;
      const refHtml = escapeHtml(c.reference).replace(/\*([^*]+)\*/g, '<em>$1</em>');
      const safeUrl = safeHttpUrl(c.source_url);
      const linkHtml = safeUrl
        ? ` <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">Source ${doubleChevron}</a>`
        : '';
      li.innerHTML = `<span class="osd-mono cite-num">[${c.citation_id}]</span> <span>${refHtml}${linkHtml}</span>`;
      citationsList.appendChild(li);
    }
  }

  function handleGraphEvent(ev: ResearchSseEvent): void {
    window.dispatchEvent(new CustomEvent('fpv:load-spike', { detail: { load: 0.48 } }));

    switch (ev.type) {
      case 'run_started':
        appendLog('START', `Initialized GraphState for "${ev.query}"`);
        break;

      case 'node_entered':
        setActiveNode(ev.node);
        gateStatusEl.textContent = `ACTIVE NODE // ${ev.node.toUpperCase()} (ROUND ${ev.round})`;
        appendLog(ev.node.toUpperCase(), `Entered ${ev.node}_node (round ${ev.round})`);
        break;

      case 'queries_planned':
        for (const q of ev.queries) {
          appendLog('QUERY', `Tavily("${q.query}", max=${q.results_count})`);
        }
        break;

      case 'sources_retrieved':
        for (const s of ev.sources) {
          retrievedSources.set(s.source_id, s);
        }
        renderSourcesPane();
        appendLog('SCRAPE', `Extracted ${ev.addedCount} unique web document(s) via HTMLRewriter`);
        break;

      case 'synthesis_completed':
        for (const s of ev.sources) {
          synthSummaries.set(s.source_id, s);
        }
        renderSourcesPane();
        if (ev.sufficient) {
          appendLog('SYNTH', `Synthesized ${ev.sourceCount} source(s) — evidence SUFFICIENT.`);
        } else {
          appendLog('GAP', `Evidence INSUFFICIENT — gaps: ${ev.gaps.join(' | ')}`, 'warn');
        }
        break;

      case 'gate_decision':
        gateStatusEl.textContent = `${ev.gate.toUpperCase()} → ${ev.next.toUpperCase()}`;
        if (ev.gate === 'evidence_gate' && ev.next === 'search') {
          loopEvidence?.classList.add('is-pulsing');
          appendLog('GATE', ev.reason, 'warn');
        } else if (ev.gate === 'validation_gate' && ev.next === 'report') {
          loopValidation?.classList.add('is-pulsing');
          appendLog('GATE', ev.reason, 'warn');
        } else {
          appendLog('GATE', ev.reason);
        }
        break;

      case 'report_drafted':
        renderReport(ev.report, ev.revisionRound);
        appendLog(
          'REPORT',
          `Drafted ${ev.report.outcome.toUpperCase()} report (${ev.report.citations.length} APA7 citations, rev ${ev.revisionRound})`,
        );
        break;

      case 'validation_completed':
        renderClaimsPane(ev.evaluation.claims, ev.evaluation.feedback);
        if (ev.evaluation.revision_needed) {
          appendLog('VALIDATE', `Flagged issues requiring revision: ${ev.evaluation.feedback}`, 'crit');
        } else {
          appendLog('VALIDATE', `Verified ${ev.evaluation.claims.length} factual claim(s) — 0 citation errors.`);
        }
        break;

      case 'run_completed':
        setActiveNode(null);
        renderReport(ev.report, 0);
        gateStatusEl.textContent = `GRAPH COMPLETE // OUTCOME: ${ev.report.outcome.toUpperCase()}`;
        metricsEl.textContent = `LLM: ${ev.metrics.llmCalls} · TAVILY: ${ev.metrics.searchCalls} · SOURCES: ${ev.metrics.sourcesCount} · ${(ev.metrics.durationMs / 1000).toFixed(1)}S`;
        appendLog('END', `Completed in ${(ev.metrics.durationMs / 1000).toFixed(1)}s.`);
        break;

      case 'run_error':
        setActiveNode(null);
        gateStatusEl.textContent = 'GRAPH ABORTED // RUNTIME ERROR';
        appendLog('ERROR', ev.message, 'crit');
        break;
    }
  }

  // --- Check Live Access Pass Status Against Worker ---
  async function refreshAuthStatus(): Promise<void> {
    const token = getStoredAccessPass();
    if (!token) {
      liveAuthorized = false;
      authBadge.textContent = 'REPLAY MODE (NO PASS)';
      authBadge.className = 'osd-badge warn';
      authNote.textContent = 'Play any pre-recorded trace below for free, or unlock live Vertex AI + Tavily queries with an access pass.';
      liveRunBtn.disabled = true;
      queryInput.disabled = true;
      queryInput.placeholder = 'Live custom queries require an access pass (?pass=…) — select a demo trace below!';
      clearPassBtn.hidden = true;
      return;
    }

    clearPassBtn.hidden = false;
    try {
      const res = await fetch('/api/research/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Worker API offline in pure static dev');
      const data = (await res.json()) as {
        authorized: boolean;
        label?: string;
        passQuota?: { remaining: number; limit: number };
        reason?: string;
      };

      if (data.authorized) {
        liveAuthorized = true;
        const rem = data.passQuota ? `${data.passQuota.remaining}/${data.passQuota.limit}` : 'OK';
        authBadge.textContent = `LIVE UPLINK ARMED · ${rem} RUNS`;
        authBadge.className = 'osd-badge';
        authNote.textContent = `Pass "${data.label}" verified — live Vertex AI + Tavily custom research unlocked.`;
        liveRunBtn.disabled = running;
        queryInput.disabled = running;
        queryInput.placeholder = 'Ask any factual, multi-hop, or disputed research question…';
      } else {
        liveAuthorized = false;
        authBadge.textContent = 'PASS INACTIVE';
        authBadge.className = 'osd-badge crit';
        authNote.textContent = data.reason || 'Stored access pass is expired or exhausted.';
        liveRunBtn.disabled = true;
        queryInput.disabled = true;
      }
    } catch {
      // In `astro dev` (without `wrangler dev` running), `/api/research/status` returns 404
      liveAuthorized = false;
      authBadge.textContent = 'STATIC PREVIEW (REPLAY)';
      authBadge.className = 'osd-badge warn';
      authNote.textContent =
        'Pass saved in session — run via Cloudflare Workers (`wrangler dev` / deployed edge) for live Vertex AI execution.';
      liveRunBtn.disabled = true;
      queryInput.disabled = true;
    }
  }

  togglePassBtn.addEventListener('click', () => {
    passDrawer.hidden = !passDrawer.hidden;
    if (!passDrawer.hidden) passInput.focus();
  });

  savePassBtn.addEventListener('click', () => {
    const raw = passInput.value.trim();
    if (!raw) return;
    // Accept either a full URL containing ?pass=... or the raw token itself
    try {
      if (raw.startsWith('http')) {
        const u = new URL(raw);
        const extracted = u.searchParams.get('pass');
        if (extracted) setStoredAccessPass(extracted);
        else setStoredAccessPass(raw);
      } else {
        setStoredAccessPass(raw);
      }
    } catch {
      setStoredAccessPass(raw);
    }
    passInput.value = '';
    passDrawer.hidden = true;
    void refreshAuthStatus();
  });

  clearPassBtn.addEventListener('click', () => {
    clearStoredAccessPass();
    void refreshAuthStatus();
  });

  // --- Run Pre-Recorded Flight-Recorder Trace ---
  async function playScenario(scenarioId: string): Promise<void> {
    const scenario = RESEARCH_REPLAYS.find((s) => s.id === scenarioId) ?? RESEARCH_REPLAYS[0];
    const myToken = ++activeRunToken;
    running = true;
    for (const b of replayBtns) b.classList.toggle('primary', b.dataset.raReplay === scenario.id);

    resetVisualState(scenario.query);

    for (const ev of scenario.events) {
      if (myToken !== activeRunToken || !document.body.contains(root)) return;
      handleGraphEvent(ev);
      const delay =
        ev.type === 'node_entered'
          ? 360
          : ev.type === 'gate_decision'
            ? 480
            : ev.type === 'validation_completed'
              ? 620
              : 280;
      await sleep(delay);
    }

    if (myToken === activeRunToken) {
      running = false;
      if (liveAuthorized) {
        liveRunBtn.disabled = false;
        queryInput.disabled = false;
      }
    }
  }

  for (const btn of replayBtns) {
    btn.addEventListener('click', () => {
      void playScenario(btn.dataset.raReplay!);
    });
  }

  // --- Execute Live SSE Run Against Cloudflare Worker ---
  async function executeLiveQuery(): Promise<void> {
    const q = queryInput.value.trim();
    const token = getStoredAccessPass();
    if (!liveAuthorized || !token || q.length < 6 || running) return;

    const myToken = ++activeRunToken;
    running = true;
    liveRunBtn.disabled = true;
    queryInput.disabled = true;
    for (const b of replayBtns) b.classList.remove('primary');

    resetVisualState(q);

    try {
      const res = await fetch('/api/research/run', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ query: q }),
      });

      if (!res.ok || !res.body) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        handleGraphEvent({
          type: 'run_error',
          message: errJson.error || `HTTP ${res.status} starting research run.`,
        });
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done || myToken !== activeRunToken) break;
        buffer += decoder.decode(value, { stream: true });

        let boundary = buffer.indexOf('\n\n');
        while (boundary !== -1) {
          const rawChunk = buffer.slice(0, boundary).trim();
          buffer = buffer.slice(boundary + 2);
          if (rawChunk.startsWith('data:')) {
            const jsonStr = rawChunk.slice(5).trim();
            try {
              const ev = JSON.parse(jsonStr) as ResearchSseEvent;
              handleGraphEvent(ev);
            } catch {
              // Ignore malformed keepalive chunk
            }
          }
          boundary = buffer.indexOf('\n\n');
        }
      }
    } catch (err) {
      handleGraphEvent({
        type: 'run_error',
        message: err instanceof Error ? err.message : 'Network connection interrupted.',
      });
    } finally {
      if (myToken === activeRunToken) {
        running = false;
        void refreshAuthStatus();
      }
    }
  }

  liveRunBtn.addEventListener('click', () => {
    void executeLiveQuery();
  });

  queryInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !liveRunBtn.disabled) {
      e.preventDefault();
      void executeLiveQuery();
    }
  });

  // Inspector Tabs
  for (const btn of tabBtns) {
    btn.addEventListener('click', () => {
      const target = btn.dataset.raTab!;
      for (const b of tabBtns) b.classList.toggle('is-active', b === btn);
      logPane.hidden = target !== 'log';
      claimsPane.hidden = target !== 'claims';
      sourcesPane.hidden = target !== 'sources';
    });
  }

  // Boot auth check & auto-play the multi-hop + self-correction DSM-5 trace on arrival!
  void refreshAuthStatus();
  void playScenario('dsm-revision-loop');

  document.addEventListener(
    'astro:before-swap',
    () => {
      activeRunToken += 1;
    },
    { once: true },
  );
}
