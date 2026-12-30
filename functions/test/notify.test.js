'use strict';

// Unit tests for the notification permissions. No Firebase needed.

const test = require('node:test');
const assert = require('node:assert/strict');
const { SOURCES, isDocId, planNotification, mayReceive } = require('../notify');

const chat = (meta = {}) => ({
  participants: [{ uid: 'a' }, { uid: 'b' }],
  meta: { lastSenderID: 'a', isMessageRequest: true, ...meta },
});
const plan = (type, caller, source, hobby) =>
  planNotification(type, caller, { id: 'x', source, hobby });

test('isDocId: rejects values that could change the document path', () => {
  assert.equal(isDocId('a_b'), true);
  [undefined, '', 'a/b', 5, 'x'.repeat(201)].forEach((value) => assert.equal(isDocId(value), false));
});

test('unknown types, missing documents and outsiders are refused', () => {
  assert.equal(SOURCES.anything, undefined);
  assert.equal(plan('anything', 'a', chat()), null);
  assert.equal(plan('message', 'a', undefined), null);
  assert.equal(plan('message', 'c', chat()), null);
  assert.equal(plan('groupMessage', 'c', chat()), null);
});

test('newChat: only whoever started it, once', () => {
  const request = plan('newChat', 'a', chat());
  assert.deepEqual(request.recipients, ['b']);
  assert.equal(request.once, true);
  assert.equal(request.message('Ada').title, 'Friend Request Received');
  assert.equal(plan('newChat', 'b', chat()), null);
  assert.equal(
    plan('newChat', 'a', chat({ isMessageRequest: false })).message('Ada').title,
    'New Message Received',
  );
});

test('message and requestAccepted need friendship', () => {
  assert.equal(plan('message', 'b', chat()).requireFriend, true);
  assert.equal(plan('requestAccepted', 'b', chat()), null, 'still pending');
  assert.equal(plan('requestAccepted', 'b', chat({ isMessageRequest: false })).once, true);
});

test('groupMessage: everyone else in the group', () => {
  const group = { participants: [{ uid: 'a' }, { uid: 'b' }, { uid: 'c' }, { uid: 'b' }] };
  assert.deepEqual(plan('groupMessage', 'a', group).recipients, ['b', 'c']);
});

test('gameRequest: only player1 of a pending game', () => {
  const game = { player1: { id: 'a' }, player2: { id: 'b' }, status: 'pending' };
  assert.deepEqual(plan('gameRequest', 'a', game).recipients, ['b']);
  assert.equal(plan('gameRequest', 'b', game), null);
  assert.equal(plan('gameRequest', 'a', { ...game, status: 'accepted' }), null);
});

test('timerStarted: top five only, hobby name from the database', () => {
  const top = chat({ isInTopFive: { a: true } });
  assert.match(plan('timerStarted', 'a', top, { name: 'Tennis' }).message('Ada').body, /Tennis/);
  assert.equal(plan('timerStarted', 'b', top, { name: 'Tennis' }), null);
  assert.equal(plan('timerStarted', 'a', top, undefined), null);
});

test('mayReceive: blocks, friendship and the recipient switch', () => {
  const message = plan('message', 'a', chat());
  assert.equal(mayReceive(message, 'a', { friend: ['a'] }), true);
  assert.equal(mayReceive(message, 'a', { friend: [] }), false);
  assert.equal(mayReceive(message, 'a', { friend: ['a'], blockedUsers: ['a'] }), false);
  assert.equal(
    mayReceive(message, 'a', { friend: ['a'], pushNotificationSettings: { messagesReceived: false } }),
    false,
  );
  assert.equal(mayReceive(message, 'a', undefined), false);
});
