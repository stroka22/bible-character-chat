import Constants from 'expo-constants';

const extra = Constants.expoConfig?.extra as any;

// Prefer runtime env in dev client, fall back to app.json extra
const RUNTIME_API = process.env.EXPO_PUBLIC_API_BASE_URL || '';
const API_BASE = (RUNTIME_API || (extra?.apiBaseUrl as string) || '') as string;

const CLIENT_TIMEOUT_MS = 55000;
const CLIENT_RETRIES = 2;

export function isErrorLikeAssistantContent(content: string | null | undefined): boolean {
  if (!content || !String(content).trim()) return true;
  const text = String(content).trim();
  return (
    text.startsWith('(Error)') ||
    text.startsWith('(An error occurred') ||
    text === 'I apologize, but I am unable to respond at this moment.' ||
    text.includes('An error occurred contacting the server-side OpenAI proxy')
  );
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function generateCharacterResponse(
  characterName: string,
  characterPersona: string,
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
): Promise<string> {
  const base = (API_BASE || '').replace(/\/$/, '');
  if (!base) throw new Error('Missing EXPO_PUBLIC_API_BASE_URL');

  let lastError: unknown = null;
  for (let attempt = 0; attempt <= CLIENT_RETRIES; attempt += 1) {
    try {
      const res = await fetchWithTimeout(
        `${base}/api/openai/chat`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ characterName, characterPersona, messages }),
        },
        CLIENT_TIMEOUT_MS,
      );
      if (!res.ok) {
        const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
        const err = new Error(`Proxy error ${res.status}`);
        if (!retryable || attempt === CLIENT_RETRIES) throw err;
        lastError = err;
        await sleep(500 * 2 ** attempt);
        continue;
      }
      const data = await res.json();
      const text = String(data?.text ?? '').trim();
      if (!text || isErrorLikeAssistantContent(text)) {
        throw new Error(data?.error || 'Empty response from character');
      }
      return text;
    } catch (error) {
      lastError = error;
      const aborted = error instanceof Error && error.name === 'AbortError';
      const retryable = aborted || error instanceof TypeError;
      if (!retryable || attempt === CLIENT_RETRIES) {
        throw error instanceof Error ? error : new Error('Failed to generate character response');
      }
      await sleep(500 * 2 ** attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to generate character response');
}

export function buildStudyFallbackGreeting(characterName: string, lessonTitle?: string | null): string {
  const lesson = lessonTitle ? ` on ${lessonTitle}` : '';
  return [
    `Heavenly Father, we come before You as we begin this study${lesson}. Open our hearts to Your Word, give us wisdom, and draw us closer to You. In Jesus' name, amen.`,
    ``,
    `Grace and peace to you. I'm ${characterName}, and I'm glad you're here. Let's begin this lesson together — share whatever is on your heart, or tap to retry if you'd like me to open with a fuller greeting.`,
  ].join('\n');
}
