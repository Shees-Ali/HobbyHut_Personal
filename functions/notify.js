'use strict';

/**
 * Decides which push notification a signed-in caller may trigger. Pure functions (no
 * Firestore access) so the rules can be tested on their own; index.js loads the documents
 * and sends the result. The caller only names an event: recipients and text come from here.
 */

/** Which stored document `id` refers to, per notification type. */
const SOURCES = {
  newChat: 'chats',
  message: 'chats',
  requestAccepted: 'chats',
  timerStarted: 'chats',
  groupMessage: 'posts-chat',
  gameRequest: 'games',
};

/** A document id taken from the request. Rejects anything that could change the path. */
function isDocId(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 200 && !value.includes('/');
}

function participantUids(doc) {
  const participants = Array.isArray(doc && doc.participants) ? doc.participants : [];
  return participants.map((participant) => participant && participant.uid).filter(Boolean);
}

/** The other person in a 1:1 chat, or null if the caller is not in it. */
function chatPartner(chat, caller) {
  const uids = participantUids(chat);
  if (uids.length !== 2 || !uids.includes(caller)) {
    return null;
  }
  return uids.find((uid) => uid !== caller) || null;
}

/**
 * @param {string} type one of the keys of SOURCES
 * @param {string} caller uid of the signed-in user
 * @param {{id: string, source: object|undefined, hobby: object|undefined}} context
 * @returns {null | {
 *   recipients: string[],
 *   setting: string,          the recipient's notification switch that has to be on
 *   requireFriend: boolean,   the recipient must have the caller as a friend
 *   once: boolean,            may be sent only once per source document
 *   message: (senderName: string) => {title: string, body: string},
 *   data: {[key: string]: string},
 * }} null when the caller may not send this
 */
function planNotification(type, caller, { id, source, hobby }) {
  if (!source || !caller) {
    return null;
  }
  const meta = source.meta || {};
  const plan = (recipients, setting, title, body, data, options = {}) => ({
    recipients,
    setting,
    requireFriend: !!options.requireFriend,
    once: !!options.once,
    message: (name) => ({ title, body: body(name) }),
    data,
  });

  if (type === 'groupMessage') {
    const uids = participantUids(source);
    if (!uids.includes(caller)) {
      return null;
    }
    return plan(
      Array.from(new Set(uids.filter((uid) => uid !== caller))),
      'groupMessage',
      'New group message',
      (name) => `Received new group message from ${name}`,
      { chatID: id, request: 'request' },
    );
  }

  if (type === 'gameRequest') {
    const player1 = source.player1 && source.player1.id;
    const player2 = source.player2 && source.player2.id;
    if (player1 !== caller || !player2 || player2 === caller || source.status !== 'pending') {
      return null;
    }
    return plan(
      [player2],
      'proGameRequest',
      'New message',
      (name) => `Received new game request from ${name}`,
      { gameID: '', request: 'game-request' },
      { once: true },
    );
  }

  const partner = chatPartner(source, caller);
  if (!partner) {
    return null;
  }

  if (type === 'newChat') {
    if (meta.lastSenderID !== caller) {
      return null;
    }
    const isRequest = !!meta.isMessageRequest;
    return plan(
      [partner],
      'messagesRequested',
      isRequest ? 'Friend Request Received' : 'New Message Received',
      (name) =>
        isRequest
          ? `You have received a Friend Request from ${name}`
          : `You have received a new message from ${name}`,
      { chatID: '', request: 'request' },
      { once: true },
    );
  }

  if (type === 'message') {
    return plan(
      [partner],
      'messagesReceived',
      'New message',
      (name) => `Received new message from ${name}`,
      { chatID: id, request: 'message' },
      { requireFriend: true },
    );
  }

  if (type === 'requestAccepted') {
    if (meta.isMessageRequest) {
      return null;
    }
    return plan(
      [partner],
      'messagesReceived',
      'Message Request Accepted',
      (name) => `${name} accepted your message request`,
      { chatID: '', request: 'Accept' },
      { requireFriend: true, once: true },
    );
  }

  if (type === 'timerStarted') {
    if (!hobby || !hobby.name || !meta.isInTopFive || meta.isInTopFive[caller] !== true) {
      return null;
    }
    return plan(
      [partner],
      'timerFromTop20Contacts',
      'Timer Started',
      (name) => `${name} has started timer for ${hobby.name}`,
      { chatID: id, request: 'message' },
      { requireFriend: true },
    );
  }

  return null;
}

/** Whether this recipient wants, and may receive, the planned notification. */
function mayReceive(plan, caller, recipient) {
  if (!recipient) {
    return false;
  }
  const list = (value) => (Array.isArray(value) ? value : []);
  if (list(recipient.blockedUsers).includes(caller)) {
    return false;
  }
  if (plan.requireFriend && !list(recipient.friend).includes(caller)) {
    return false;
  }
  // A missing switch means on, as in the app's defaults.
  const settings = recipient.pushNotificationSettings || {};
  return settings[plan.setting] !== false;
}

module.exports = { SOURCES, isDocId, planNotification, mayReceive };
