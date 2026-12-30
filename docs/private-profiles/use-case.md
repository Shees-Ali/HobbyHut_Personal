# Use case: private profiles

**Status:** draft for review, 2026-12-05.
**Related:** [implementation-plan.md](implementation-plan.md)

## Goal

A user who does not want strangers to see them, for example a woman who wants to control who
finds her, can limit her profile to her friends and still let people she chooses add her.

## People

| Role | Meaning |
|---|---|
| Owner | Has set their profile to private |
| Friend | Accepted contact of the owner (in the owner's `friend` list) |
| Stranger | Everyone else, including someone whose request is still pending |

## Main flows

### 1. Make the profile private
1. The owner opens their profile and switches on **Private profile**.
2. A confirmation explains what changes. The owner confirms.
3. The owner disappears from every listing for strangers. Friends see no difference.

### 2. Be found and added
1. The owner tells someone their username.
2. That person types the **exact** username in search (letter case does not matter).
   Partial usernames and names return nothing.
3. A minimal card appears: photo, name, username and a lock.
4. They tap **Send friend request**. The button changes to **Requested**.
5. The owner accepts or declines. Only after accepting can the new friend see the profile.

### 3. Make the profile public again
The owner switches the toggle off and confirms. They appear in listings again.
Requests that are still pending stay pending.

### 4. End a friendship
Removing or blocking a friend ends their access immediately. A blocked person gets no search
result, even with the exact username.

## Who sees what, when the owner is private

| Place | Friend | Stranger |
|---|---|---|
| Hobby room member list | Yes | No |
| "Anyone ready" and timers | Yes | No |
| Home screen member avatars | Yes | No |
| Phone contacts match | Yes | No |
| Posts the owner wrote, and their group chats | Yes | No (unless already in the group chat) |
| Exact username search | Yes | Minimal card |
| Full profile (about, hobbies, last active, record book) | Yes | No |
| Name and photo in a group chat or old game record | Yes | Shown; tapping opens the minimal card |

## Rules

- New and existing accounts are public until the user switches.
- Adding a private user always needs their approval. Adding a public user works as it does today.
- The owner can still browse public profiles, hobby rooms and posts.
- Messaging or challenging a private user requires being friends.
- Accepted chats need no data change: accepting a request already makes both users friends.
- The app is not widely used yet, so support for old app versions and careful migration of
  existing accounts are out of scope.

## Acceptance criteria

1. With a private test account, a stranger account cannot find it in any listing in the table.
2. Searching its exact username returns only the minimal card; a partial username returns nothing.
3. The stranger sees the full profile only after the owner accepts the request.
4. A friend sees the owner everywhere, as before.
5. Removing the friend hides the profile from them again without restarting the app.
6. A stranger who reads the database directly, bypassing the app, is refused.

## Open points

| # | Question | Suggested answer |
|---|---|---|
| 1 | When a private user sends a request to a stranger, what does the recipient see? | The minimal card until they accept |
| 2 | Can a declined sender ask again? | Keep today's answer (no); see [open-decisions.md](../open-decisions.md) item 1 |
| 3 | Can a private user create posts? | Yes, visible to friends only |
