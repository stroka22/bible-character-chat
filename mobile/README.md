# FaithTalkAI Mobile (Expo)

Native app built with Expo + React Native.

## Configure

Set these environment variables for builds (no secrets are committed):

- EXPO_PUBLIC_SUPABASE_URL
- EXPO_PUBLIC_SUPABASE_ANON_KEY
- EXPO_PUBLIC_API_BASE_URL (points to your web app hosting /api/openai/chat)

These are referenced in `app.json` via `expo.extra` and read at runtime with `expo-constants`.

## Build with EAS

1) Install EAS CLI (optional, scripts use `npx`):

```bash
npm i -g eas-cli
```

2) Initialize project (once):

```bash
cd mobile
eas init
```

3) Add secrets (EAS > Project > Secrets) or via CLI:

```bash
eas secret:create --scope project --name EXPO_PUBLIC_SUPABASE_URL --value <url>
eas secret:create --scope project --name EXPO_PUBLIC_SUPABASE_ANON_KEY --value <anon>
eas secret:create --scope project --name EXPO_PUBLIC_API_BASE_URL --value https://yourapp.com
```

4) Internal builds (preview profile):

```bash
npm run build:ios:preview
npm run build:android:preview
```

5) Submit latest builds:

```bash
npm run submit:ios
npm run submit:android
```

Android production builds are App Bundles (`.aab`). Keep the Google Play service account JSON out of git. Upload it to EAS credentials, or supply `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` to the manual GitHub Actions workflow.

## Over-the-air updates

This app uses `expo-updates` and EAS Update (`https://u.expo.dev/6222913f-4fea-408e-b617-d83d820a66f1`). After a native build that includes `expo-updates`, publish JS/UI fixes with:

```bash
npx eas update --channel preview --environment preview --message "Describe the change"
npx eas update --channel production --environment production --message "Describe the change"
```

`runtimeVersion` follows `expo.version` (`appVersion` policy). Native module or config changes still need a new store build.

## Run locally

```bash
cd mobile
EXPO_PUBLIC_SUPABASE_URL=... EXPO_PUBLIC_SUPABASE_ANON_KEY=... EXPO_PUBLIC_API_BASE_URL=http://localhost:3000 expo start
```
