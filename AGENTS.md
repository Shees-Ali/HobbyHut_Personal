# AGENTS.md

Guidance for AI coding agents and developers working in this repository.

## Project

HobbyHut: an Ionic + Angular mobile app (iOS via Capacitor) for finding people to play hobbies and sports with, including chat, hobby rooms, game requests and posts. The backend is Firebase (Auth, Firestore, Storage, Cloud Messaging) plus one Cloud Function.

| | Version |
|---|---|
| Angular | ~13.4 |
| Ionic Angular | ^6.7 |
| Capacitor (core, iOS) | ^6.0 |
| @angular/fire | ^7.6, mostly the `compat` APIs |
| firebase JS SDK | ^9.23 |
| TypeScript / RxJS | ^4.5 / ~6.6 |
| Node | Builds work on Node 22 (`.nvmrc` still says 12, which is outdated; Capacitor 6 needs Node 18+) |

Firebase project: `hobby-hut-dev` (`.firebaserc`, `src/environments/`). It's the only project; there is no separate production.

## Commands

```bash
npm ci --legacy-peer-deps   # plain `npm ci` fails on a firebase peer dependency conflict
npm start               # ng serve, dev server on http://localhost:4200
npx ng build            # web build into www/ (does NOT trigger iOS sync)
npm run build           # ng build, then postbuild runs `cap sync ios`
npm run open:ios        # open the Xcode project
cd functions && firebase deploy --only functions
```

- `npm test`: **broken**. `angular.json` points to `karma.conf.js`, which doesn't exist.
- `npm run lint`: **broken**. It uses the `tslint` builder, which no longer exists in this Angular version.
- `.github/workflows/`: legacy TestFlight pipeline; triggers on `master` and uses Node 12. Update it before relying on it.

Verify changes with `npx ng build` (should finish with no errors; the existing "environment.prod.ts is unused" warning is known).

## Layout

```
src/app/
  core/core.facade.ts   central service (~2,000 lines): Firestore/Auth calls and app state; injected almost everywhere
  core/core.model.ts    shared interfaces
  <page>/               lazy-loaded Ionic pages: home, home-main, hobby-room, chat, post-chat, messages,
                        profile, settings, sign-in, tabs (routing in app-routing.module.ts / tabs-routing.module.ts)
  shared/               reusable components, declared in shared.module.ts (timer, create-post, filters, ...)
  *.service.ts          auth, message, alert, strings services
src/environments/       Firebase web config (public identifiers, not secrets)
admin/                  the client's admin page (ads, how-to videos): plain HTML/JS, no build step; see
                        docs/admin-page.md
functions/              Cloud Functions (Node 18 runtime): sendNotification (FCM via firebase-admin)
ios/App/                Capacitor iOS project (GoogleService-Info.plist lives here)
resources/, scripts/    icon/splash sources and the copy script
docs/security/          incident report and cleanup changelog: read before touching config, scripts or assets
```

## Conventions

- Prettier: single quotes, 100-column lines (`.prettierrc.json`).
- Keep Firestore access in `CoreFacade` or the existing services rather than calling Firebase directly from components.
- Pages are lazy-loaded modules; shared UI goes in `shared/` and is registered in `shared.module.ts`.
- Use the existing `@angular/fire/compat` APIs unless you are deliberately migrating a feature.
- The repo uses CRLF line endings. Don't reformat or re-save files wholesale; diffs should contain only real changes.

## Ground rules for changes (mandatory)

These apply to every AI agent and every contributor:

1. **Never push to `main`.** No direct commits, no force-pushes, no deleting or rewriting shared branches.
2. **Work on a branch.** Start from the latest `main` and name it `feature/<topic>` or `fix/<topic>`. Commit and push that branch only when the person you work for asks.
3. **Open a pull request into `main`.** Say what changed, why, and how it was tested. Agents never approve or merge pull requests; @Shees-Ali reviews them, and a person merges.
4. **Never deploy or touch live data.** No `firebase deploy`, no TestFlight or App Store uploads, no writes to the `hobby-hut-dev` project: it is the only Firebase project, so it is the live one. Use the emulators for testing.
5. **Ask before changing** `firestore.rules`, `storage.rules`, `firebase.json`, `functions/`, `ios/`, `.github/`, `.claude/`, dependencies, or these rules.
6. **Keep changes small.** One topic per pull request, no unrelated refactoring or reformatting.
7. **Verify first.** `npx ng build` must pass before a pull request is opened.
8. **Never commit secrets,** and follow the security rules below. If a task conflicts with a rule, stop and ask.

## Security rules (mandatory)

This repository was previously compromised through forged commits that planted malware. See [docs/security/incident-report-2026-11.md](docs/security/incident-report-2026-11.md). Treat the following as hard rules:

- **No auto-running code.** Never add `.vscode/tasks.json` (especially `runOn: folderOpen`), `.vscode/settings.json` that enables automatic tasks, git hooks, or npm lifecycle scripts (`preinstall`, `postinstall`, `prepare`, …) without explicit approval. `/.vscode` is git-ignored on purpose.
- **npm scripts stay plain.** `start` / `build` must not run extra scripts (`node init`, `node api.js`, …).
- **No executable code in assets.** Fonts, images and other files under `src/assets/`, `ios/` and `resources/` must be what their extension says. Never add files to `AppIcon.appiconset` other than icons.
- **No dynamic code execution.** No `eval`, `new Function`, `child_process` in app code, or fetching code at runtime.
- **No secrets in git.** `.env*`, `*.p8` and `service-account*.json` are ignored. Cloud Functions use default credentials (`admin.initializeApp()`); don't reintroduce key files.
- **Environment files ship inside the app.** `src/environments/*.ts` is compiled into the JavaScript bundle, so anyone can read it. Only public client config (the Firebase web config) belongs there: never secrets, and never encoded values such as base64 strings.
- **Known weaknesses, don't spread them:** `firestore.rules` let any signed-in user the owner has not blocked read all public profiles (including email and phone number; the phone contact query cannot check for blocks), and any signed-in user read all games, and leave group chats made before private profiles open until their author's app fills them in; `sendNotification` requires sign-in but has no rate limit; phone sign-in has no App Check, which allowed SMS pumping from Sep to Nov 2026 (SMS is now limited to US numbers).
- **Review red flags:** large whitespace-only diffs, very long lines or lines padded with spaces, base64 or otherwise encoded strings, unexpected new dependencies, and edits to `.gitignore`.
