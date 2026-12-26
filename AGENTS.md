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
npx expo config --type public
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
- Mobile `1.0.10` is consumption-only while `IAP_DISABLED` is true in `mobile/src/lib/iap.ts`. `Paywall.tsx` lists Premium features and lets users sign in or refresh account status. Do not show purchase buttons, prices, Restore Purchases, or any website/Stripe billing CTA in the store apps. Keep `iap.ts` product IDs `FTAIMONTHLY` / `FTAIYEARLY` for the later RevenueCat `1.0.11` work.
- Server-only secrets: `OPENAI_API_KEY`, Stripe secret/webhook keys. Never put the OpenAI key in the web or Expo bundle.

## Mobile EAS Update, builds, and submit

OTA JS updates use `expo-updates` with EAS project `6222913f-4fea-408e-b617-d83d820a66f1`.

- `mobile/app.json`: `runtimeVersion.policy = appVersion`, `updates.url = https://u.expo.dev/6222913f-4fea-408e-b617-d83d820a66f1`
- `mobile/eas.json` channels: `development`, `preview`, `production` (simulator builds use `development`)
- Production Android builds use `android.buildType = app-bundle` (`.aab`)
- Android submit profile uses Play track `internal` and `releaseStatus = draft`. Do not commit a Google Play service account JSON file or a repo path to one.

OTA updates only apply to native binaries built **after** `expo-updates` is in the app. Ship a new store build before relying on `eas update`.

GitHub Actions workflow: `.github/workflows/mobile-eas.yml`

- Trigger: **manual only** (`workflow_dispatch`). It does not run on push or pull request.
- Actions: `update` (channel `preview` or `production`), `build` (`ios` / `android` / `all` on profile `preview` or `production`), `submit` (`ios` or `android`, latest build, production submit profile)
- Builds use `--no-wait` so the Action queues the EAS job and exits

### Required GitHub secrets

Add these under the repository **Settings → Secrets and variables → Actions**:

| Secret | Required | Purpose |
| --- | --- | --- |
| `EXPO_TOKEN` | Yes | Expo access token for `eas update`, `eas build`, and `eas submit` |
| `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` | Android submit, unless the Play key is already stored on the Expo project | Full Google Play service account JSON. The workflow writes it to a temp file on the runner and never commits it |
| `EXPO_PUBLIC_API_BASE_URL` | Recommended for `update` | Inlined into the JS bundle / `app.json` extra |
| `EXPO_PUBLIC_SUPABASE_URL` | Recommended for `update` | Inlined into the JS bundle / `app.json` extra |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY` | Recommended for `update` | Inlined into the JS bundle / `app.json` extra |

EAS environment variables named `preview` / `production` should also define the `EXPO_PUBLIC_*` values, because `eas update --environment <target>` reads that environment. iOS submit uses App Store Connect credentials already configured in EAS (`ascAppId` `6756217967`).

Local equivalents:

```bash
cd mobile
npx eas update --channel preview --environment preview --message "Describe the JS fix"
npx eas build -p android --profile production
npx eas submit -p android --latest
```

## Constraints

- Keep OpenAI calls on the server (`api/openai/chat.mjs`).
- Match existing JSX/TS style; avoid drive-by refactors.
- `dist-bypass/` and `public/complete-app.html` are legacy artifacts, not the live app.
