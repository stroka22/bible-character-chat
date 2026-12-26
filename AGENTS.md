# FaithTalkAI / Bible Character Chat

Interactive Bible-character chat with guided studies, reading plans, and roundtables. Production site: faithtalkai.com.

## Layout

| Area | Path | Notes |
| --- | --- | --- |
| Web app (React + Vite) | `src/` | Scroll-theme pages in `src/pages/*Scroll.jsx`. Chat UI: `src/pages/ChatPageScroll.jsx`. |
| Chat state | `src/contexts/ChatContext.jsx` | Live provider used by `src/App.tsx`. Study intros go through `startBibleStudyIntro`. |
| Web OpenAI client | `src/services/openai.ts` | Browser calls `/api/openai/chat` only. Throws on failure; never treat error text as a reply. |
| Vercel API | `api/` | Chat proxy: `api/openai/chat.mjs`. Shared OpenAI helper: `api/_utils/openai.mjs`. Stripe: `api/stripe.mjs`. |
| Supabase | `supabase/migrations/`, `src/services/supabase.*` | Web conversations persist to `chats` + `chat_messages`. Mobile uses the same tables via `mobile/src/lib/chat.ts`. |
| Expo app | `mobile/` | Entry `mobile/index.ts`. Study start: `StudyDetail.tsx`. Chat: `ChatDetail.tsx`. API base: `EXPO_PUBLIC_API_BASE_URL`. |

## Commands

```bash
# Web
npm install
npm run dev          # Vite on :5173
npm run build
npm run lint
npx tsc -p tsconfig.app.json --noEmit

# Mobile
cd mobile && npm install
npx tsc --noEmit
npx expo start
```

Do not deploy to production or merge to `main` unless explicitly asked.

## Chat / Bible Study rules

- Opening a study must produce a character greeting **and** prayer. If the AI call fails, retry, then show a fallback prayer + greeting with **Tap to retry**.
- Never persist proxy/network errors into `chat_messages` or show them as character dialogue.
- Cap history sent to the model. Server helper also caps inbound messages.
- Study system prompts must include the opening-prayer instruction (web `ChatPageScroll.jsx`, mobile `studyIntro.ts`).

## OpenAI models

Chat Completions go through `api/_utils/openai.mjs`:

1. `OPENAI_MODEL` if set
2. `gpt-6-luna`
3. `gpt-6.1-terra`
4. `gpt-6.2-sol`

`gpt-4o`, `gpt-4o-mini`, `gpt-4.1`, and `gpt-4.1-mini` shut down 14 Jan 2027. GPT-6 chat calls that still send `temperature` / `top_p` must set `reasoning_effort` to `none` except `gpt-6.2-sol`, which rejects `none`.

## Auth, billing, data

- Auth + RLS: Supabase. Client uses the anon key (`VITE_SUPABASE_*` / `EXPO_PUBLIC_SUPABASE_*`).
- Premium: Stripe via `api/stripe.mjs` and Supabase Edge Functions under `supabase/functions/`.
- Server-only secrets: `OPENAI_API_KEY`, Stripe secret/webhook keys. Never put the OpenAI key in the web or Expo bundle.

## Constraints

- Keep OpenAI calls on the server (`api/openai/chat.mjs`).
- Match existing JSX/TS style; avoid drive-by refactors.
- `dist-bypass/` and `public/complete-app.html` are legacy artifacts, not the live app.
