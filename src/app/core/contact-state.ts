import { ChatDoc, User } from './core.model';

/**
 * How the signed-in user stands with another user.
 * `incoming`: they asked and are waiting for an answer. `requested`: we asked.
 */
export type ContactState = 'friends' | 'requested' | 'incoming' | 'none';

export function contactState(
  me: Pick<User, 'uid' | 'friend' | 'chats'>,
  other: Pick<User, 'uid' | 'friend' | 'isPrivate'>,
  chat?: Pick<ChatDoc, 'meta'>,
): ContactState {
  // A private user's friends are the people on their own list, nobody else.
  if (other.friend.includes(me.uid)) {
    return 'friends';
  }
  if (chat?.meta?.isMessageRequest) {
    return chat.meta.lastSenderID === me.uid ? 'requested' : 'incoming';
  }
  if (!other.isPrivate) {
    return chat || me.friend.includes(other.uid) ? 'friends' : 'none';
  }
  // Asked before and the chat is gone: the request was declined. It still reads as sent.
  return !chat && me.chats.includes(other.uid) ? 'requested' : 'none';
}
