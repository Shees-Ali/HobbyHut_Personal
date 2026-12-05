import { ActiveDoc, ActiveEntry, HobbyMember, User } from './core.model';
import { isProfileComplete } from './profile';

/**
 * Helpers for showing private users to their friends only. Their data is left out of
 * the shared listings, so a friend's app adds it from what it may read.
 */

/** How long a "ready now" timer lasts. */
export const TIMER_MS = 30 * 60 * 1000;

export function runningEntries(entries: ActiveEntry[] | undefined, now: number): ActiveEntry[] {
  return (entries || []).filter((entry) => now <= entry.start + TIMER_MS);
}

/**
 * The public "ready now" entries plus the friends' own ones: no duplicates, not the
 * viewer, and only timers that are still running.
 */
export function visibleActives(
  open: ActiveDoc[],
  friends: (ActiveDoc | undefined)[],
  viewer: string,
  now: number,
): ActiveDoc[] {
  const byUid = new Map<string, ActiveDoc>();
  [...open, ...friends].forEach((active) => {
    if (!active?.uid || active.uid === viewer) {
      return;
    }
    const hobby = runningEntries(active.hobby, now);
    if (hobby.length > 0) {
      byUid.set(active.uid, { ...active, hobby });
    }
  });
  return Array.from(byUid.values());
}

/** The hobby list entry for a private friend, or null if they do not belong in it. */
export function friendMember(user: User, hobbyID: string): HobbyMember | null {
  const hobby = user.hobbies.find((item) => item.hobbyID === hobbyID);
  if (!hobby || !user.isPrivate || !isProfileComplete(user)) {
    return null;
  }
  const raw = user as any;
  const member: HobbyMember = {
    uid: user.uid,
    displayName: user.displayName,
    username: user.username,
    dob: user.dob,
    gender: user.gender,
    photos: user.photos,
    skillLevel: hobby.skillLevel,
    meta: hobby.meta || {},
  };
  if (raw.coordinates) {
    member.coordinates = raw.coordinates;
  }
  return member;
}

interface Point {
  latitude?: number;
  longitude?: number;
  lat?: number;
  lng?: number;
}

/** True if `point` is within `radiusKm` of `center`. False when either is unknown. */
export function isWithin(point: Point | undefined, center: Point, radiusKm: number): boolean {
  const read = (p: Point | undefined) => ({
    lat: p?.latitude ?? p?.lat,
    lng: p?.longitude ?? p?.lng,
  });
  const a = read(point);
  const b = read(center);
  if ([a.lat, a.lng, b.lat, b.lng].some((value) => typeof value !== 'number')) {
    return false;
  }
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h)) <= radiusKm;
}
