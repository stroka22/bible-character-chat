/**
 * Shared OpenAI Chat Completions helper for Vercel API routes.
 *
 * Current supported, cost-effective chat models (verified against OpenAI docs, Dec 2026):
 *   gpt-6-luna    — official replacement for gpt-4o / gpt-4o-mini / gpt-4.1 / gpt-4.1-mini
 *   gpt-6.1-terra — fast writing-quality fallback
 *   gpt-6.2-sol   — stronger last-resort fallback
 *
 * OPENAI_MODEL, when set, is tried first. OPENAI_FALLBACK_MODELS may be a comma-separated list.
 */

const DEFAULT_CHAT_MODELS = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'];

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function uniqueModels(models) {
  const seen = new Set();
  const out = [];
  for (const raw of models) {
    const model = String(raw || '').trim();
    if (!model || seen.has(model)) continue;
    seen.add(model);
    out.push(model);
  }
  return out;
}

export function getChatModelChain() {
  const override = process.env.OPENAI_MODEL;
  const fallbackEnv = process.env.OPENAI_FALLBACK_MODELS;
  const fallbacks = fallbackEnv
    ? fallbackEnv.split(',').map((s) => s.trim()).filter(Boolean)
    : DEFAULT_CHAT_MODELS;
  return uniqueModels([override, ...fallbacks, ...DEFAULT_CHAT_MODELS]);
}

function modelRejectsReasoningNone(model) {
  const id = String(model || '').toLowerCase();
  return (
    id.startsWith('gpt-6.2-sol') ||
    id.startsWith('gpt-6.2-astra') ||
    id.startsWith('gpt-6.3-astra') ||
    id.startsWith('gpt-6-astra') ||
    id.startsWith('gpt-6.1-sol')
  );
}

function buildChatPayload(model, options) {
  const payload = {
    model,
    messages: options.messages,
    max_tokens: options.max_tokens ?? 4000,
  };

  if (options.response_format) {
    payload.response_format = options.response_format;
  }

  if (modelRejectsReasoningNone(model)) {
    payload.reasoning_effort = 'low';
  } else {
    payload.reasoning_effort = 'none';
    if (options.temperature != null) payload.temperature = options.temperature;
    if (options.top_p != null) payload.top_p = options.top_p;
    if (options.frequency_penalty != null) payload.frequency_penalty = options.frequency_penalty;
    if (options.presence_penalty != null) payload.presence_penalty = options.presence_penalty;
  }

  return payload;
}

function isRetryableError(err, status) {
  if (status && RETRYABLE_STATUS.has(status)) return true;
  const name = err && err.name;
  const msg = String((err && err.message) || err || '').toLowerCase();
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    msg.includes('network') ||
    msg.includes('fetch failed') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('socket')
  );
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Call OpenAI Chat Completions with per-attempt timeout, retry/backoff, and model fallback.
 * Returns the assistant text, or throws after the chain is exhausted.
 */
export async function createChatCompletion(options = {}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OpenAI API key not configured');
  }

  const models = options.models || getChatModelChain();
  const timeoutMs = options.timeoutMs ?? 18000;
  const retriesPerModel = options.retriesPerModel ?? 1;
  const overallTimeoutMs = options.overallTimeoutMs ?? 50000;
  const deadline = Date.now() + overallTimeoutMs;
  let lastError = null;

  for (const model of models) {
    for (let attempt = 0; attempt <= retriesPerModel; attempt += 1) {
      const remaining = deadline - Date.now();
      if (remaining < 1500) {
        lastError = lastError || new Error('OpenAI request timed out');
        break;
      }

      try {
        const resp = await fetchWithTimeout(
          'https://api.openai.com/v1/chat/completions',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(buildChatPayload(model, options)),
          },
          Math.min(timeoutMs, remaining),
        );

        if (!resp.ok) {
          const txt = await resp.text();
          const err = new Error(`OpenAI ${resp.status}: ${txt.slice(0, 300)}`);
          err.status = resp.status;
          lastError = err;
          console.error(`[OpenAI] ${model} attempt ${attempt + 1} failed:`, err.message);
          if (resp.status === 401 || resp.status === 403) {
            throw err;
          }
          if (attempt < retriesPerModel && isRetryableError(err, resp.status)) {
            await sleep(400 * 2 ** attempt);
            continue;
          }
          break;
        }

        const data = await resp.json();
        const text =
          (data &&
            data.choices &&
            data.choices[0] &&
            data.choices[0].message &&
            data.choices[0].message.content) ||
          null;
        if (text && String(text).trim()) {
          return String(text);
        }
        lastError = new Error(`OpenAI ${model} returned empty content`);
        console.error('[OpenAI]', lastError.message);
      } catch (err) {
        lastError = err;
        console.error(`[OpenAI] ${model} attempt ${attempt + 1} error:`, err && err.message ? err.message : err);
        if (err && (err.status === 401 || err.status === 403)) {
          throw err;
        }
        if (attempt < retriesPerModel && isRetryableError(err, err && err.status)) {
          await sleep(400 * 2 ** attempt);
          continue;
        }
      }
    }
  }

  throw lastError || new Error('Failed to generate response from OpenAI');
}

export function capChatMessages(messages, maxNonSystem = 24) {
  if (!Array.isArray(messages) || messages.length === 0) return [];
  const system = messages.filter((m) => m && m.role === 'system');
  const rest = messages.filter((m) => m && m.role !== 'system');
  const capped = rest.length > maxNonSystem ? rest.slice(-maxNonSystem) : rest;
  return [...system, ...capped];
}
