# Admin page

A small web page where the client manages what the app loads from Firebase:

- **Ads** in the hobby rooms: add, delete, change the link.
- **How-to videos** in the settings: add, edit, reorder, delete.

It is plain HTML and JavaScript in `admin/`, served by a second Firebase Hosting site.

## How it works

| Content | Stored in |
|---|---|
| Ads | Files in Storage `ads_new/`; the link is the file's custom metadata field `link` |
| Videos | Files in Storage `setting_videos/` (cover images in `setting_videos/thumbnails/`); titles, order and URLs in Firestore `appContent/settingsVideos` |

Until a video list is saved for the first time, the page and the app both show the four original
videos (`DEFAULT_VIDEOS` in `admin/app.js`, `DEFAULT_GUIDE_VIDEOS` in
`src/app/core/guide-videos.ts`; keep them the same). Deleting one of those four only takes it off
the list. Its file stays in Storage, because older app versions still play it.

App versions from before this change ignore the list and keep showing the original videos.

## Who has access

Changes are only accepted from accounts with the custom claim `admin: true`. `storage.rules` and
`firestore.rules` check it; the page itself is public but useless without it.

## First-time setup

1. In the Firebase console, enable **Google** under Authentication > Sign-in method.
2. Create the site: `firebase hosting:sites:create hobbyhut-admin`. If the name is taken, pick
   another and change it in `.firebaserc`.
3. Add the site's address (`hobbyhut-admin.web.app`) under Authentication > Settings >
   Authorized domains.
4. Deploy: `firebase deploy --only hosting:admin,storage,firestore:rules`.
   This publishes the **whole** rules files, including anything else in them that is not live yet.
5. The client opens the page and signs in with Google once. It says "No access yet".
6. Give access, from `functions/`, signed in with your own Google account
   (`gcloud auth application-default login`):
   `node scripts/set-admin.js client@example.com`. Add `--remove` to take it away.
7. The client presses "Check again".

Signing in creates an ordinary, empty HobbyHut account for that Google account. It has no hobbies,
so nobody sees it in the app.

## Trying it locally

`firebase emulators:start --project demo-hobbyhut --only auth,firestore,storage,hosting:admin`,
then open <http://127.0.0.1:5000>. On a local address the page only talks to the emulators.
This needs a current Firebase CLI with Java 21 or newer. The CLI version in this project's
`node_modules` (12.9) runs the rules tests on older Java, but cannot serve the page on Node 22.

The rules are tested by `functions/test/rules.test.js` (`npm run test:emulator` in `functions/`).
