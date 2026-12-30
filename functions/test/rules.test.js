'use strict';

// Tests firestore.rules and storage.rules against the emulator, using the web SDK the app uses.
// Run from functions/: npm run test:emulator

const test = require('node:test');
const assert = require('node:assert/strict');
const admin = require('firebase-admin');
const firebase = require('firebase/compat/app').default;
require('firebase/compat/firestore');
require('firebase/compat/storage');

const host = process.env.FIRESTORE_EMULATOR_HOST;
const projectId = process.env.GCLOUD_PROJECT || 'demo-hobbyhut';
if (!host || !projectId.startsWith('demo-')) {
  throw new Error('Refusing to run without the emulator and a demo project.');
}

const seed = admin.initializeApp({ projectId }, 'rules-seed').firestore();
const [hostname, port] = host.split(':');
const apps = [];

function as(uid, claims = {}) {
  const app = firebase.initializeApp({ projectId, apiKey: 'emulator' }, `rules-${apps.length}`);
  apps.push(app);
  const db = app.firestore();
  db.useEmulator(hostname, Number(port), {
    mockUserToken: { sub: uid, user_id: uid, ...claims },
  });
  return db;
}

/** A user's view of the Storage bucket. */
function filesAs(uid, claims = {}) {
  const app = firebase.initializeApp(
    { projectId, apiKey: 'emulator', storageBucket: `${projectId}.appspot.com` },
    `rules-${apps.length}`,
  );
  apps.push(app);
  const storage = app.storage();
  const [storageHost, storagePort] = process.env.FIREBASE_STORAGE_EMULATOR_HOST.split(':');
  storage.useEmulator(storageHost, Number(storagePort), {
    mockUserToken: { sub: uid, user_id: uid, ...claims },
  });
  return storage;
}

const allowed = (promise) => assert.doesNotReject(promise);
const refused = (promise) => assert.rejects(promise, { code: 'permission-denied' });
const union = (value) => firebase.firestore.FieldValue.arrayUnion(value);
const remove = (value) => firebase.firestore.FieldValue.arrayRemove(value);

let alice;
let bob;

test.before(async () => {
  alice = as('alice');
  bob = as('bob');
  await seed.doc('users/alice').set({ friend: [], chats: [], displayName: 'Alice' });
  await seed.doc('users/bob').set({ friend: [], chats: [], displayName: 'Bob' });
  await seed.doc('users/priv').set({ friend: [], chats: [], isPrivate: true });
});

test.after(async () => {
  await Promise.all(apps.map((app) => app.delete()));
});

test('profiles: only link changes to someone else', async () => {
  await allowed(alice.doc('users/alice').update({ displayName: 'A' }));
  await refused(alice.doc('users/bob').update({ displayName: 'hacked' }));
  await refused(alice.doc('users/bob').update({ isPrivate: true }));
  await refused(alice.doc('users/bob').update({ friend: union('mallory') }));
  await allowed(alice.doc('users/bob').update({ friend: union('alice') }));
  await allowed(alice.doc('users/bob').update({ friend: remove('alice') }));
});

test('a private user cannot be added without having asked', async () => {
  await refused(alice.doc('users/priv').update({ friend: union('alice') }));
  await seed.doc('chats/alice_priv').set({
    participantIds: ['priv', 'alice'],
    meta: { isMessageRequest: true, lastSenderID: 'priv' },
  });
  await allowed(alice.doc('users/priv').update({ friend: union('alice') }));
});

test('a profile is closed to people its owner has blocked', async () => {
  await seed.doc('users/erin').set({ friend: ['bob'], isPrivate: false, blockedUsers: ['alice'] });
  await refused(alice.doc('users/erin').get());
  await allowed(bob.doc('users/erin').get());
  await allowed(as('erin').doc('users/erin').get());
  // Blocking wins over a friendship that is still there, and works for private users too.
  await seed.doc('users/erin').update({ friend: ['alice'], isPrivate: true });
  await refused(alice.doc('users/erin').get());
});

test('device tokens belong to their owner', async () => {
  await allowed(alice.doc('devices/alice').set({ tokens: union('t') }, { merge: true }));
  await refused(bob.doc('devices/alice').get());
  await refused(bob.doc('devices/alice').set({ tokens: [] }));
});

test('chats are visible to their participants only', async () => {
  const chat = {
    participantIds: ['bob', 'alice'],
    meta: { isMessageRequest: true, lastSenderID: 'alice' },
  };
  await allowed(alice.doc('chats/alice_bob').get());
  await allowed(alice.doc('chats/alice_bob').set(chat));
  await allowed(bob.collection('chats').where('participantIds', 'array-contains', 'bob').get());
  await refused(as('mallory').doc('chats/alice_bob').get());
  // Nobody can make it look as if the other person sent the request.
  await refused(alice.doc('chats/alice_bob').update({ 'meta.lastSenderID': 'bob' }));
});

test('hobby lists, username claims and unknown collections', async () => {
  await refused(alice.doc('hobbies/h').set({ name: 'x' }));
  await refused(alice.doc('hobbies/h/members/alice').set({ uid: 'alice' }));
  await allowed(alice.doc('usernames/al').set({ uid: 'alice' }));
  await refused(bob.doc('usernames/al').set({ uid: 'bob' }));
  await refused(alice.doc('notified/x').set({}));
  await refused(alice.doc('anything/x').get());
});

// The tests below repeat the writes the app makes, so the rules cannot break it unnoticed.

test('app writes: request, accept, message, top five, unfriend', async () => {
  const carol = as('carol');
  const dan = as('dan');
  await seed.doc('users/carol').set({ friend: [], chats: [], isPrivate: true });
  await seed.doc('users/dan').set({ friend: [], chats: [] });
  const id = 'carol_dan';

  // ensureChat: the private user carol sends dan a request.
  await allowed(
    carol.runTransaction(async (tx) => {
      await tx.get(carol.doc(`chats/${id}`));
      tx.set(carol.doc(`chats/${id}`), {
        messages: [],
        participantIds: ['dan', 'carol'],
        participants: [{ uid: 'dan' }, { uid: 'carol' }],
        meta: { isMessageRequest: true, lastSenderID: 'carol', block: '' },
      });
      tx.update(carol.doc('users/carol'), { chats: union('dan') });
    }),
  );

  // acceptRequest: dan accepts, which adds both as friends in the same transaction.
  await allowed(
    dan.runTransaction(async (tx) => {
      await tx.get(dan.doc(`chats/${id}`));
      tx.update(dan.doc(`chats/${id}`), {
        'meta.isMessageRequest': false,
        'meta.lastSenderID': 'dan',
        participantIds: ['dan', 'carol'],
        participants: [{ uid: 'dan' }, { uid: 'carol' }],
      });
      tx.update(dan.doc('users/dan'), { friend: union('carol') });
      tx.update(dan.doc('users/carol'), { friend: union('dan') });
    }),
  );

  // sendMessage and top five.
  await allowed(
    carol.doc(`chats/${id}`).update({
      messages: union({ text: 'hi' }),
      'meta.lastMessage': 'hi',
      'meta.isMessageRequest': false,
      'meta.lastSenderID': 'carol',
    }),
  );
  await allowed(
    dan.doc(`chats/${id}`).update({ 'meta.isInTopFive.dan': true, 'meta.topFivePosition.dan': 0 }),
  );

  // endChat with block.
  const batch = dan.batch();
  batch.delete(dan.doc(`chats/${id}`));
  batch.update(dan.doc('users/dan'), {
    chats: remove('carol'),
    friend: remove('carol'),
    blockedUsers: union('carol'),
  });
  batch.update(dan.doc('users/carol'), { chats: remove('dan'), friend: remove('dan') });
  await allowed(batch.commit());

  // The blocked user cannot come back.
  await refused(carol.doc('users/dan').update({ friend: union('carol') }));
  await refused(
    carol.doc(`chats/${id}`).set({
      participantIds: ['dan', 'carol'],
      meta: { isMessageRequest: true, lastSenderID: 'carol' },
    }),
  );
});

test('app writes: adding a public user straight away', async () => {
  await seed.doc('users/erin').set({ friend: [], chats: [] });
  await seed.doc('users/fay').set({ friend: [], chats: [] });
  const erin = as('erin');
  const batch = erin.batch();
  batch.update(erin.doc('users/erin'), { friend: union('fay') });
  batch.update(erin.doc('users/fay'), { friend: union('erin') });
  await allowed(batch.commit());
});

test('app writes: ready-now timers, and nobody else can change them', async () => {
  const timer = { name: 'Tennis', time: 1 };
  await seed.doc('users/gus').set({ friend: [], isActive: [] });
  const gus = as('gus');
  const start = gus.batch();
  start.update(gus.doc('users/gus'), { isActive: [timer] });
  start.set(gus.doc('active/gus'), { uid: 'gus', hobby: [timer], isPrivate: false });
  await allowed(start.commit());
  await refused(alice.doc('active/gus').set({ uid: 'gus', hobby: [], isPrivate: false }));
  await refused(alice.doc('active/gus').delete());
  await refused(alice.doc('users/gus').update({ isActive: [] }));
  const stop = gus.batch();
  stop.update(gus.doc('users/gus'), { isActive: [] });
  stop.delete(gus.doc('active/gus'));
  await allowed(stop.commit());
});

test('app writes: games, posts, group chats, location and sign-up', async () => {
  const coordinates = new firebase.firestore.GeoPoint(1, 2);
  const location = { coordinates, g: { geohash: 's0', geopoint: coordinates } };

  const game = alice.doc('games/g1');
  const ref = (db, uid) => db.doc(`users/${uid}`);
  await allowed(
    game.set({ player1: ref(alice, 'alice'), player2: ref(alice, 'bob'), status: 'pending' }),
  );
  await allowed(bob.doc('games/g1').set({ status: 'accepted' }, { merge: true }));
  await refused(as('mallory').doc('games/g1').set({ status: 'x' }, { merge: true }));

  await allowed(
    alice.doc('posts/p').set({ createdBy: 'alice', messageCount: 0, chatId: 'c', isPrivate: false }),
  );
  await allowed(alice.doc('posts/p').update(location));
  await allowed(bob.doc('posts/p').update({ messageCount: 1 }));
  await refused(bob.doc('posts/p').update({ subject: 'x' }));
  await refused(bob.doc('posts/p').delete());

  await allowed(
    alice.doc('posts-chat/c').set({
      createdBy: 'alice',
      isPrivate: false,
      participantIds: ['alice'],
      participants: [{ uid: 'alice' }],
    }),
  );
  // Joining, writing, and what a member may not do.
  await allowed(
    bob.doc('posts-chat/c').update({
      participants: [{ uid: 'alice' }, { uid: 'bob' }],
      participantIds: union('bob'),
    }),
  );
  await allowed(bob.doc('posts-chat/c').update({ messages: union({ text: 'hi' }) }));
  await refused(bob.doc('posts-chat/c').update({ participantIds: union('mallory') }));
  await refused(bob.doc('posts-chat/c').update({ isPrivate: true }));
  await refused(bob.doc('posts-chat/c').delete());
  await allowed(bob.collection('posts-chat').where('participantIds', 'array-contains', 'bob').get());
  await refused(bob.collection('posts-chat').get());
  await allowed(alice.doc('posts/p').delete());

  await seed.doc('hobbies/h/members/alice').set({ uid: 'alice' });
  await allowed(alice.doc('hobbies/h/members/alice').update(location));
  await refused(bob.doc('hobbies/h/members/alice').update(location));
  await allowed(alice.collection('hobbies/h/members').get());

  await allowed(as('hal').doc('users/hal').set({ uid: 'hal', friend: [] }, { merge: true }));
  await allowed(alice.doc('users/alice').update(location));
  await allowed(
    alice.collection('users').where('phoneNumber', 'in', ['1']).where('isPrivate', '==', false).get(),
  );
  await refused(alice.collection('users').where('phoneNumber', 'in', ['1']).get());
});

test('a private user is visible to friends only', async () => {
  await seed.doc('users/pia').set({ friend: ['fran'], blockedUsers: ['bad'], isPrivate: true });
  await seed.doc('users/fran').set({ friend: ['pia'], isPrivate: false });
  await seed.doc('users/stan').set({ friend: [], isPrivate: false });
  await seed.doc('cards/pia').set({ uid: 'pia', displayName: 'Pia' });
  await seed.doc('active/pia').set({ uid: 'pia', hobby: [], isPrivate: true });
  await seed
    .doc('posts/secret')
    .set({ createdBy: 'pia', chatId: 'sc', isPrivate: true, messageCount: 0 });
  await seed.doc('posts-chat/sc').set({
    createdBy: 'pia',
    isPrivate: true,
    participantIds: ['pia', 'old'],
    participants: [],
  });
  const pia = as('pia');
  const fran = as('fran');
  const stan = as('stan');

  // Profile and card.
  await allowed(pia.doc('users/pia').get());
  await allowed(fran.doc('users/pia').get());
  await refused(stan.doc('users/pia').get());
  await allowed(stan.doc('cards/pia').get());
  await refused(as('bad').doc('cards/pia').get());
  await refused(stan.collection('cards').get());
  await refused(stan.doc('cards/pia').set({ displayName: 'x' }));
  await refused(stan.collection('users').get());

  // Ready now.
  await allowed(fran.doc('active/pia').get());
  await refused(stan.doc('active/pia').get());
  await allowed(fran.doc('active/nobody').get());
  await allowed(stan.collection('active').where('isPrivate', '==', false).get());
  await refused(stan.collection('active').get());

  // Posts and their group chats.
  await allowed(fran.collection('posts').where('createdBy', '==', 'pia').get());
  await refused(stan.collection('posts').where('createdBy', '==', 'pia').get());
  await refused(stan.doc('posts/secret').get());
  await refused(stan.collection('posts').get());
  await allowed(stan.collection('posts').where('isPrivate', '==', false).get());
  await allowed(stan.collection('posts').where('createdBy', '==', 'stan').get());
  await allowed(fran.doc('posts-chat/sc').get());
  await refused(stan.doc('posts-chat/sc').get());
  await refused(stan.doc('posts-chat/sc').update({ participantIds: union('stan') }));
  // Someone already in the group chat keeps the post.
  const old = as('old');
  await allowed(old.doc('posts-chat/sc').get());
  await allowed(old.collection('posts').where('chatId', '==', 'sc').get());
  await refused(stan.collection('posts').where('chatId', '==', 'sc').get());

  // Removing a friend ends their access.
  await allowed(pia.doc('users/pia').update({ friend: [] }));
  await refused(fran.doc('users/pia').get());
  await refused(fran.doc('active/pia').get());
});

test('app writes: filling in the visibility of older posts', async () => {
  await seed.doc('users/ola').set({ friend: [], isPrivate: false });
  await seed.doc('posts/o').set({ createdBy: 'ola', chatId: 'oc' });
  await seed.doc('posts-chat/oc').set({ participants: [{ uid: 'ola' }] });
  const ola = as('ola');
  await allowed(ola.collection('posts').where('createdBy', '==', 'ola').get());
  await allowed(ola.doc('posts/o').update({ isPrivate: true }));
  await allowed(ola.doc('posts-chat/oc').get());
  await allowed(
    ola.doc('posts-chat/oc').update({ createdBy: 'ola', isPrivate: true, participantIds: ['ola'] }),
  );
  await allowed(ola.doc('cards/ola').set({ uid: 'ola' }));
  await allowed(ola.doc('active/ola').get());
});

test('settings videos: everyone reads the list, only admins change it', async () => {
  const boss = as('boss', { admin: true });
  const list = { videos: [{ id: 'v', title: 'V', src: 'https://x/v', thumbnail: 'https://x/t' }] };
  // The app checks for the list before the client has ever saved one.
  await allowed(alice.doc('appContent/settingsVideos').get());
  await refused(alice.doc('appContent/settingsVideos').set(list));
  await refused(as('fake', { admin: 'true' }).doc('appContent/settingsVideos').set(list));
  await allowed(boss.doc('appContent/settingsVideos').set(list));
  await refused(boss.doc('appContent/settingsVideos').set({ videos: 'none' }));
  await refused(boss.doc('appContent/settingsVideos').delete());
  await refused(boss.doc('appContent/other').set(list));
  // Being an admin gives no access to people's data.
  await refused(boss.doc('users/alice').update({ displayName: 'x' }));
  await refused(boss.doc('devices/alice').get());
});

test('storage: only admins manage ads and videos', async () => {
  const denied = (promise) => assert.rejects(promise, { code: 'storage/unauthorized' });
  const bytes = new Uint8Array([1, 2, 3]);
  const png = { contentType: 'image/png', customMetadata: { link: 'https://example.com' } };
  const mp4 = { contentType: 'video/mp4' };
  const boss = filesAs('boss', { admin: true });
  const user = filesAs('alice');

  await denied(user.ref('ads_new/a.png').put(bytes, png));
  await allowed(boss.ref('ads_new/a.png').put(bytes, png));
  await denied(boss.ref('ads_new/a.svg').put(bytes, { contentType: 'image/svg+xml' }));
  await denied(boss.ref('ads_new/a.html').put(bytes, { contentType: 'text/html' }));
  await denied(boss.ref('ads_new/big.png').put(new Uint8Array(5 * 1024 * 1024), png));

  // What the app does to show ads.
  const ads = await user.ref('ads_new').listAll();
  assert.equal(ads.items.length, 1);
  const meta = await ads.items[0].getMetadata();
  assert.equal(meta.customMetadata.link, 'https://example.com');

  await denied(user.ref('ads_new/a.png').updateMetadata({ customMetadata: { link: 'x' } }));
  await allowed(boss.ref('ads_new/a.png').updateMetadata({ customMetadata: { link: 'x' } }));
  await denied(user.ref('ads_new/a.png').delete());
  await allowed(boss.ref('ads_new/a.png').delete());

  await denied(user.ref('setting_videos/v.mp4').put(bytes, mp4));
  await allowed(boss.ref('setting_videos/v.mp4').put(bytes, mp4));
  await denied(boss.ref('setting_videos/v.png').put(bytes, png));
  await allowed(boss.ref('setting_videos/thumbnails/v.png').put(bytes, png));
  await denied(user.ref('setting_videos/thumbnails/v.png').put(bytes, png));
  await denied(user.ref('setting_videos/v.mp4').delete());
  await allowed(boss.ref('setting_videos/v.mp4').delete());

  // Other people's photos and everything else stay closed, to admins too.
  await denied(boss.ref('users/alice/profile-pic/p.png').put(bytes, png));
  await allowed(user.ref('users/alice/profile-pic/p.png').put(bytes, png));
  await denied(boss.ref('assets/x.png').put(bytes, png));
});
