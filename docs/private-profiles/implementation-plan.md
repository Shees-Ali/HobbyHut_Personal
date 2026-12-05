# Implementation plan: private profiles

**Status:** 2026-12-05. Steps 1 to 6 are built. Step 7 (deploy) is still to do. Nothing is deployed.
**Behaviour:** [use-case.md](use-case.md)

The work is split into **Part A (what the user experiences)** and **Part B (enforcement in the
database)**. Part A alone only hides things on screen, so the feature should be released when both
are done.

## 1. Where the toggle goes

### Options considered

| Placement | For | Against | Verdict |
|---|---|---|---|
| Row at the top of the white card on your own profile | Visible without scrolling; state is obvious every visit | Pushes hobbies down by one row | **Recommended** |
| Below "Add / Remove Hobbies" and "Turn Off Timers" | Leaves hobbies at the top | Likely below the fold on small phones; easy to miss | Second choice |
| Icon on the cover photo | Takes no space | Photo already has upload and reposition icons; easy to tap by mistake; meaning unclear | No |
| Settings page only | Conventional | Settings is mostly notification switches; state is invisible from the profile | No |

### Recommended layout (own profile only)

```
 [ cover photo                                  (move) (upload) ]
   Sara, 27  [lock]
   @sara_k
 ┌──────────────────────────────────────────────────────────────┐
 │ [lock]  Private profile                              ( ON  ) │
 │         Only friends can see you                             │
 ├──────────────────────────────────────────────────────────────┤
 │ hobby icons and chips                                        │
 │ [ Add / Remove Hobbies ]        [ Turn Off Timers ]          │
 │ About me ...                                                 │
```

### Behaviour and design notes
- A full-width `ion-item` with `ion-toggle`, styled like the existing `.hobby-header` band
  (`#eef2f7`), at least 56px high.
- A small lock icon next to the name in the header while private, so the state shows at a glance.
- The switch only changes after the user confirms. While saving it is disabled; if saving fails it
  returns to its old position and a toast explains (use `coreFacade.feedback.run`).
- State is shown by icon and text, not colour alone.
- Use dark text. The profile page forces `ion-label span` to `#3dc2ff`, which has low contrast on
  white, so the new row must not inherit it.
- Do not copy the record book toggle's hover popover; hover does not work on touch screens.

### Copy

| Element | Text |
|---|---|
| Toggle label | Private profile |
| Subtitle, off | Anyone can find and view you |
| Subtitle, on | Only friends can see you |
| Confirm on: title | Make your profile private? |
| Confirm on: body | Only friends will see you in hobby rooms, "Anyone ready" and contacts. Others can find you only by your exact username, and you approve every request. |
| Confirm on: buttons | Make private / Keep public |
| Confirm off: title | Make your profile public? |
| Confirm off: body | Anyone using the app will be able to find and view you. |
| Confirm off: buttons | Make public / Stay private |
| Locked profile: title | This profile is private |
| Locked profile: body | Become friends to see their hobbies and activity. |
| Locked profile: button | Send friend request, then Requested |
| Search field | Enter exact username |
| Search, no result | No one found. Check the spelling of the username. |

## 2. Part A: user experience

### A1. Setting and toggle
- `core.model.ts`: add `isPrivate?: boolean` to `User` (missing means public); normalise it in
  `normalize.ts`.
- `core.facade.ts`: add `setProfilePrivacy(isPrivate)`.
- `profile.page.*`: the row, confirmation and header lock described above.
- `functions/index.js`: `starterUserDoc` sets `isPrivate: false`.

### A2. Friend requests for private users
Today `addFriend` makes two users friends instantly (username search and phone contacts).
- For a private target, send a request instead; for a public target, keep today's behaviour.
- `search-friends`: lock icon on private results; buttons show Add Friend / Requested / Friends.
  Today a pending request is shown as "Friends", which needs fixing.
- `requests`: accept and decline work as today. Use the chat's stored name and photo when the
  sender's profile cannot be read.

### A3. Locked profile
- `profile.page.*`: a stranger viewing a private user sees the minimal card and request button.
  No about answers, hobbies, last active, record book, Message or Challenge.
- Fix an existing bug on the way: the record book's public/private switch is not applied to
  visitors. The template shows the records whenever there are any, and reads the viewer's own
  setting.

### A4. Listings
Private users are not copied into the hobby member lists. Friends' apps read their private
friends' own documents and add them to the lists, applying the same filters there.

| Surface | Public users | Private friends | Code |
|---|---|---|---|
| Hobby room and home avatars | Hobby member lists | Read from friends' profiles | `hobby-room.page.ts`, `home.page.ts`, `home-main.page.ts` |
| Anyone ready | `active` entries marked public | Friends' entries read by id | `anyone-ready.component.ts`, `fetchActiveUsers` |
| Posts and group chats | Posts marked public | Friends' posts | `getPostWithRadius`, hobby room post list, `createPost` |
| Phone contacts | Query public users only | Already friends | `checkIfContactIsRegistered` |

The author's app marks its own `active` entry and posts as private, and updates its posts when the
toggle changes.

## 3. Part B: enforcement with security rules

### B1. Why the current setup cannot enforce it
- `firestore.rules` lets any signed-in user read and write every document, including adding
  themselves to someone's `friend` list.
- Rules cannot hide single fields, and lists must be filtered by the query itself.

### B2. Rules and data

| Need | Approach |
|---|---|
| Protect a private profile | `users/{uid}` readable by the owner, friends, or anyone if public |
| Find by exact username | `usernames/{name}` gives the user id. The owner's app keeps name, username and photo in `cards/{uid}`, which is fetched by id, never listed, and refused to blocked users |
| Friend approval | A sender cannot add themselves to a private user's friend list. Only accepting a pending request adds both |
| Unfriend and block | A user may remove their own uid from another's friend list |
| Posts and "ready now" | Readable if marked public, or by the author's friends |
| Expired timers and posts | Each app removes only its own; listings ignore expired entries |
| Everything else | Rules for `hobbies`, `members`, `chats`, `posts-chat`, `games`; all other paths denied |

`isUsernameAvailable` and username search must use the `usernames` records instead of querying
`users`.

### B3. Cloud Functions
No new functions. One change to the existing `syncUserProfile`: private users are not published to
hobby member lists.

### B4. Places that read another user's document and must cope with a refusal
Profile page (including record book players), requests, messages, `requireOtherUser`,
`acceptRequest`, `endChat`, notifications, game components and `app.component.ts` game handling.
Each falls back to the name and photo already stored, or the username record.

### B5. Notifications (done)
A stranger's app used to read the recipient's device token to send a request notification. Now:
- Tokens live in `devices/{uid}`, readable only by the owner.
- The app calls `sendNotification` with its ID token and names only the event (`type`, `id`).
- The function checks that the caller is involved and decides recipients and text
  (`functions/notify.js`). Blocks, friendship and the recipient's switches are applied there.

## 4. Order of work

Each step ends with testing and a report, then waits for your go-ahead.

| Step | Content | Checked by |
|---|---|---|
| 1 | A1: setting and toggle (done) | `npx ng build` |
| 2 | B3: sync leaves private users off hobby lists (done) | Function unit tests |
| 3 | A2 and A3: requests, search, locked profile (built) | Build and logic tests; the two-account check is still to do |
| 4 | A4 and B4: listings and fallbacks (built) | Build, friend and stranger accounts |
| 5 | B5: notifications (done) | Function unit tests, `npx ng build` |
| 6 | B2: rules and the posts index (built) | Emulator tests with allowed and refused cases |
| 7 | Deploy functions, rules and index. Older accounts and posts are filled in by their owner's app | Acceptance criteria in the use case |

Step 7 changes the shared `hobby-hut-dev` project. It will not run without your explicit approval.

## 5. Risks and unknowns

- **Rules not yet proven:** the approaches in B2 need emulator tests.
- **Rules breaking screens:** many reads assume full access. Step 6 needs a pass through every
  main screen.
- **Reads per friend:** loading private friends one by one is fine at the current scale.
- **Photos:** a photo link someone already saved keeps working.
- **Existing data:** documents without the new fields need a one-off backfill, or a reset of test
  data. Nothing is deleted without your approval.

## 6. Not included
- Moving email and phone number out of `users/{uid}`: friends could still read them, as today.
  Recommended as the next security task.
