// --- Toast & Clipboard Helpers ---
const toastEl = document.getElementById("toast");
let toastTimer;

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2400);
}

document.getElementById("copyEmailBtn")?.addEventListener("click", async (e) => {
  const email = e.currentTarget.dataset.email;
  try {
    await navigator.clipboard.writeText(email);
    showToast(`Copied: ${email}`);
  } catch {
    showToast(email);
  }
});

document.getElementById("copyCurlBtn")?.addEventListener("click", async () => {
  const cmd = "curl -s https://api.shubham.dev/v1/profile | jq";
  try {
    await navigator.clipboard.writeText(cmd);
    showToast("Copied curl command");
  } catch {
    showToast(cmd);
  }
});

// --- Playground Tab Switching ---
const tabButtons = document.querySelectorAll(".tab-btn");
const tabPanels = {
  gateway: document.getElementById("tab-gateway"),
  bm25: document.getElementById("tab-bm25"),
};

tabButtons.forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    tabButtons.forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-selected", String(b === btn));
    });
    Object.entries(tabPanels).forEach(([key, panel]) => {
      panel.classList.toggle("active", key === target);
    });
  });
});

// --- LLM Gateway Simulator ---
const SCENARIOS = {
  fresh: {
    badge: "200 OK",
    badgeClass: "ok",
    steps: {
      auth: "passed",
      ratelimit: "passed",
      budget: "passed",
      cache: "passed",
      model: "passed",
      ledger: "passed",
    },
    response: `HTTP/1.1 200 OK
X-Cache: MISS
X-Provider: ollama/local
X-RateLimit-Remaining: 19

{
  "id": "gw_req_94a1f",
  "model": "llama3 (local)",
  "cached": false,
  "usage": { "prompt_tokens": 42, "completion_tokens": 118, "cost_usd": 0.0 },
  "output": "Inverted indexes map each normalized term to posting lists..."
}`,
    rationale: `
      <p><strong>End-to-End Guarded Inference:</strong> Every request passes through SHA-256 API-key verification, an atomic Redis rate-limit check, and a monthly SQLite budget gate before touching any model.</p>
      <p>Because <code>temperature &gt; 0</code> here (or the prompt isn't cached yet), the gateway routes to local <strong>Ollama</strong> and records per-request token &amp; cost telemetry for the <code>/usage</code> endpoint.</p>
    `,
  },
  cache: {
    badge: "200 OK · CACHE HIT",
    badgeClass: "ok",
    steps: {
      auth: "passed",
      ratelimit: "passed",
      budget: "passed",
      cache: "hit",
      model: "skipped",
      ledger: "passed",
    },
    response: `HTTP/1.1 200 OK
X-Cache: HIT
X-Cache-Key: sha256:7c9e...b21a
X-LLM-Bypassed: true

{
  "id": "gw_req_94a20",
  "model": "ollama/llama3",
  "temperature": 0,
  "cached": true,
  "usage": { "prompt_tokens": 0, "completion_tokens": 0, "cost_usd": 0.0 },
  "latency_ms": 2.4
}`,
    rationale: `
      <p><strong>Zero-Cost Repeat Queries:</strong> When <code>temperature = 0</code>, outputs are deterministic. My gateway hashes the normalized request payload and checks <strong>Redis</strong> first.</p>
      <p>On a cache hit, the client gets a sub-5ms response <strong>without waking the LLM</strong> — saving GPU cycles, cutting tail latency, and preserving token budget.</p>
    `,
  },
  ratelimit: {
    badge: "429 RATE LIMITED",
    badgeClass: "warn",
    steps: {
      auth: "passed",
      ratelimit: "blocked",
      budget: "skipped",
      cache: "skipped",
      model: "skipped",
      ledger: "skipped",
    },
    response: `HTTP/1.1 429 Too Many Requests
Retry-After: 18
X-RateLimit-Limit: 20
X-RateLimit-Remaining: 0

{
  "error": "rate_limit_exceeded",
  "message": "Per-key window limit reached. Retry after 18s.",
  "key_prefix": "sk_live_4a9f..."
}`,
    rationale: `
      <p><strong>Atomic Per-Key Burst Protection:</strong> Rate limits are enforced per API key using <strong>atomic Redis counters</strong> so concurrent requests cannot race past the cap.</p>
      <p>Instead of failing ambiguously, the gateway returns standard <code>HTTP 429</code> with an accurate <code>Retry-After</code> header so well-behaved clients can back off cleanly.</p>
    `,
  },
  budget: {
    badge: "402 BUDGET EXCEEDED",
    badgeClass: "err",
    steps: {
      auth: "passed",
      ratelimit: "passed",
      budget: "blocked",
      cache: "skipped",
      model: "skipped",
      ledger: "skipped",
    },
    response: `HTTP/1.1 402 Payment Required
X-Budget-Used-USD: 25.00
X-Budget-Limit-USD: 25.00

{
  "error": "monthly_budget_exceeded",
  "message": "Monthly spend cap reached for this API key.",
  "usage_endpoint": "/v1/usage"
}`,
    rationale: `
      <p><strong>Hard Cost Containment:</strong> Rate limits alone don't stop runaway prompt sizes. Every key tracks cumulative token &amp; dollar spend in SQLite.</p>
      <p>Once a key hits its monthly cap, the gateway short-circuits with <code>HTTP 402</code> before any paid cloud fallback or local inference executes.</p>
    `,
  },
  fallback: {
    badge: "200 OK · FALLBACK",
    badgeClass: "warn",
    steps: {
      auth: "passed",
      ratelimit: "passed",
      budget: "passed",
      cache: "passed",
      model: "hit",
      ledger: "passed",
    },
    response: `HTTP/1.1 200 OK
X-Provider: cloud-fallback
X-Retry-Attempts: 3 (exponential backoff)
X-Primary-Status: ollama_timeout

{
  "id": "gw_req_94a8d",
  "provider": "cloud_fallback",
  "retries_performed": 3,
  "usage": { "prompt_tokens": 64, "completion_tokens": 95, "cost_usd": 0.0004 }
}`,
    rationale: `
      <p><strong>Resilience Under Upstream Failure:</strong> If local Ollama stalls or errors transiently, the gateway retries with <strong>exponential backoff</strong> rather than hammering an overloaded model.</p>
      <p>If retries exhaust, an optional <strong>cloud-model fallback</strong> preserves uptime while logging exact fallback token cost in the usage ledger.</p>
    `,
  },
};

const scenarioButtons = document.querySelectorAll(".scenario-btn");
const pipeNodes = document.querySelectorAll(".pipe-node");
const simStatusBadge = document.getElementById("simStatusBadge");
const simResponseCode = document.getElementById("simResponseCode");
const simRationale = document.getElementById("simRationale");

function renderScenario(key) {
  const data = SCENARIOS[key];
  if (!data) return;

  scenarioButtons.forEach((b) => b.classList.toggle("active", b.dataset.scenario === key));
  pipeNodes.forEach((node) => {
    node.classList.remove("passed", "blocked", "hit", "skipped");
    const state = data.steps[node.dataset.step];
    if (state) node.classList.add(state);
  });

  simStatusBadge.textContent = data.badge;
  simStatusBadge.className = `status-badge ${data.badgeClass} mono`;
  simResponseCode.textContent = data.response;
  simRationale.innerHTML = data.rationale;
}

scenarioButtons.forEach((btn) => {
  btn.addEventListener("click", () => renderScenario(btn.dataset.scenario));
});
renderScenario("fresh");

// --- Live BM25 Inverted-Index Search Engine (Client-Side Demo) ---
const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has", "in",
  "is", "it", "of", "on", "or", "that", "the", "to", "with", "using"
]);

const CORPUS = [
  {
    id: "llm-gateway",
    title: "LLM Gateway (Python · FastAPI · Redis · SQLite · Ollama)",
    text: "Built a gateway between client apps and local Ollama LLMs with SHA-256 API-key authentication, atomic Redis rate limiting returning HTTP 429 Retry-After, Redis caching of deterministic temperature 0 requests, exponential backoff retries, optional cloud fallback, per-request token cost tracking with monthly budget limits HTTP 402, usage endpoint, and mocked pytest suite."
  },
  {
    id: "bm25-search",
    title: "Search Engine with BM25 Ranking (Java · Spring Boot)",
    text: "Built a search engine in Java using an inverted index for fast document lookup and BM25 scoring to rank results by relevance. Implemented text processing pipeline with tokenization, lowercasing, and stop-word removal exposed through a Spring Boot REST API."
  },
  {
    id: "go-academy",
    title: "Backend Intern @ Go Academy (Node.js · Express · MongoDB)",
    text: "Built REST APIs with Node.js, Express.js, and MongoDB using layered Controller Service Repository architecture. Implemented JWT authentication and bcrypt password hashing middleware, real-time WebSocket messaging, region-based and relevance-based search filtering, request validation, centralized exception handling, and Postman testing."
  },
  {
    id: "chat-app",
    title: "Socket Chat Application (Java · TCP Sockets)",
    text: "Console client and server chat over TCP sockets with separate reader and writer threads."
  },
  {
    id: "medipulse",
    title: "MediPulse (Java · Spring Boot · Kafka · Redis)",
    text: "Event-driven lab report platform with idempotent ingestion, rule engine, rate limiting, circuit breaker and LLM explanations using synthetic data."
  },
  {
    id: "idm",
    title: "Download Manager (Java · JavaFX)",
    text: "Desktop download manager running each download on its own thread."
  },
  {
    id: "domain-apps",
    title: "Student Management, Food Ordering & Event Backends (Java · Spring Boot · Node.js)",
    text: "Student Management System built with Java Spring Boot REST backend, JPA, and MySQL. Food Ordering App and Event Management App built with Node.js, Express, and MongoDB featuring CRUD APIs and region-based filtering."
  }
];

function tokenize(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function analyze(str) {
  const raw = tokenize(str);
  const kept = raw.filter((t) => !STOP_WORDS.has(t));
  return { raw, kept };
}

// Build Inverted Index
const docs = CORPUS.map((doc) => {
  const tokens = analyze(`${doc.title} ${doc.text}`).kept;
  const tf = {};
  tokens.forEach((t) => { tf[t] = (tf[t] || 0) + 1; });
  return { ...doc, tokens, tf, length: tokens.length };
});

const avgDocLen = docs.reduce((acc, d) => acc + d.length, 0) / docs.length;
const invertedIndex = {};
docs.forEach((doc, idx) => {
  Object.keys(doc.tf).forEach((term) => {
    if (!invertedIndex[term]) invertedIndex[term] = [];
    invertedIndex[term].push(idx);
  });
});

function scoreBM25(queryTerms) {
  const k1 = 1.5;
  const b = 0.75;
  const N = docs.length;
  const uniqueTerms = [...new Set(queryTerms)];

  return docs
    .map((doc) => {
      let score = 0;
      const matched = [];

      uniqueTerms.forEach((term) => {
        const postings = invertedIndex[term];
        if (!postings) return;
        const df = postings.length;
        const tf = doc.tf[term] || 0;
        if (tf === 0) return;

        matched.push(term);
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const denom = tf + k1 * (1 - b + b * (doc.length / avgDocLen));
        score += idf * ((tf * (k1 + 1)) / denom);
      });

      return { doc, score, matched };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
}

function highlightTerms(text, terms) {
  if (!terms.length) return text;
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`\\b(${escaped.join("|")})`, "gi");
  return text.replace(regex, "<mark>$1</mark>");
}

const bm25Input = document.getElementById("bm25Query");
const bm25PipelineInfo = document.getElementById("bm25PipelineInfo");
const bm25Results = document.getElementById("bm25Results");
const bm25MatchCount = document.getElementById("bm25MatchCount");

function runBM25Search(queryStr) {
  const { raw, kept } = analyze(queryStr);
  const hits = scoreBM25(kept);

  const tokenHtml = raw.length
    ? raw
        .map((t) =>
          STOP_WORDS.has(t)
            ? `<span class="token-pill stop" title="Stop-word removed">${t}</span>`
            : `<span class="token-pill">${t}</span>`
        )
        .join("")
    : `<span class="c-dim mono">Enter keywords to tokenize...</span>`;

  const postingHtml = [...new Set(kept)]
    .map((term) => {
      const count = invertedIndex[term]?.length || 0;
      return `<div class="mono" style="font-size:0.78rem;margin-bottom:0.28rem;">
        <span class="c-key">"${term}"</span> → posting_list_size: <span class="${count ? "c-emerald" : "c-dim"}">${count}</span>
      </div>`;
    })
    .join("");

  bm25PipelineInfo.innerHTML = `
    <div class="mono c-dim" style="font-size:0.74rem;">1. TOKENIZE + LOWERCASE + STOP-WORD REMOVAL</div>
    <div class="token-row">${tokenHtml}</div>
    <div class="mono c-dim" style="font-size:0.74rem;margin-bottom:0.45rem;">2. INVERTED INDEX LOOKUP</div>
    ${postingHtml || '<span class="c-dim mono" style="font-size:0.78rem;">No active query terms.</span>'}
  `;

  bm25MatchCount.textContent = `${hits.length} / ${docs.length} docs matched`;

  if (!hits.length) {
    bm25Results.innerHTML = `<p class="c-dim mono" style="font-size:0.82rem;margin:0;">No documents matched those terms. Try: redis, bm25, java, websocket, spring, mongodb.</p>`;
    return;
  }

  bm25Results.innerHTML = hits
    .map(
      ({ doc, score, matched }) => `
      <div class="bm25-hit">
        <div class="bm25-hit-top">
          <strong>${doc.title}</strong>
          <span class="bm25-score mono">BM25: ${score.toFixed(3)}</span>
        </div>
        <p>${highlightTerms(doc.text, matched)}</p>
      </div>
    `
    )
    .join("");
}

bm25Input?.addEventListener("input", (e) => runBM25Search(e.target.value));
document.querySelectorAll(".q-chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    bm25Input.value = chip.dataset.query;
    runBM25Search(chip.dataset.query);
  });
});
if (bm25Input) runBM25Search(bm25Input.value);

// --- Project Category Filter ---
const filterPills = document.querySelectorAll(".filter-pill");
const projectCards = document.querySelectorAll(".project-card");

filterPills.forEach((pill) => {
  pill.addEventListener("click", () => {
    const filter = pill.dataset.filter;
    filterPills.forEach((p) => p.classList.toggle("active", p === pill));
    projectCards.forEach((card) => {
      const cats = (card.dataset.category || "").split(" ");
      card.classList.toggle("hidden", filter !== "all" && !cats.includes(filter));
    });
  });
});
