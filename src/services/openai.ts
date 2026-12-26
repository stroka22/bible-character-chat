import { type ChatMessage } from './supabase';

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------

/**
 * Public (browser-safe) API key pulled from `.env`.
 * In production you should proxy requests through a secure backend instead
 * of exposing the key in client-side code.
 */
// NOTE: We no longer keep any API key in the browser bundle.  All requests
// are proxied via /api/openai/chat which is executed server-side using the
// OPENAI_API_KEY environment variable.
// Message types for OpenAI API
export type MessageRole = 'user' | 'assistant' | 'system';

export interface Message {
  role: MessageRole;
  content: string;
}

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

async function fetchChatProxy(body: unknown, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch('/api/openai/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates a response from a Bible character using the server-side OpenAI proxy.
 * Throws on timeout, network failure, or proxy error so callers never persist error text as a reply.
 */
export async function generateCharacterResponse(
  characterName: string,
  characterPersona: string,
  messages: Message[]
): Promise<string> {
  let lastError: unknown = null;

  for (let attempt = 0; attempt <= CLIENT_RETRIES; attempt += 1) {
    try {
      const res = await fetchChatProxy(
        { characterName, characterPersona, messages },
        CLIENT_TIMEOUT_MS,
      );

      if (!res.ok) {
        const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
        const err = new Error(`Server returned ${res.status}`);
        if (!retryable || attempt === CLIENT_RETRIES) {
          throw err;
        }
        lastError = err;
        await sleep(500 * 2 ** attempt);
        continue;
      }

      const data: { text?: string; error?: string } = await res.json();
      const text = (data.text || '').trim();
      if (!text || isErrorLikeAssistantContent(text)) {
        throw new Error(data.error || 'Empty response from character');
      }
      return text;
    } catch (error) {
      lastError = error;
      const aborted = error instanceof DOMException && error.name === 'AbortError';
      const retryable = aborted || (error instanceof TypeError);
      console.error('[OpenAI Proxy] Error:', error);
      if (!retryable || attempt === CLIENT_RETRIES) {
        throw error instanceof Error ? error : new Error('Failed to generate character response');
      }
      await sleep(500 * 2 ** attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Failed to generate character response');
}

/**
 * Formats chat messages into the structure required by OpenAI API
 * @param messages - Array of chat messages from the database
 * @returns Array of messages formatted for OpenAI API
 */
export function formatMessagesForOpenAI(messages: ChatMessage[]): Message[] {
  return messages.map(message => ({
    role: message.role as MessageRole,
    content: message.content
  }));
}

/**
 * Streaming version of character response generation
 * @param characterName - Name of the Bible character
 * @param characterPersona - Detailed persona description of the character
 * @param messages - Chat history in the format expected by OpenAI
 * @param onChunk - Callback function that receives each chunk of the response
 */
export async function streamCharacterResponse(
  characterName: string,
  characterPersona: string,
  messages: Message[],
  onChunk: (chunk: string) => void
): Promise<void> {
  const text = await generateCharacterResponse(
    characterName,
    characterPersona,
    messages,
  );
  onChunk(text);
}
