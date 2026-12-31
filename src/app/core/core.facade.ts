/**
 * Core Facade
 *
 * Departure from the actual facade pattern, built this way with the interest of time
 */
import { Inject, Injectable } from '@angular/core';
import { AngularFireAuth } from '@angular/fire/compat/auth';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import { GeoPoint, arrayRemove, arrayUnion } from '@angular/fire/firestore';
import { PhoneAuthProvider } from '@angular/fire/auth';
import { AngularFireStorage } from '@angular/fire/compat/storage';
import * as moment from 'moment';
import { Router } from '@angular/router';
import {
  ToastController,
  AlertController,
  LoadingController,
  Platform,
  AnimationController,
} from '@ionic/angular';
import {
  BehaviorSubject,
  EMPTY,
  Observable,
  Subject,
  Subscription,
  combineLatest,
  from,
  of,
  throwError,
} from 'rxjs';
import {
  filter,
  shareReplay,
  switchMap,
  take,
  tap,
  map,
  first,
  catchError,
  timeout,
  distinctUntilChanged,
  takeUntil,
} from 'rxjs/operators';
import {
  ActiveDoc,
  ActiveEntry,
  Chat,
  ChatDoc,
  Hobby,
  HobbyMember,
  Message,
  PhotoPosition,
  PostChatDoc,
  PostChatParticipant,
  PushNotificationSettings,
  SkillLevel,
  User,
  UserHobby,
  UserInfo,
} from './core.model';
import { DEFAULT_GUIDE_VIDEOS, parseGuideVideos } from './guide-videos';
import { PreviewVideo } from '../shared/video-preview/video-preview.component';
import {
  DEFAULT_PUSH_NOTIFICATION_SETTINGS,
  normalizeHobbyMember,
  normalizeUser,
} from './normalize';
import { FeedbackService, describeError } from './feedback.service';
import { ContactState, contactState } from './contact-state';
import { friendMember, isWithin, runningEntries, TIMER_MS, visibleActives } from './visibility';
import {
  PROFILE_VERSION,
  isListableMember,
  isProfileComplete,
  isValidDob,
  isValidGender,
  isValidUsername,
  toDateOnly,
} from './profile';
import { CapacitorHttp } from '@capacitor/core';
import { HttpClient, HttpHeaders } from '@angular/common/http';
import * as geofirestore from 'geofirestore';
import * as firebase from 'firebase/app';
import { Geolocation } from '@ionic-native/geolocation/ngx';
import { NativeSettings, IOSSettings } from 'capacitor-native-settings';
import { AndroidPermissions } from '@ionic-native/android-permissions/ngx';
import * as _ from 'lodash';
type Hobbies = Observable<Hobby[]>;

/**
 * PRODUCT DECISION PENDING (see docs/open-decisions.md).
 *
 * false: after a request is declined the sender stays marked as "request sent" and
 *        cannot ask the same person again. This is how the app has always behaved.
 * true:  declining also clears that mark, so the sender can ask again.
 */
const DECLINE_ALLOWS_NEW_REQUEST = false;

type OwnChat = ChatDoc & { chatID: string };

/** How long a message may be on its way before the user is told that it is waiting. */
const SLOW_SEND_MS = 3000;

/** How long pull to refresh waits for the server. */
const REFRESH_TIMEOUT_MS = 8000;

const NOTIFICATION_URL = 'https://us-central1-hobby-hut-dev.cloudfunctions.net/sendNotification';

/** The events the sendNotification Cloud Function knows about (see functions/notify.js). */
type NotificationType =
  | 'newChat'
  | 'message'
  | 'requestAccepted'
  | 'groupMessage'
  | 'gameRequest'
  | 'timerStarted';

/** True if the security rules refused a read: for another user's profile, it is private. */
function isRefused(error: any): boolean {
  return error?.code === 'permission-denied';
}

export interface PostEntry {
  id: string;
  data: any;
}

/** `data` without its undefined fields, which Firestore refuses to store. */
function withoutUndefined<T extends object>(data: T): Partial<T> {
  return _.omitBy(data, _.isUndefined) as Partial<T>;
}

/** Stands in for someone who does not exist or has blocked the viewer; it does not say which. */
function unavailableUser(uid: string): User {
  const empty = normalizeUser({ isPrivate: true, displayName: '', username: '' }, uid);
  return { ...empty, restricted: true, unavailable: true };
}

/** An error with a reason that is safe and useful to show to the user. */
function userError(code: string, userMessage: string): Error {
  return Object.assign(new Error(userMessage), { code, userMessage });
}

declare var window;
@Injectable({
  providedIn: 'root',
})
export class CoreFacade {
  /** What was last copied from the signed-in user's profile to other documents. */
  private sharedCard = '';
  private sharedListings = '';
  private privateFriendsCache: { key: string; at: number; users: Promise<User[]> } | null = null;
  /** The signed-in user's chats (never anyone else's). Shared: one listener for all subscribers. */
  chats$: Observable<OwnChat[]>;
  confirmationResult: any;
  currentHobbyRoom = new BehaviorSubject('');
  currentHobbyId = new BehaviorSubject('');
  fsChatsCollection = this.afFs.collection('chats');
  fsHobbiesCollection = this.afFs.collection<Hobby[]>('hobbies', (ref) =>
    ref.orderBy('name').where('status', '==', 'active'),
  );
  fsUsersCollection = this.afFs.collection('users');
  fsGamesCollection = this.afFs.collection('games');
  fsPostCollection = this.afFs.collection('posts');
  fsPostChatCollection = this.afFs.collection('posts-chat');
  hobbies$: Hobbies;
  /**
   * Emits when the user signs out. Firestore listeners must end then: they would fail
   * with a permission error. Streams made here already do.
   */
  readonly signedOut$: Observable<unknown> = this.afAuth.user.pipe(filter((user) => !user));
  /** Messages per chat that have not reached the server after SLOW_SEND_MS. */
  private waitingMessages = new BehaviorSubject<{ [chatID: string]: number }>({});
  unreadRequest: any = [];
  messageLength: number;
  toptenString: string;
  messageReceived = new Subject();
  private locationActiveSource = new BehaviorSubject(undefined);
  locationActive$ = this.locationActiveSource.asObservable();
  recaptchaVerifier: any;
  timerStatus$ = new BehaviorSubject('disabled');
  timerStatusP$ = new BehaviorSubject('disabled');
  homeStatus$ = new BehaviorSubject('disabled');
  inputStatus$ = new BehaviorSubject('disabled');
  timerStatusWaitingScore$ = new BehaviorSubject('disabled');
  UpdatedUser$: any;
  token = '';
  GeoFirestore;
  geoLocationSubscription;
  isAllUser: any = true;
  isAllPosts: any = true;
  radius;
  user: User;
  user$: Observable<User>;
  // Add BehaviorSubject for user
  private userSubject = new BehaviorSubject<User | null>(null);
  selfData = { id: '', firstName: '', lastName: '' };
  animationObject: any = null;
  currentSelectedhobby: any;
  filters: any;
  hobbiesList = [];
  messageUserId: any = null;
  private expiredActivesSubscription: Subscription;
  private latestActives: ActiveDoc[] = [];
  private expiringActives = new Set<string>();
  advertismentImages: any[] = [];
  postChat$;
  constructor(
    private afFs: AngularFirestore,
    private afAuth: AngularFireAuth,
    private afStorage: AngularFireStorage,
    private toastController: ToastController,
    private router: Router,
    // private facebook: Facebook,
    private alertController: AlertController,
    // private signInWithApple: SignInWithApple,
    private loadingController: LoadingController,
    private platform: Platform,
    private ht: HttpClient,
    // private locationAccuracy: LocationAccuracy,
    private androidPermissions: AndroidPermissions,
    // private diagnostic: Diagnostic,
    private geolocation: Geolocation,
    public animationCtrl: AnimationController,
    /** For telling the user what happened to something they did. */
    public feedback: FeedbackService,
  ) {
    this.GeoFirestore = geofirestore.initializeApp(this.afFs.firestore);

    this.hobbies$ = this.afAuth.user.pipe(
      switchMap((authUser: any) =>
        authUser ? this.fsHobbiesCollection.valueChanges({ idField: 'hobbyID' }) : EMPTY,
      ),
    ) as unknown as Hobbies;
    this.user$ = this.afAuth.user.pipe(
      switchMap((authUser: any) =>
        // Signing out ends the listener and forgets the user.
        !authUser
          ? of(null)
          : this.afFs
              .doc(`users/${authUser.uid}`)
              .valueChanges()
              .pipe(
                // A brand-new user's Firestore doc may not exist yet; wait until it does.
                filter((userDoc: any) => !!userDoc),
                tap((userDoc: any) => this.keepSharedDataCurrent(userDoc, authUser.uid)),
                map((userDoc: any) => normalizeUser(userDoc, authUser.uid)),
              ),
      ),
      tap((user: User | null) => {
        this.user = user;
        if (!user && this.geoLocationSubscription) {
          this.geoLocationSubscription();
          this.geoLocationSubscription = false;
        }
        // Emit the user to the BehaviorSubject
        this.userSubject.next(this.user);
      }),
      shareReplay(1),
      filter((user) => !!user),
    );

    this.chats$ = this.afAuth.user.pipe(
      switchMap((authUser: any): Observable<OwnChat[]> => {
        if (!authUser) {
          return of([]);
        }
        const uid: string = authUser.uid;
        // Only this user's chats are requested from Firestore. Every chat must carry
        // `participantIds` (added to old chats by the 2026-11 data migration).
        const chats = this.afFs.collection<ChatDoc>('chats', (ref) =>
          ref.where('participantIds', 'array-contains', uid),
        );
        return this.whenLoaded(uid, () =>
          chats.valueChanges({ idField: 'chatID' }) as Observable<OwnChat[]>,
        ).pipe(
          map((own) =>
            own.filter(
              (chat) =>
                Array.isArray(chat.participants) &&
                chat.participants.some((participant) => participant?.uid === uid),
            ),
          ),
        );
      }),
      shareReplay({ bufferSize: 1, refCount: true }),
    );
    this.postChat$ = this.afAuth.user.pipe(
      switchMap((authUser: any) =>
        authUser
          ? this.whenLoaded(authUser.uid, () =>
              this.afFs
                .collection('posts-chat', (ref) =>
                  ref.where('participantIds', 'array-contains', authUser.uid),
                )
                .valueChanges({ idField: 'postChatID' }),
            )
          : of([]),
      ),
    ) as any;
  }

  /** Starts `source` once `this.user` is this user, which everything that reads chats relies on. */
  private whenLoaded<T>(uid: string, source: () => Observable<T>): Observable<T> {
    return this.user$.pipe(
      first((user) => user.uid === uid),
      switchMap(source),
    );
  }

  /** Adds a hobby to the signed-in user (or updates the skill level if they have it). */
  async addUserHobby(
    hobby: Pick<Hobby, 'hobbyID' | 'name'>,
    skillLevel: SkillLevel,
  ): Promise<void> {
    const user = await this.getCurrentUser();
    const entry: UserHobby = { name: hobby.name, hobbyID: hobby.hobbyID, skillLevel };
    await this.fsUsersCollection.doc(user.uid).update({
      hobbies: [...user.hobbies.filter((item) => item.hobbyID !== hobby.hobbyID), entry],
    });
  }

  async createGame(hobbyID: string, user: User): Promise<any> {
    const gameData = {
      hobby: this.afFs.doc('hobbies/' + hobbyID).ref,
      player1: this.afFs.doc('users/' + this.user.uid).ref,
      player2: this.afFs.doc('users/' + user.uid).ref,
      status: 'pending',
      createdAt: Date.now(),
    };
    const created = await this.fsGamesCollection.add(gameData);
    this.sendNotification('gameRequest', created.id);
    return created.get();
  }

  updateGame(gameId, updatedGame) {
    return new Promise<any>((resolve, reject) => {
      this.fsGamesCollection
        .doc(gameId)
        .set(updatedGame, { merge: true })
        .then(
          (res) => {
            resolve(res);
          },
          (err) => reject(err),
        );
    });
  }

  /**
   * Deletes the signed-in account and signs out. The cleanupUser Cloud Function then
   * removes the user's data (profile, hobby memberships, chats, photos).
   *
   * Rejects without changing anything if the deletion is refused, most often with
   * `auth/requires-recent-login` when the user signed in too long ago.
   */
  async deleteAccount(): Promise<void> {
    const authUser = await this.afAuth.currentUser;
    if (!authUser) {
      throw Object.assign(new Error('No user signed in'), { code: 'unauthenticated' });
    }
    await authUser.delete();
    localStorage.clear();
    await this.afAuth.signOut().catch((err) => console.error('Sign out after delete failed', err));
  }

  /**
   * Watches the "ready now" list and removes entries whose 30 minutes are up.
   * Safe to call often: there is only ever one listener, and every call re-checks.
   */
  fetchExpiredActiveHobbies() {
    if (!this.expiredActivesSubscription || this.expiredActivesSubscription.closed) {
      this.expiredActivesSubscription = this.userSubject
        .pipe(
          map((user) => user?.uid),
          distinctUntilChanged(),
          switchMap(
            (uid): Observable<ActiveDoc | undefined> =>
              uid
                ? (this.afFs.doc<ActiveDoc>(`active/${uid}`).valueChanges() as Observable<ActiveDoc>)
                : of(undefined),
          ),
        )
        .subscribe(
          (own: ActiveDoc | undefined) => {
            this.latestActives = own ? [own] : [];
            this.removeExpiredFrom(this.latestActives);
          },
          (err) => console.error('Could not watch the ready-now list', err),
        );
    }
    this.removeExpiredFrom(this.latestActives);
  }

  private removeExpiredFrom(actives: ActiveDoc[]) {
    const now = Date.now();
    (actives || []).forEach((active) => {
      (active?.hobby || []).forEach((entry) => {
        if (now > entry.start + TIMER_MS) {
          this.removeExpiredActives(entry.name, active.uid);
        }
      });
    });
  }

  /** Background clean-up; failures are logged, not shown. */
  private async removeExpiredActives(hobbyName: string, uid: string): Promise<void> {
    const key = `${uid}/${hobbyName}`;
    if (this.expiringActives.has(key)) {
      return;
    }
    this.expiringActives.add(key);
    try {
      await this.updateActiveEntries(uid, (entries) =>
        entries.filter((entry) => entry.name !== hobbyName),
      );
    } catch (err) {
      console.error('Could not remove an expired ready-now entry', err);
    } finally {
      this.expiringActives.delete(key);
    }
  }

  /**
   * Changes a user's running timers. users/{uid}.isActive and active/{uid} are written
   * together, from the latest stored value, so concurrent changes cannot lose each other.
   */
  private async updateActiveEntries(
    uid: string,
    change: (entries: ActiveEntry[]) => ActiveEntry[],
  ): Promise<void> {
    const db = this.afFs.firestore;
    const userRef = db.doc(`users/${uid}`);
    const activeRef = db.doc(`active/${uid}`);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(userRef);
      if (!snap.exists) {
        // Left over from a deleted user.
        tx.delete(activeRef);
        return;
      }
      const stored = snap.data()?.isActive;
      const next = change(Array.isArray(stored) ? stored : []);
      tx.update(userRef, { isActive: next });
      if (next.length > 0) {
        tx.set(activeRef, { uid, hobby: next, isPrivate: snap.data()?.isPrivate === true });
      } else {
        tx.delete(activeRef);
      }
    });
  }

  /**
   * Runs `project` for the signed-in user, and again whenever their friends or their own
   * privacy change. Ends its listeners when they sign out.
   */
  private forMyCircle$<T>(
    project: (me: { uid: string; friends: string[]; isPrivate: boolean }) => Observable<T>,
  ): Observable<T> {
    return this.userSubject.pipe(
      map((user: User | null) =>
        user?.uid
          ? {
              uid: user.uid,
              friends: [...user.friend].sort(),
              isPrivate: user.isPrivate === true,
            }
          : null,
      ),
      distinctUntilChanged(
        (a, b) =>
          a?.uid === b?.uid &&
          a?.friends.join() === b?.friends.join() &&
          a?.isPrivate === b?.isPrivate,
      ),
      switchMap((me): Observable<T> => (me ? project(me) : EMPTY)),
    );
  }

  /**
   * Leaves out everyone who has blocked the signed-in user. Each person is looked up once
   * per returned function, so make a new one for every list that is opened.
   */
  private blockerFilter(): <T>(list: T[], uidOf: (item: T) => string) => Promise<T[]> {
    const lookups = new Map<string, Promise<boolean>>();
    const isHidden = (uid: string): Promise<boolean> => {
      if (!lookups.has(uid)) {
        const lookup = this.getUserObj(uid).then((user) => !!user?.unavailable);
        // Offline or similar: say nothing now and look again next time.
        lookups.set(
          uid,
          lookup.catch(() => {
            lookups.delete(uid);
            return false;
          }),
        );
      }
      return lookups.get(uid);
    };
    return async (list, uidOf) => {
      const hidden = await Promise.all(list.map((item) => isHidden(uidOf(item))));
      return list.filter((_item, index) => !hidden[index]);
    };
  }

  /** A private user sees only their contacts: everyone else is left out of `list`. */
  private onlyContacts<T extends { uid?: string }>(list: T[]): T[] {
    if (this.user?.isPrivate !== true) {
      return list;
    }
    const friends = new Set(this.user.friend || []);
    return list.filter((item) => !!item?.uid && friends.has(item.uid));
  }

  /**
   * Everyone who is "ready now" and visible to the signed-in user. A private user sees
   * only their contacts.
   */
  fetchActiveUsers(): Observable<ActiveDoc[]> {
    const withoutBlockers = this.blockerFilter();
    return this.forMyCircle$(({ uid, friends, isPrivate }) => {
      const open$: Observable<any> = isPrivate
        ? of([])
        : this.afFs
            .collection<ActiveDoc>('active', (ref) => ref.where('isPrivate', '==', false))
            .valueChanges();
      const friends$: Observable<any>[] = friends.map((friend) =>
        this.afFs
          .doc<ActiveDoc>(`active/${friend}`)
          .valueChanges()
          .pipe(catchError(() => of(undefined))),
      );
      return combineLatest([open$, ...friends$]).pipe(
        map(([open, ...own]: any[]) => visibleActives(open, own, uid, Date.now())),
        switchMap((actives) => withoutBlockers(actives, (active) => active.uid)),
      );
    });
  }

  /**
   * @description Use this for hobby lobby
   */
  fetchActiveUsersByHobby(hobby: string): Observable<ActiveDoc[]> {
    return this.fetchActiveUsers();
  }

  fetchChatDetails(chatID: string): Observable<ChatDoc | undefined> {
    return this.fsChatsCollection
      .doc<ChatDoc>(chatID)
      .valueChanges()
      .pipe(takeUntil(this.signedOut$));
  }

  fetchChatDetailsOnce(chatID: string): Promise<ChatDoc | null> {
    return new Promise((resolve, reject) => {
      this.fsChatsCollection
        .doc(chatID)
        .ref.get()
        .then((doc) => {
          if (doc.exists) {
            return resolve(doc.data() as ChatDoc);
          } else {
            return resolve(null);
          }
        })
        .catch((err) => {
          return reject(err);
        });
    });
  }

  fetchHobbyMembers(hobbyID) {
    if (this.isAllUser) {
      if (this.geoLocationSubscription) {
        this.geoLocationSubscription();
        this.geoLocationSubscription = false;
      }
      const open$: Observable<HobbyMember[]> = this.afFs
        .collection(`hobbies/${hobbyID}/members`)
        .valueChanges()
        .pipe(
          map((members: any[]) => members.map(normalizeHobbyMember).filter(isListableMember)),
          takeUntil(this.signedOut$),
        ) as any;
      return combineLatest([open$, from(this.privateFriendMembers(hobbyID))]).pipe(
        map(([open, friends]: [HobbyMember[], HobbyMember[]]) =>
          this.onlyContacts(this.mergeMembers(open, friends)),
        ),
      );
    } else {
      return this.getUserList(hobbyID).then((members) => {
        return members;
      });
    }
  }

  async getUserList(hobbyID: string): Promise<HobbyMember[]> {
    const location = await this.searchLocation();
    if (!location) {
      this.presentToast('Could not get your location, so the distance setting is not applied.');
      return this.fetchHobbyMembersByHobbyId(hobbyID);
    }
    const members: HobbyMember[] = [];
    const geocollection = this.GeoFirestore.collection(`hobbies/${hobbyID}/members`);
    const nearbyFriends = (await this.privateFriendMembers(hobbyID)).filter((member) =>
      isWithin(member.coordinates as any, location, this.radius),
    );
    const query = geocollection.near({
      center: new GeoPoint(location.lat, location.lng),
      radius: this.radius,
    });
    return new Promise((resolve, reject) => {
      this.geoLocationSubscription = query.onSnapshot((snapshot) => {
        snapshot.docChanges().forEach((change) => {
          const member = normalizeHobbyMember(change.doc.data());
          if (isListableMember(member)) {
            members.push(member);
          }
        });
        resolve(this.onlyContacts(this.mergeMembers(members, nearbyFriends)));
      }, reject);
    });
  }

  /**
   * Where to search from: the phone's location or, if it is off, refused or too slow, the
   * last one saved in the profile. Null if there is neither.
   */
  private async searchLocation(): Promise<{ lat: number; lng: number } | null> {
    try {
      return (await this.getCurrentLocation()) as { lat: number; lng: number };
    } catch (err) {
      console.warn('Could not get the current location', err);
      const saved = (this.user as any)?.coordinates;
      return saved ? { lat: saved.latitude, lng: saved.longitude } : null;
    }
  }

  /** The signed-in user's private friends, who are not in the shared hobby lists. */
  private privateFriends(): Promise<User[]> {
    const friends = this.user?.friend || [];
    const key = friends.join();
    const cache = this.privateFriendsCache;
    // The home screen asks once per hobby; read each friend once for all of them.
    if (cache && cache.key === key && Date.now() - cache.at < 15000) {
      return cache.users;
    }
    const users = Promise.all(
      friends.map((uid) => this.getUserObj(uid).catch(() => null)),
    ).then((list) => list.filter((user) => !!user && !user.restricted && user.isPrivate));
    this.privateFriendsCache = { key, at: Date.now(), users };
    return users;
  }

  private async privateFriendMembers(hobbyID: string): Promise<HobbyMember[]> {
    return (await this.privateFriends())
      .map((user) => friendMember(user, hobbyID))
      .filter((member) => !!member);
  }

  private mergeMembers(open: HobbyMember[], friends: HobbyMember[]): HobbyMember[] {
    const listed = new Set(open.map((member) => member.uid));
    return [...open, ...friends.filter((member) => !listed.has(member.uid))];
  }

  /** Members of a hobby, excluding the current user. Resolves once with the current list. */
  fetchHobbyMembersByHobbyId(hobbyId: string): Promise<HobbyMember[]> {
    return new Promise((resolve, reject) => {
      this.afFs
        .collection(`hobbies/${hobbyId}/members`)
        .valueChanges()
        .pipe(first())
        .subscribe(
          async (members: any[]) => {
            const currentUid = this.user?.uid;
            const open = members
              .map(normalizeHobbyMember)
              .filter((member) => member.uid !== currentUid && isListableMember(member));
            const friends = await this.privateFriendMembers(hobbyId).catch(() => []);
            resolve(this.onlyContacts(this.mergeMembers(open, friends)));
          },
          (err) => reject(err),
        );
    });
  }

  sendNotificationToTop5Contacts(chats: Chat[], hobbyID: string) {
    if (!hobbyID || this.user.pushNotificationSettings?.timerToTop5Contacts === false) {
      return;
    }
    chats
      .filter((chat) => chat.meta?.isInTopFive?.[this.user.uid] === true)
      .forEach((chat) => this.sendNotification('timerStarted', chat.chatID, hobbyID));
  }

  updateRadius(radius) {
    this.isAllUser = false;
    this.isAllPosts = false;
    if (radius > 50) {
      this.isAllUser = true;
      this.isAllPosts = true;
    } else {
      this.isAllUser = false;
      this.isAllPosts = false;
    }
    // this.radius = radius
    this.radius = radius * 1.609;
  }

  getUser(userID) {
    return this.afFs.doc(`users/${userID}`).get();
  }

  /**
   * Another user's profile, kept up to date. For a private profile that is not open to the
   * viewer, only the card is emitted. If there is no such user, or they have blocked the
   * viewer, an empty `unavailable` profile is emitted, the same for both.
   */
  watchUser(uid: string): Observable<User> {
    // Subscribing again when the friend list changes reopens a profile that was refused.
    return this.forMyCircle$((me) =>
      (this.afFs.doc(`users/${uid}`).valueChanges() as Observable<any>).pipe(
        map((raw) => {
          const user = raw ? this.withoutBlocker(normalizeUser(raw, uid)) : unavailableUser(uid);
          return uid === me.uid
            ? user
            : { ...user, isActive: runningEntries(user.isActive, Date.now()) };
        }),
        catchError((error) =>
          isRefused(error) ? from(this.restrictedUser(uid)) : throwError(error),
        ),
      ),
    );
  }

  /** `user`, or an empty profile if they have blocked the signed-in user. */
  private withoutBlocker(user: User): User {
    return this.user && user.blockedUsers.includes(this.user.uid)
      ? unavailableUser(user.uid)
      : user;
  }

  /** What is known about a private user who is not a friend: name, username and photo. */
  private async restrictedUser(uid: string): Promise<User> {
    let card: any;
    try {
      card = (await this.afFs.firestore.doc(`cards/${uid}`).get()).data();
    } catch (error) {
      if (!isRefused(error)) {
        throw error;
      }
      // The card is only refused to people the user has blocked.
      return unavailableUser(uid);
    }
    const user = normalizeUser(
      {
        isPrivate: true,
        displayName: card?.displayName || '',
        username: card?.username || '',
        photos: card?.photo ? [card.photo] : [],
      },
      uid,
    );
    return { ...user, restricted: true };
  }

  /** How the signed-in user stands with another user, kept up to date. */
  contactWith$(otherUid: string): Observable<{ state: ContactState; chatID?: string }> {
    return combineLatest([this.user$ as Observable<User>, this.chats$, this.watchUser(otherUid)]).pipe(
      map(([me, chats, other]) => {
        const chat = chats.find((item) => item.participants.some((p) => p.uid === otherUid));
        return { state: contactState(me, other, chat), chatID: chat?.chatID };
      }),
    );
  }

  currentUserUpdate(userID) {
    this.UpdatedUser$ = this.watchUser(userID);
  }

  getCurrentUser() {
    return new Promise<User>((resolve, reject) => {
      if (this.user && this.user.uid) {
        return resolve(this.user);
      }

      this.user$
        .pipe(
          filter((user) => !!user),
          first(),
        )
        .subscribe(
          (user) => resolve(user),
          (error) => reject(error),
        );
    });
  }

  /**
   * Reads a user once. Resolves with null if the user document does not exist, and with
   * only the card (`restricted`) for a private profile that is not open to the viewer.
   * Someone who has blocked the viewer comes back empty, marked `unavailable`.
   */
  async getUserObj(userId: string): Promise<User | null> {
    try {
      const doc: any = await this.afFs.doc(`users/${userId}`).ref.get();
      return doc.exists ? this.withoutBlocker(normalizeUser(doc.data(), doc.id)) : null;
    } catch (error) {
      if (isRefused(error)) {
        return this.restrictedUser(userId);
      }
      throw error;
    }
  }

  /**
   * Someone's current profile picture. Chats and posts keep the picture from when they were
   * made; that one (`stored`) is used when the profile cannot be read.
   */
  async getCurrentPhoto(uid: string, stored = ''): Promise<string> {
    const user = await this.getUserObj(uid).catch(() => null);
    return this.getPhoto(user) || stored;
  }

  /** The user's profile picture: the most recently added photo. */
  getPhoto(user: Pick<User, 'photos'> | null | undefined): string | undefined {
    if (user && user.photos && user.photos.length > 0) {
      return user.photos[user.photos.length - 1];
    }
  }

  /**
   * Finds users by exact username (any letter case). Users who have not completed
   * their profile are never returned, nor are users who blocked the searcher.
   */
  async searchUsersByUsername(query: string): Promise<any[]> {
    const username = (query || '').trim();
    if (!isValidUsername(username)) {
      return [];
    }
    const lower = username.toLowerCase();
    const claim = await this.afFs.firestore.doc(`usernames/${lower}`).get();
    const uid: string | undefined = claim.data()?.uid;
    const me = await this.getCurrentUser();
    if (!uid || uid === me.uid) {
      return [];
    }
    const user = await this.getUserObj(uid);
    if (!user || user.unavailable || (user.username || '').toLowerCase() !== lower) {
      return [];
    }
    if (!user.restricted && !isProfileComplete(user)) {
      return [];
    }
    const chats = await this.chats$.pipe(first()).toPromise();
    const chat = chats.find((item) => item.participants.some((p) => p.uid === uid));
    return [
      {
        uid,
        displayName: user.displayName || '',
        username: user.username,
        photos: user.photos,
        isPrivate: user.isPrivate === true,
        state: contactState(me, user, chat),
      },
    ];
  }

  getGameObj(hobby, player1, player2) {
    return new Promise((resolve, reject) => {
      const stop = (
        this.afFs.firestore
          .collection('games')
          .where('hobby', '==', this.afFs.collection('hobbies').doc(hobby).ref)
          .where('player1', '==', this.afFs.collection('users').doc(player1).ref)
          .where('player2', '==', this.afFs.collection('users').doc(player2).ref)
          .where('status', 'in', [
            'created',
            'pending',
            'accepted',
            'scoreSent',
            'scoreRejected',
            'correctedScoreSent',
          ])
          // .where('createdAt', '>', Date.now())
          .onSnapshot(
            async (querySnapshot) => {
              // let player1List = [];
              let game = null;
              stop();
              querySnapshot.forEach(async (doc) => {
                game = doc.data();
                game.id = doc.id;
              });
              return resolve(game);
            },
            (err) => {
              return reject(err);
            },
          )
      );
    });
  }

  getUserGames(player1) {
    return new Promise((resolve, reject) => {
      this.getUserAllGames(player1).then((result) => {
        const games = [];
        result.forEach((docSnapshot) => {
          games.push(docSnapshot.data());
        });
        resolve(games);
      });
    });
  }

  async getUserAllGames(player1) {
    const userAsPlayer1 = this.afFs.firestore
      .collection('games')
      .where('player1', '==', this.afFs.collection('users').doc(player1).ref)
      .where('status', 'in', ['completed'])
      .where('isFriendly', '==', false)
      .get();
    const userAsPlayer2 = this.afFs.firestore
      .collection('games')
      .where('player2', '==', this.afFs.collection('users').doc(player1).ref)
      .where('status', 'in', ['completed'])
      .where('isFriendly', '==', false)
      .get();

    const [userAsPlayer1QuerySnapshot, userAsPlayer2QuerySnapshot] = await Promise.all([
      userAsPlayer1,
      userAsPlayer2,
    ]);

    const userAsPlayer1Array = userAsPlayer1QuerySnapshot.docs;
    const userAsPlayer2Array = userAsPlayer2QuerySnapshot.docs;

    const gamesArray = userAsPlayer1Array.concat(userAsPlayer2Array);
    return gamesArray;
  }

  subscribeToGameChange(game) {
    return this.afFs.firestore.collection('games').doc(game.id);
  }

  subscribeToUserChange(uid) {
    return this.afFs.firestore.collection('users').doc(uid);
  }

  getDocument(collectionName, id) {
    return new Promise((resolve, reject) => {
      this.afFs
        .doc(`${collectionName}/${id}`)
        .ref.get()
        .then((doc) => {
          if (doc.exists) {
            return resolve(doc.data());
          } else {
            return resolve(null);
          }
        })
        .catch((err) => {
          return reject(err);
        });
    });
  }

  /**
   * Asks the Cloud Function to notify whoever should hear about an event. The function
   * decides the recipients and the text. Best effort: a failure never fails the caller.
   *
   * @param id the chat, group chat or game the event belongs to
   */
  private async sendNotification(
    type: NotificationType,
    id: string,
    hobbyId?: string,
  ): Promise<void> {
    try {
      const authUser = await this.afAuth.currentUser;
      if (!authUser) {
        return;
      }
      const idToken = await authUser.getIdToken();
      const response = await CapacitorHttp.post({
        url: NOTIFICATION_URL,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        data: hobbyId ? { type, id, hobbyId } : { type, id },
      });
      // Unlike a network failure, an error status does not reject on its own.
      if (response.status >= 400) {
        console.warn('Notification not sent', response.status);
      }
    } catch (error) {
      // Also reached in a browser, where the function does not allow cross-origin calls.
      console.warn('Notification not sent', error);
    }
  }

  /**
   * Changes the participant list of a chat (unread counts, read state, members) from
   * the latest stored value, in a transaction. Two changes at the same moment are both
   * applied instead of one overwriting the other.
   *
   * @param change returns the new list, or null to leave the chat as it is
   */
  private async changeParticipants(
    docPath: string,
    change: (participants: any[]) => any[] | null,
  ): Promise<void> {
    const db = this.afFs.firestore;
    const ref = db.doc(docPath);
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const stored = snap.data()?.participants;
      if (!snap.exists || !Array.isArray(stored)) {
        throw userError('not-found', 'This chat no longer exists.');
      }
      const next = change(stored.map((participant) => ({ ...participant })));
      if (next) {
        const changes: { [field: string]: unknown } = { participants: next };
        const ids: string[] | undefined = snap.data()?.participantIds;
        const joined = next.map((participant) => participant.uid).filter((uid) => !ids?.includes(uid));
        // Group chats list their members for the security rules; 1:1 chats never change.
        if (docPath.startsWith('posts-chat/') && ids && joined.length > 0) {
          changes.participantIds = arrayUnion(...joined);
        }
        tx.update(ref, changes);
      }
    });
  }

  /** Records that the signed-in user opened or left a chat. Background; failures are logged. */
  async updateChatTimestamp(chatID: string, msgThreadOpen: boolean): Promise<void> {
    try {
      const uid = this.user?.uid;
      if (!uid) {
        return;
      }
      await this.changeParticipants(`chats/${chatID}`, (participants) =>
        participants.map((participant) =>
          participant.uid !== uid
            ? participant
            : {
                ...participant,
                timestamp: Date.now(),
                isThreadOpen: msgThreadOpen,
                unreadCount: msgThreadOpen ? 0 : participant.unreadCount,
              },
        ),
      );
    } catch (err) {
      console.error('Could not update the chat read state', err);
    }
  }

  /** The signed-in user's chat with another user, if there is one. */
  private async findChatWith(otherUid: string): Promise<OwnChat | undefined> {
    const chats = await this.chats$.pipe(first()).toPromise();
    return chats.find((chat) => chat.participants.some((p) => p.uid === otherUid));
  }

  /**
   * Loads another user for a friend or message action. Rejects with a reason the user
   * can be shown when the other user is gone or has blocked the signed-in user: the same
   * one for both, so a block is not revealed.
   */
  private async requireOtherUser(otherUid: string): Promise<{ me: User; other: User }> {
    const me = await this.getCurrentUser();
    if (!otherUid || otherUid === me.uid) {
      throw userError('invalid-argument', 'You cannot do that with your own profile.');
    }
    const other = await this.getUserObj(otherUid);
    if (!other || other.unavailable) {
      throw userError('not-found', 'This user is not available.');
    }
    return { me, other };
  }

  /**
   * Makes sure there is exactly one chat between the signed-in user and another user.
   *
   * New chats get an id built from the two user ids, and are created in a transaction,
   * so two people starting a chat with each other at the same moment still end up with
   * one chat. Resolves with the chat id and whether it was created now.
   */
  private async ensureChat(
    me: User,
    other: User,
    isMessageRequest: boolean,
  ): Promise<{ chatID: string; created: boolean }> {
    const existing = await this.findChatWith(other.uid);
    if (existing) {
      // Adding someone as a friend settles a request that was still pending.
      if (!isMessageRequest && existing.meta?.isMessageRequest) {
        await this.fsChatsCollection
          .doc(existing.chatID)
          .update({ 'meta.isMessageRequest': false });
      }
      return { chatID: existing.chatID, created: false };
    }

    const db = this.afFs.firestore;
    const chatID = [me.uid, other.uid].sort().join('_');
    const chatRef = db.doc(`chats/${chatID}`);
    const meRef = db.doc(`users/${me.uid}`);
    const now = Date.now();

    const created = await db.runTransaction(async (tx) => {
      const snap = await tx.get(chatRef);
      if (snap.exists) {
        return false;
      }
      const chat: ChatDoc = {
        messages: [],
        participantIds: [other.uid, me.uid],
        participants: [
          {
            uid: other.uid,
            photoUrl: this.getPhoto(other) || '',
            displayName: other.displayName || '',
            timestamp: 0,
            isThreadOpen: false,
            unreadCount: 1,
          },
          {
            uid: me.uid,
            photoUrl: this.getPhoto(me) || '',
            displayName: me.displayName || '',
            timestamp: now,
            isThreadOpen: false,
            unreadCount: 0,
          },
        ],
        meta: {
          lastMessage: 'Send a message',
          timestamp: now,
          isMessageRequest,
          block: '',
          lastSenderID: me.uid,
        },
      };
      tx.set(chatRef, chat);
      // Legacy: the profile page reads this to show "request sent".
      tx.update(meRef, { chats: arrayUnion(other.uid) });
      return true;
    });

    return { chatID, created };
  }

  /**
   * Starts a chat with another user (a message request by default) and notifies them.
   * Does nothing if the two already have a chat. Resolves with the chat id.
   */
  async initiateChat(otherUser: User, isMessageRequest = true): Promise<string> {
    const me = await this.getCurrentUser();
    const { chatID, created } = await this.ensureChat(me, otherUser, isMessageRequest);
    if (created) {
      this.sendNotification('newChat', chatID);
    }
    return chatID;
  }

  /** Sends a message request to another user. Rejects if they are gone or have blocked you. */
  async sendMessageRequest(otherUid: string): Promise<void> {
    const { me, other } = await this.requireOtherUser(otherUid);
    // A request that was sent before and declined (the mark is still there, the chat is not).
    if (me.chats.includes(other.uid) && !(await this.findChatWith(other.uid))) {
      throw userError('already-requested', 'You have already sent this person a request.');
    }
    const chat = await this.findChatWith(other.uid);
    if (chat && !chat.meta?.isMessageRequest && contactState(me, other, chat) !== 'friends') {
      // An old chat that never made them friends; a new request cannot replace it.
      throw userError('chat-exists', 'You already have a chat with this person.');
    }
    await this.initiateChat(other, true);
  }

  /**
   * Adds a user as a friend. A public user is added straight away and a chat is opened.
   * A private user is sent a request instead. If they had already asked, it is accepted.
   */
  async addFriend(otherUid: string): Promise<'added' | 'requested'> {
    const { me, other } = await this.requireOtherUser(otherUid);
    const chat = await this.findChatWith(other.uid);
    const state = contactState(me, other, chat);
    if (state === 'incoming') {
      await this.acceptRequest(chat.chatID);
      return 'added';
    }
    if (other.isPrivate && state !== 'friends') {
      await this.sendMessageRequest(other.uid);
      return 'requested';
    }
    const db = this.afFs.firestore;
    const batch = db.batch();
    batch.update(db.doc(`users/${me.uid}`), { friend: arrayUnion(other.uid) });
    batch.update(db.doc(`users/${other.uid}`), { friend: arrayUnion(me.uid) });
    await batch.commit();
    await this.initiateChat(other, false);
    return 'added';
  }

  async loginWithPhone(confirmationCode, verificationId): Promise<void> {
    try {
      // this.presentLoading();
      const credential = PhoneAuthProvider.credential(verificationId, confirmationCode);

      const auth = await (await this.auth()).signInWithCredential(credential);
      const uid = auth.user.uid;

      // Creates the user document if this is a new user, and records the phone number.
      await this.ensureUserDoc(auth.user);

      // Method completes successfully - Promise<void> resolves
    } catch (error) {
      console.error('Phone sign-in failed', error);
      this.showAlert('Could not sign you in', describeError(error));
      throw error; // Re-throw so caller knows operation failed
    }
  }

  async showAlert(title: string, msg: string) {
    const alert = await this.alertController.create({
      header: title,
      message: msg,
      buttons: ['OK'],
    });

    await alert.present();
  }

  /**
   * Firebase Auth itself, for signing in. AngularFire's own signIn and createUser methods
   * leave a second rejected promise behind when they fail, which nothing can catch.
   */
  private async auth() {
    return (await this.afAuth.app).auth();
  }

  async loginWithEmail(email: string, password: string): Promise<any> {
    return (await this.auth()).signInWithEmailAndPassword(email, password);
  }

  /**
   * For pull to refresh. Lists update by themselves; this asks the server again, which also
   * finds out whether there is a connection. Tells the user if it fails; never rejects.
   */
  async refreshFromServer(): Promise<void> {
    const uid = this.user?.uid;
    if (!uid) {
      return;
    }
    const db = this.afFs.firestore;
    this.privateFriendsCache = null;
    try {
      await from(
        Promise.all([
          db.doc(`users/${uid}`).get({ source: 'server' }),
          db
            .collection('chats')
            .where('participantIds', 'array-contains', uid)
            .get({ source: 'server' }),
        ]),
      )
        .pipe(timeout(REFRESH_TIMEOUT_MS))
        .toPromise();
    } catch (err) {
      console.error('Could not refresh', err);
      this.feedback.toast('Could not refresh. Check your connection and try again.');
    }
  }

  notifyMessageReceived(show: boolean) {
    this.messageReceived.next(show);
  }

  async removeUserHobby(hobby: Pick<UserHobby, 'hobbyID'>): Promise<void> {
    const user = await this.getCurrentUser();
    await this.fsUsersCollection.doc(user.uid).update({
      hobbies: user.hobbies.filter((userHobby) => userHobby.hobbyID !== hobby.hobbyID),
    });
  }

  /** How many messages in this chat are still waiting for a connection. */
  waitingMessages$(chatID: string): Observable<number> {
    return this.waitingMessages.pipe(
      map((waiting) => waiting[chatID] || 0),
      distinctUntilChanged(),
    );
  }

  /** Waits for a message to reach the server, and counts it as waiting if that takes long. */
  private async trackSend(chatID: string, count: number, sent: Promise<unknown>): Promise<void> {
    const add = (change: number) => {
      const waiting = this.waitingMessages.value;
      this.waitingMessages.next({ ...waiting, [chatID]: (waiting[chatID] || 0) + change });
    };
    let counted = false;
    const timer = setTimeout(() => {
      counted = true;
      add(count);
    }, SLOW_SEND_MS);
    try {
      await sent;
    } finally {
      clearTimeout(timer);
      if (counted) {
        add(-count);
      }
    }
  }

  /**
   * Adds messages to a chat and notifies the other person. Rejects if the save fails.
   *
   * Offline, the message shows in the chat at once and Firestore sends it, once, when the
   * connection is back; the promise resolves then. (A transaction would fail instead.) The
   * other person's unread count needs a transaction, so it follows after that.
   */
  async sendMessage(chatID: string, messages: Message[]): Promise<void> {
    if (!messages || messages.length === 0) {
      return;
    }
    const me = await this.getCurrentUser();
    const last = messages[messages.length - 1];
    // Field paths, so the rest of `meta` (top five positions) is left alone.
    const sent = this.afFs.firestore.doc(`chats/${chatID}`).update({
      messages: arrayUnion(...messages),
      'meta.lastMessage': last.text,
      'meta.timestamp': Date.now(),
      'meta.isMessageRequest': false,
      'meta.block': '',
      'meta.lastSenderID': me.uid,
    });
    await this.trackSend(chatID, messages.length, sent);

    this.changeParticipants(`chats/${chatID}`, (participants) =>
      // Unread only goes up for someone who does not have the chat open.
      participants.map((participant) =>
        participant.uid === me.uid || participant.isThreadOpen
          ? participant
          : { ...participant, unreadCount: (participant.unreadCount || 0) + messages.length },
      ),
    ).catch((err) => console.error('Could not update the unread count', err));
    this.sendNotification('message', chatID);
  }

  /**
   * Accepts a message request: the two users become friends and the chat opens up.
   * Everything is written together, so it cannot be left half done.
   */
  async acceptRequest(chatID: string): Promise<void> {
    const me = await this.getCurrentUser();
    const chat = await this.fetchChatDetailsOnce(chatID);
    const partner = chat?.participants?.find((participant) => participant.uid !== me.uid);
    if (!chat || !partner) {
      throw userError('not-found', 'This request no longer exists.');
    }

    const db = this.afFs.firestore;
    const chatRef = db.doc(`chats/${chatID}`);
    const other = await this.getUserObj(partner.uid);
    if (!other) {
      // The person who sent it has deleted their account.
      await chatRef.delete();
      throw userError('not-found', 'This user no longer exists.');
    }

    await db.runTransaction(async (tx) => {
      const snap = await tx.get(chatRef);
      const stored = snap.data()?.participants;
      if (!snap.exists || !Array.isArray(stored)) {
        throw userError('not-found', 'This request no longer exists.');
      }
      tx.update(chatRef, {
        'meta.isMessageRequest': false,
        'meta.lastMessage': 'Send a message',
        'meta.timestamp': Date.now(),
        'meta.block': '',
        'meta.lastSenderID': me.uid,
        participantIds: stored.map((participant) => participant.uid),
        participants: stored.map((participant) =>
          participant.uid === me.uid ? { ...participant, unreadCount: 0 } : participant,
        ),
      });
      tx.update(db.doc(`users/${me.uid}`), { friend: arrayUnion(other.uid) });
      tx.update(db.doc(`users/${other.uid}`), { friend: arrayUnion(me.uid) });
    });

    this.sendNotification('requestAccepted', chatID);
  }

  /**
   * Declines a message request: the chat is removed and nobody becomes a friend.
   * Whether the sender may ask again is controlled by DECLINE_ALLOWS_NEW_REQUEST.
   */
  declineRequest(chatID: string): Promise<void> {
    return this.endChat(chatID, {
      block: false,
      unfriend: false,
      clearRequestMark: DECLINE_ALLOWS_NEW_REQUEST,
    });
  }

  /** Blocks the other person in a chat: no longer friends, chat removed, future requests refused. */
  blockMessage(chat: Pick<Chat, 'chatID'>): Promise<void> {
    return this.endChat(chat.chatID, { block: true, unfriend: true, clearRequestMark: true });
  }

  /** Removes the other person in a chat as a friend and removes the chat. */
  removeFromChatsAndFriends(chat: Pick<Chat, 'chatID'>): Promise<void> {
    return this.endChat(chat.chatID, { block: false, unfriend: true, clearRequestMark: true });
  }

  /**
   * Removes a chat and, depending on the options, what links the two users.
   * `clearRequestMark` removes each user from the other's "request sent" list (`chats`).
   */
  private async endChat(
    chatID: string,
    options: { block: boolean; unfriend: boolean; clearRequestMark: boolean },
  ): Promise<void> {
    const me = await this.getCurrentUser();
    const db = this.afFs.firestore;
    const chatRef = db.doc(`chats/${chatID}`);
    const chat = await this.fetchChatDetailsOnce(chatID);
    const partner = chat?.participants?.find((participant) => participant.uid !== me.uid);

    const batch = db.batch();
    batch.delete(chatRef);
    if (partner) {
      const mine: { [field: string]: unknown } = {};
      const theirs: { [field: string]: unknown } = {};
      if (options.clearRequestMark) {
        mine.chats = arrayRemove(partner.uid);
        theirs.chats = arrayRemove(me.uid);
      }
      if (options.unfriend) {
        mine.friend = arrayRemove(partner.uid);
        theirs.friend = arrayRemove(me.uid);
      }
      if (options.block) {
        mine.blockedUsers = arrayUnion(partner.uid);
      }
      if (Object.keys(mine).length > 0) {
        batch.update(db.doc(`users/${me.uid}`), mine);
      }
      // Their account may have been deleted; updating a missing document would fail.
      if (Object.keys(theirs).length > 0 && (await this.getUserObj(partner.uid))) {
        batch.update(db.doc(`users/${partner.uid}`), theirs);
      }
    }
    await batch.commit();
  }

  /**
   * Shows the signed-in user as "ready now" for a hobby.
   * @param start when the timer started; pass the original time when restoring a timer
   */
  async setUserActive(hobbyName: string, start: number = Date.now()): Promise<void> {
    const user = await this.getCurrentUser();
    const hobbyId =
      user.hobbies.find((hobby) => hobby.name === hobbyName)?.hobbyID ||
      this.hobbiesList.find((hobby) => hobby.name === hobbyName)?.id;
    if (!hobbyId) {
      throw Object.assign(new Error(`Not one of your hobbies: ${hobbyName}`), {
        code: 'not-found',
      });
    }
    const entry: ActiveEntry = { name: hobbyName, start, id: hobbyId };
    await this.updateActiveEntries(user.uid, (entries) => [
      ...entries.filter((item) => item.name !== hobbyName),
      entry,
    ]);
  }

  async setUserActiveFalse(hobbyName: string): Promise<void> {
    const user = await this.getCurrentUser();
    await this.updateActiveEntries(user.uid, (entries) =>
      entries.filter((entry) => entry.name !== hobbyName),
    );
  }

  async clearAllActiveHobbies(): Promise<void> {
    const user = this.userSubject.value;
    if (!user || !user.uid) {
      return;
    }
    await this.updateActiveEntries(user.uid, () => []);
  }

  signOut() {
    localStorage.setItem('showInfoSlides', 'false');
    // this.user$= new Observable<User>
    return this.afAuth.signOut();
  }

  async signUpWithEmail(email: string, password: string): Promise<any> {
    return (await this.auth()).createUserWithEmailAndPassword(email, password);
  }

  // signupWithPhone(phoneNumber: string) {
  //   if (!window.recaptchaVerifier) {
  //     window.recaptchaVerifier = new auth.RecaptchaVerifier('recaptcha');
  //   }

  //   this.afAuth.auth.languageCode = 'gb';
  //   const applicationVerifier = window.recaptchaVerifier;
  //   return this.afAuth.auth.signInWithPhoneNumber(phoneNumber, applicationVerifier);
  // }

  // signInWithPhoneNumberNew(phoneNumber: string) {
  //   // alert(phoneNumber);
  //   return new Promise((resolve) => {
  //     (<any>window).FirebasePlugin.verifyPhoneNumber(
  //       phoneNumber,
  //       60,
  //       function (resSuccess) {
  //         resolve({ success: true, response: resSuccess });
  //       },
  //       function (error) {
  //         resolve({ success: false, error: error });
  //       }
  //     );
  //   });
  // }

  // async LoginWithCredentail(verificationId, code) {
  //   var credential = firebase.auth.PhoneAuthProvider.credential(verificationId, code);
  //   return this.afAuth
  //     .signInWithCredential(credential)
  //     .then((responseCredential) => {
  //       return { success: true, response: responseCredential, message: 'Done' };
  //     })
  //     .catch((err) => {
  //       return { success: false, response: err, message: err.message };
  //     });
  // }

  updateUserActiveHobby(hobby: Partial<UserHobby>, user: Pick<User, 'uid'>) {
    return this.fsUsersCollection.doc(user.uid).update({
      activeHobby: hobby,
    });
  }

  /**
   * @Service User Facade
   *
   * Update members array with users id
   */
  updateUserHobbies(hobby: Partial<Hobby>, skillLevel: SkillLevel): Promise<void> {
    const entry: UserHobby = {
      hobbyID: hobby.hobbyID,
      name: hobby.name,
      skillLevel,
      meta: hobby.meta || {},
    };
    const current = this.user.hobbies;
    const hobbies = current.some((userHobby) => userHobby.hobbyID === hobby.hobbyID)
      ? current.map((userHobby) => (userHobby.hobbyID === hobby.hobbyID ? entry : userHobby))
      : [...current, entry];

    return this.fsUsersCollection.doc(this.user.uid).update({ hobbies });
  }

  /**
   * Makes sure the signed-in user has a user document and returns it.
   *
   * New users get a starter document. It is written with merge so it never overwrites
   * anything that is already there, and it leaves the profile fields empty: the user
   * fills those in on the complete-profile page.
   */
  async ensureUserDoc(authUser: {
    uid: string;
    email?: string | null;
    phoneNumber?: string | null;
  }): Promise<User> {
    const uid = authUser.uid;
    const existing = await this.getUserObj(uid);
    // Digits only, to match how contacts are looked up.
    const phoneNumber = (authUser.phoneNumber || '').replace(/\D/g, '');

    if (existing) {
      const patch: Partial<User> = {};
      if (!existing.phoneNumber && phoneNumber) {
        patch.phoneNumber = phoneNumber;
      }
      if (!existing.email && authUser.email) {
        patch.email = authUser.email;
      }
      if (Object.keys(patch).length > 0) {
        await this.fsUsersCollection.doc(uid).set(patch, { merge: true });
      }
      return { ...existing, ...patch };
    }

    const starter: Partial<User> = {
      uid,
      hobbies: [],
      chats: [],
      photos: [],
      activeHobby: {},
      isPrivate: false,
      pushNotificationSettings: { ...DEFAULT_PUSH_NOTIFICATION_SETTINGS },
    };
    if (phoneNumber) {
      starter.phoneNumber = phoneNumber;
    }
    if (authUser.email) {
      starter.email = authUser.email;
    }
    await this.fsUsersCollection.doc(uid).set(starter, { merge: true });
    return normalizeUser(starter, uid);
  }

  /**
   * Is this username free for the given user? Usernames are unique regardless of
   * letter case.
   */
  async isUsernameAvailable(username: string, uid: string): Promise<boolean> {
    const lower = username.toLowerCase();
    const db = this.afFs.firestore;

    // Every completed profile holds a claim document for its username.
    const claim = await db.doc(`usernames/${lower}`).get();
    return !claim.exists || claim.data()?.uid === uid;
  }

  /**
   * Saves the required profile fields and marks the profile as complete.
   *
   * The username is claimed in the same transaction, so two users can never end up
   * with the same one. Rejects with `code: 'username-taken'` if it is already in use
   * and `code: 'photo-required'` if the user has no photo yet.
   */
  async saveProfile(profile: {
    displayName: string;
    username: string;
    dob: string;
    gender: User['gender'];
  }): Promise<void> {
    const uid = (await this.afAuth.currentUser)?.uid;
    if (!uid) {
      throw Object.assign(new Error('You are signed out. Please sign in again.'), {
        code: 'signed-out',
      });
    }

    const displayName = (profile.displayName || '').trim();
    const username = (profile.username || '').trim();
    const dob = toDateOnly(profile.dob);
    if (
      !displayName ||
      !isValidUsername(username) ||
      !isValidDob(dob) ||
      !isValidGender(profile.gender)
    ) {
      throw Object.assign(new Error('Please check the highlighted fields.'), {
        code: 'invalid-profile',
      });
    }

    if (!(await this.isUsernameAvailable(username, uid))) {
      throw Object.assign(new Error('That username is already taken.'), {
        code: 'username-taken',
      });
    }

    const db = this.afFs.firestore;
    const lower = username.toLowerCase();
    const userRef = db.doc(`users/${uid}`);
    const claimRef = db.doc(`usernames/${lower}`);

    await db.runTransaction(async (tx) => {
      // All reads first, then writes.
      const [userSnap, claimSnap] = await Promise.all([tx.get(userRef), tx.get(claimRef)]);
      const current: any = userSnap.data() || {};
      const previousLower: string | undefined = current.usernameLower;
      const previousClaimRef =
        previousLower && previousLower !== lower ? db.doc(`usernames/${previousLower}`) : null;
      const previousClaimSnap = previousClaimRef ? await tx.get(previousClaimRef) : null;

      if (claimSnap.exists && claimSnap.data()?.uid !== uid) {
        throw Object.assign(new Error('That username is already taken.'), {
          code: 'username-taken',
        });
      }
      if (!Array.isArray(current.photos) || current.photos.filter((photo) => !!photo).length === 0) {
        throw Object.assign(new Error('Please add a profile photo.'), { code: 'photo-required' });
      }

      if (previousClaimRef && previousClaimSnap.exists && previousClaimSnap.data()?.uid === uid) {
        tx.delete(previousClaimRef);
      }
      tx.set(claimRef, { uid, username });
      tx.set(
        userRef,
        {
          uid,
          displayName,
          username,
          usernameLower: lower,
          dob,
          gender: profile.gender,
          profileVersion: PROFILE_VERSION,
        },
        { merge: true },
      );
    });

    // The save is on the server, but the live user stream (and any read that shares its
    // listener) only catches up a moment later. Wait for it, so whatever runs next, such
    // as the route guard, sees the completed profile instead of the previous state.
    try {
      await this.user$
        .pipe(
          filter((user) => !!user && user.uid === uid && isProfileComplete(user)),
          first(),
          timeout(8000),
        )
        .toPromise();
    } catch (err) {
      // Slow connection. The save itself succeeded, so carry on.
      console.warn('Saved the profile, but the live profile has not updated yet', err);
    }
  }

  /**
   * True when the live copy of this user's profile is complete. A one-off read straight
   * after a save can still return the previous state; the live copy does not.
   */
  isLiveProfileComplete(uid: string): boolean {
    return !!this.user && this.user.uid === uid && isProfileComplete(this.user);
  }

  /** Makes the signed-in user's profile private or public. Rejects if the save fails. */
  async setProfilePrivacy(isPrivate: boolean): Promise<void> {
    const user = await this.getCurrentUser();
    if (isPrivate) {
      // Everything else is closed first, so a failure never leaves a "private" profile
      // with public posts.
      await this.writeCard(user);
      await this.markMyListings(user.uid, true);
      await this.fsUsersCollection.doc(user.uid).update({ isPrivate });
    } else {
      await this.fsUsersCollection.doc(user.uid).update({ isPrivate });
      await this.markMyListings(user.uid, false);
    }
  }

  /**
   * Keeps the documents that repeat parts of the signed-in user's profile up to date.
   * Also fills them in for accounts made before they existed. Background; a failure is
   * logged and tried again at the next change.
   */
  private keepSharedDataCurrent(raw: any, uid: string): void {
    const user = normalizeUser(raw, uid);
    if (raw.isPrivate === undefined) {
      this.fsUsersCollection
        .doc(uid)
        .update({ isPrivate: false })
        .catch((err) => console.error('Could not save the privacy setting', err));
    }
    const card = isProfileComplete(user) ? JSON.stringify(this.cardOf(user)) : '';
    if (card && card !== this.sharedCard) {
      this.sharedCard = card;
      this.writeCard(user).catch((err) => {
        this.sharedCard = '';
        console.error('Could not save the profile card', err);
      });
    }
    const listings = `${uid}:${user.isPrivate}`;
    if (listings !== this.sharedListings) {
      this.sharedListings = listings;
      this.markMyListings(uid, user.isPrivate).catch((err) => {
        this.sharedListings = '';
        console.error('Could not update the visibility of your posts', err);
      });
    }
  }

  /** The little that anyone with the user's id may see, even of a private profile. */
  private cardOf(user: User) {
    return {
      uid: user.uid,
      displayName: user.displayName || '',
      username: user.username || '',
      photo: this.getPhoto(user) || '',
    };
  }

  private writeCard(user: User): Promise<void> {
    return this.afFs.firestore.doc(`cards/${user.uid}`).set(this.cardOf(user));
  }

  /** Marks the user's "ready now" entry, posts and their group chats public or private. */
  private async markMyListings(uid: string, isPrivate: boolean): Promise<void> {
    const db = this.afFs.firestore;
    const activeRef = db.doc(`active/${uid}`);
    const active = await activeRef.get();
    if (active.exists && active.data()?.isPrivate !== isPrivate) {
      await activeRef.update({ isPrivate });
    }
    const posts = await db.collection('posts').where('createdBy', '==', uid).get();
    for (const post of posts.docs) {
      const { chatId, isPrivate: marked } = post.data() as any;
      if (marked !== isPrivate) {
        await post.ref.update({ isPrivate });
      }
      if (!chatId) {
        continue;
      }
      const chatRef = db.doc(`posts-chat/${chatId}`);
      const chat: any = (await chatRef.get()).data();
      if (
        chat &&
        (chat.createdBy !== uid || chat.isPrivate !== isPrivate || !chat.participantIds)
      ) {
        await chatRef.update({
          createdBy: uid,
          isPrivate,
          participantIds: (chat.participants || []).map((participant) => participant.uid),
        });
      }
    }
  }

  updateUserpushNotificationSettings(
    pushNotificationSettings: Partial<PushNotificationSettings>,
  ) {
    const sanitized = { ...(pushNotificationSettings || {}) };
    Object.keys(sanitized).forEach((key) => {
      sanitized[key] = sanitized[key] === undefined ? true : !!sanitized[key];
    });
    return this.fsUsersCollection
      .doc(this.user.uid)
      .set({ pushNotificationSettings: sanitized }, { merge: true })
      .catch((err) => {
        console.error('Error saving notification settings', err);
        this.presentToast('Could not save notification settings. Please try again.');
      });
  }

  /** Background update; failures are logged, not shown. */
  async updateUserLocation(location): Promise<void> {
    if (!location || !this.user?.uid) {
      return;
    }
    try {
      await this.GeoFirestore.collection('users')
        .doc(this.user.uid)
        .update({ coordinates: new GeoPoint(location.lat, location.lng) });
    } catch (err) {
      console.error('Could not save your location', err);
    }
  }

  /** Background update; failures are logged, not shown. */
  async updateUserLocationInHobby(location, hobbyID): Promise<void> {
    if (!location || !hobbyID || !this.user?.uid) {
      return;
    }
    try {
      await this.GeoFirestore.collection(`hobbies/${hobbyID}/members`)
        .doc(this.user.uid)
        .update({ coordinates: new GeoPoint(location.lat, location.lng) });
    } catch (err) {
      // Expected when the user is not (yet) listed in this hobby.
      console.warn('Could not save your location in this hobby', err);
    }
  }

  /**
   * Uploads a photo and adds it to the user's photos. Resolves with the photo URL.
   * Shows a toast and rejects if the upload or the save fails.
   */
  async uploadProfilePic(filePath: string, file: unknown, uid: string): Promise<string> {
    const loading = await this.loadingController.create({ message: 'Uploading photo' });
    await loading.present();
    try {
      const res: any = await this.afStorage.upload(filePath, file, {
        customMetadata: {
          userID: uid,
        },
      });
      const url: string = await res.ref.getDownloadURL();
      await this.fsUsersCollection.doc(uid).set({ photos: arrayUnion(url) }, { merge: true });
      return url;
    } catch (err) {
      console.error('Error uploading profile photo', err);
      this.presentToast('Could not save profile photo. Please try again.');
      throw err;
    } finally {
      await loading.dismiss();
    }
  }

  /**
   * Saves where the user's profile picture sits in its frame.
   * Shows a toast and rejects if the save fails.
   */
  async updatePhotoPosition(uid: string, position: PhotoPosition): Promise<void> {
    const clamp = (value: number) => Math.round(Math.min(100, Math.max(0, value)) * 10) / 10;
    const photoPosition: PhotoPosition = {
      url: position.url,
      x: clamp(position.x),
      y: clamp(position.y),
    };
    try {
      await this.fsUsersCollection.doc(uid).set({ photoPosition }, { merge: true });
    } catch (err) {
      console.error('Error saving profile photo position', err);
      this.presentToast('Could not save photo position. Please try again.');
      throw err;
    }
  }

  /** CSS `object-position` for the user's profile picture; centred unless the user moved it. */
  getPhotoObjectPosition(user: Pick<User, 'photos' | 'photoPosition'> | null | undefined): string {
    const pos = user?.photoPosition;
    if (pos && pos.url === this.getPhoto(user) && isFinite(pos.x) && isFinite(pos.y)) {
      return `${pos.x}% ${pos.y}%`;
    }
    return '50% 50%';
  }

  verifyConfirmationCode(confirmationCode: string) {
    return window.confirmationResult.confirm(confirmationCode);
  }

  /**
   * Saves this device's push token in devices/{uid}, which only its owner can read. The
   * Cloud Function reads it when there is something to notify the user about.
   */
  setDeviceForUser(): Promise<void> {
    if (!this.token || !this.user?.uid) {
      return Promise.resolve();
    }
    return this.afFs
      .doc(`devices/${this.user.uid}`)
      .set({ tokens: arrayUnion(this.token) }, { merge: true });
  }

  checkGPSPermission() {
    return new Promise((resolve, reject) => {
      this.androidPermissions
        .checkPermission(this.androidPermissions.PERMISSION.ACCESS_FINE_LOCATION)
        .then(
          (result) => {
            if (result.hasPermission) {
              this.askToTurnOnGPS().then((loc) => {
                resolve(loc);
              });
            } else {
              this.requestGPSPermission().then((loc) => {
                resolve(loc);
              });
            }
          },
          (err) => {
            resolve(null);
          },
        );
    });
  }

  requestGPSPermission() {
    return new Promise((resolve, reject) => {
      //   this.locationAccuracy.canRequest().then((canRequest: boolean) => {
      //     if (canRequest) {
      //     } else {
      this.androidPermissions
        .requestPermission(this.androidPermissions.PERMISSION.ACCESS_FINE_LOCATION)
        .then(
          () => {
            this.askToTurnOnGPS().then((loc) => {
              resolve(loc);
            });
          },
          (error) => {
            //console.log('requestPermission Error requesting location permissions ' + error);
          },
        );
      //     }
      //   });
    });
  }

  askToTurnOnGPS() {
    return new Promise((resolve, reject) => {
      // this.locationAccuracy.request(this.locationAccuracy.REQUEST_PRIORITY_HIGH_ACCURACY).then(
      //   (res) => {
      this.getCurrentLocation().then((loc) => {
        resolve(loc);
      });
      //   },
      //   (error) => {
      //     if (error.code == 4) {
      //       this.locationActiveSource.next(false);
      //     }
      //   }
      // );
    });
  }

  getCurrentLocation() {
    return new Promise((resolve, reject) => {
      const posOptions = {
        maximumAge: 3000,
        timeout: 5000,
        enableHighAccuracy: true,
      };
      this.geolocation
        .getCurrentPosition(posOptions)
        .then((position) => {
          const obj = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
          };
          this.locationActiveSource.next(true);
          resolve(obj);
        })
        .catch((PositionError) => {
          reject(PositionError);
          //console.log('e', PositionError);
          if (PositionError.PERMISSION_DENIED) {
            //console.log('Denied Permission');
            this.locationActiveSource.next(false);
          }
        });
    });
  }

  enableLocationSetting() {
    NativeSettings.openIOS({
      option: IOSSettings.App,
    });
  }

  async handleSuccessfulLogin(): Promise<boolean> {
    localStorage.setItem('showInfoSlides', 'true');
    return this.router.navigateByUrl('', {
      replaceUrl: true,
    });
  }

  public async presentToast(errMsg: string): Promise<void> {
    const toast = await this.toastController.create({
      message: errMsg,
      duration: 3000,
    });
    toast.present().catch();
  }

  createAnimationInstance(objelement) {
    if (this.animationObject == null) {
      this.animationObject = this.animationCtrl
        .create()
        .addElement(objelement)
        .duration(1000)
        .iterations(Infinity)
        .keyframes([
          { offset: 0, transform: 'scale(1)' },
          { offset: 0.5, transform: 'scale(1.15) ' },
          { offset: 1, transform: 'scale(1) ' },
        ]);
    }
    return this.animationObject;
  }

  playAnimation() {
    if (this.animationObject != null) {
      this.animationObject.play();
    }
  }

  stopAnimation() {
    this.animationObject && this.animationObject.stop();
  }

  destroyAnimation() {
    if (this.animationObject) {
      this.animationObject.stop();
      this.animationObject.destroy();
      this.animationObject = null;
    }
  }

  updateInfo(info: UserInfo, user: Pick<User, 'uid'>) {
    return this.fsUsersCollection.doc(user.uid).update({
      info: info,
    });
  }

  /** Background update; failures are logged, not shown. */
  updateLastLoginTime() {
    if (this.user) {
      this.fsUsersCollection
        .doc(this.user.uid)
        .update({
          lastlogintime: moment().format(),
        })
        .catch((err) => console.error('Could not save the last login time', err));
    }
  }

  /** Creates a post and its group chat. Rejects if either write fails. */
  async createPost(post): Promise<any> {
    const loading = await this.loadingController.create({ message: 'Loading' });
    await loading.present();
    try {
      const chat = await this.createPostChat(post.subject);
      const created = await this.fsPostCollection.add({
        ...withoutUndefined(post),
        chatId: chat.id,
        isPrivate: this.user.isPrivate === true,
      });
      return await created.get();
    } finally {
      await loading.dismiss();
    }
  }

  getPost() {
    return this.fsPostCollection.snapshotChanges();
  }

  updatePostLocation(postID) {
    return new Promise<any>(async (resolve, reject) => {
      try {
        const location: any = await this.getCurrentLocation();
        const geocollection = this.GeoFirestore.collection(`posts`).doc(postID);
        const locationObj = {
          coordinates: new GeoPoint(location.lat, location.lng),
        };
        resolve(geocollection.update(locationObj));
      } catch (err) {
        reject(err);
      }
    });
  }

  /**
   * The posts the signed-in user may see, within the chosen distance: public ones, their
   * own and their friends'. A private user sees only their own and their friends'. Posts by
   * someone who has blocked them are left out. Kept up to date.
   */
  async watchVisiblePosts(): Promise<Observable<PostEntry[]>> {
    const location = this.isAllPosts ? null : await this.searchLocation();
    const radius = this.radius;
    const open = this.GeoFirestore.collection('posts').where('isPrivate', '==', false);
    const query = location
      ? open.near({ center: new GeoPoint(location.lat, location.lng), radius })
      : open;
    const open$ = new Observable<PostEntry[]>((subscriber) =>
      query.onSnapshot(
        (snapshot) =>
          subscriber.next(snapshot.docs.map((doc) => ({ id: doc.id, data: doc.data() }))),
        (error) => subscriber.error(error),
      ),
    );
    const withoutBlockers = this.blockerFilter();
    return this.forMyCircle$(({ uid, friends, isPrivate }) => {
      const visibleOpen$ = isPrivate ? of([] as PostEntry[]) : open$;
      const byAuthor = [uid, ...friends].map((author) =>
        this.afFs
          .collection('posts', (ref) => ref.where('createdBy', '==', author))
          .valueChanges({ idField: 'id' })
          .pipe(
            map((posts: any[]) =>
              posts
                .filter((post) => !location || isWithin(post.coordinates, location, radius))
                .map(({ id, ...data }) => ({ id, data })),
            ),
            catchError(() => of([] as PostEntry[])),
          ),
      );
      return combineLatest([visibleOpen$, ...byAuthor]).pipe(
        map((lists: any) => {
          const posts = new Map<string, PostEntry>();
          (lists as PostEntry[][]).forEach((list) =>
            list.forEach((post) => posts.set(post.id, post)),
          );
          return Array.from(posts.values());
        }),
        switchMap((posts) => withoutBlockers(posts, (post) => post.data.createdBy)),
      );
    });
  }

  /** Deletes a post of the signed-in user together with its group chat. */
  deletePost(postID: string, chatID?: string): Promise<void> {
    const batch = this.afFs.firestore.batch();
    batch.delete(this.fsPostCollection.doc(postID).ref);
    if (chatID) {
      batch.delete(this.fsPostChatCollection.doc(chatID).ref);
    }
    return batch.commit();
  }
  createPostChat(postSubject) {
    let chat = {
      createdBy: this.user.uid,
      isPrivate: this.user.isPrivate === true,
      participantIds: [this.user.uid],
      postSubject: postSubject,
      messages: [],
      meta: {
        lastMessage: '',
        timestamp: Date.now(),
        isMessageRequest: false,
        lastSenderID: this.user.uid,
      },
      participants: [
        {
          uid: this.user.uid,
          photoUrl: this.user.photos || [],
          displayName: this.user.displayName,
          timestamp: Date.now(),
          isAdmin: true,
        },
      ],
    };
    return new Promise<any>((resolve, reject) => {
      this.fsPostChatCollection.add(chat).then(
        async (res) => {
          resolve(await res.get());
        },
        (err) => reject(err),
      );
    });
  }

  /**
   * Adds a message to a post's group chat and notifies the others. Rejects if the save
   * fails. Offline it waits for the connection, like sendMessage.
   *
   * @param joining the sender's participant entry, if they are not in the chat yet
   */
  async sendPostMessage(
    postID: string,
    chatID: string,
    message: Message,
    joining?: PostChatParticipant,
  ): Promise<void> {
    const changes: { [field: string]: unknown } = {
      messages: arrayUnion(message),
      meta: {
        lastMessage: message.text,
        timestamp: Date.now(),
        isMessageRequest: false,
        lastSenderID: message.senderID,
      },
    };
    if (joining) {
      changes.participants = arrayUnion(joining);
      changes.participantIds = arrayUnion(joining.uid);
    }
    await this.trackSend(chatID, 1, this.fsPostChatCollection.doc(chatID).update(changes));

    this.countPostMessage(postID, chatID, message.senderID).catch((err) =>
      console.error('Could not update the message counts', err),
    );
    this.sendNotification('groupMessage', chatID);
  }

  /**
   * After a group message: one more unread for everyone but the sender, and the number of
   * messages on the post, taken from the stored messages so it is always right.
   */
  private async countPostMessage(postID: string, chatID: string, sender: string): Promise<void> {
    const db = this.afFs.firestore;
    const chatRef = db.doc(`posts-chat/${chatID}`);
    await db.runTransaction(async (tx) => {
      const chat = (await tx.get(chatRef)).data();
      if (!chat) {
        return;
      }
      tx.update(chatRef, {
        participants: (chat.participants || []).map((participant) =>
          participant.uid === sender
            ? participant
            : { ...participant, unreadCount: (participant.unreadCount || 0) + 1 },
        ),
      });
      tx.update(db.doc(`posts/${postID}`), { messageCount: (chat.messages || []).length });
    });
  }

  /** A group chat, kept up to date. Emits undefined once it has been deleted. */
  watchPostChat(chatID: string): Observable<PostChatDoc | undefined> {
    return (
      this.fsPostChatCollection.doc(chatID).valueChanges() as Observable<PostChatDoc | undefined>
    ).pipe(takeUntil(this.signedOut$));
  }
  /**
   * The signed-in user's chats, newest first, each with "the other person" attached.
   * Resolves once with the current list.
   */
  getContacts(): Promise<Chat[]> {
    return combineLatest([this.chats$, this.fetchActiveUsers()])
      .pipe(
        first(),
        map(([chats, activeUsers]) => {
          const uid = this.user.uid;
          return [...chats]
            .sort((chat1, chat2) => (chat2.meta?.timestamp || 0) - (chat1.meta?.timestamp || 0))
            .map((chat) => {
              const partner = chat.participants.find((participant) => participant.uid !== uid);
              const self = chat.participants.find((participant) => participant.uid === uid);
              return {
                ...chat,
                participant: {
                  ...partner,
                  isActive: activeUsers.find((activeUser) => activeUser.uid === partner?.uid),
                  isLast:
                    uid !== chat.meta?.lastSenderID &&
                    !!self &&
                    chat.meta?.timestamp > self.timestamp,
                },
              } as Chat;
            })
            .filter((chat) => !!chat.participant?.uid);
        }),
      )
      .toPromise();
  }

  fetchPostChatDetails(chatID: string) {
    return this.fsPostChatCollection.doc(chatID).valueChanges();
  }

  /** Marks a group chat as read for the signed-in user. Background; failures are logged. */
  updateCountonOpenChat(chatID: string): Promise<void> {
    const uid = this.user.uid;
    return this.changeParticipants(`posts-chat/${chatID}`, (participants) =>
      participants.some((participant) => participant.uid === uid && participant.unreadCount)
        ? participants.map((participant) =>
            participant.uid === uid ? { ...participant, unreadCount: 0 } : participant,
          )
        : null,
    ).catch((err) => console.error('Could not mark the group chat as read', err));
  }

  /** Saves changes to a post. Its group chat is renamed with it. */
  async updatePost(postID: string, chatID: string | undefined, data: any): Promise<void> {
    const db = this.afFs.firestore;
    const batch = db.batch();
    batch.update(db.doc(`posts/${postID}`), withoutUndefined(data));
    if (chatID && data.subject) {
      const chatRef = db.doc(`posts-chat/${chatID}`);
      const chat = await chatRef.get();
      if (chat.exists && chat.data().postSubject !== data.subject) {
        batch.update(chatRef, { postSubject: data.subject });
      }
    }
    await batch.commit();
  }

  /** The "How-to" videos of the settings page. Never rejects: falls back to the built-in ones. */
  async getGuideVideos(): Promise<PreviewVideo[]> {
    try {
      const snapshot = await this.afFs.firestore.doc('appContent/settingsVideos').get();
      return parseGuideVideos(snapshot.data());
    } catch (error) {
      console.error('Could not load the how-to videos', error);
      return DEFAULT_GUIDE_VIDEOS;
    }
  }

  async getAllAds() {
    const folderRef = this.afStorage.storage.ref('ads_new');

    try {
      const result = await folderRef.listAll();
      // In the order of the list, so the ads do not swap places when they are loaded again.
      return await Promise.all(
        result.items.map(async (itemRef) => {
          const [url, metadata] = await Promise.all([
            itemRef.getDownloadURL(),
            itemRef.getMetadata(),
          ]);

          return {
            image: url,
            link: metadata.customMetadata?.link ?? '',
          };
        }),
      );
    } catch (error) {
      console.error('Error fetching ads:', error);
      return []; // Return an empty array in case of an error
    }
  }

  /**
   * Saves the signed-in user's Top 5 in this order, all together, so there are never gaps
   * or two people in one slot.
   *
   * @param removedChatID a chat that is taken out of the Top 5
   */
  saveTopFive(chatIDs: string[], removedChatID?: string): Promise<void> {
    const uid = this.user.uid;
    const batch = this.afFs.firestore.batch();
    const set = (chatID: string, isInTopFive: true | null, position: number | null) =>
      batch.update(this.fsChatsCollection.doc(chatID).ref, {
        [`meta.isInTopFive.${uid}`]: isInTopFive,
        [`meta.topFivePosition.${uid}`]: position,
      });
    chatIDs.forEach((chatID, position) => set(chatID, true, position));
    if (removedChatID) {
      set(removedChatID, null, null);
    }
    return batch.commit();
  }

  /**
   * Gets user's top five chats
   */
  getTopFiveChats(): Observable<Chat[]> {
    return this.chats$.pipe(
      map((chats: any) => {
        const uid = this.user.uid;
        return chats
          .filter((chat) => chat.meta?.isInTopFive && chat.meta?.isInTopFive[uid] === true)
          .sort((a, b) => {
            const posA = a.meta?.topFivePosition?.[uid];
            const posB = b.meta?.topFivePosition?.[uid];
            if (posA !== undefined && posB !== undefined) {
              return posA - posB;
            }
            return 0;
          });
      }),
    );
  }

  /**
   * Check if contact is registered
   */
  checkIfContactIsRegistered(phoneNumbers: string[]): Observable<string> {
    // Check if phoneNumbers is an array and not empty
    if (!Array.isArray(phoneNumbers) || phoneNumbers.length === 0) {
      return of(null); // Return null if input is invalid
    }

    // Create a Firestore query to check for users with matching phone numbers
    return this.afFs
      .collection('users', (ref) =>
        // Private users are not found by phone number.
        ref
          .where(
            'phoneNumber',
            'in',
            phoneNumbers.map((num) => num.replace(/\D/g, '')),
          )
          .where('isPrivate', '==', false),
      )
      .valueChanges()
      .pipe(
        map((users: User[]) => {
          // Only users who have completed their profile count as registered.
          // Someone who blocked the viewer looks like anyone who is not registered.
          const registered = users.find(
            (user) => isProfileComplete(user) && !user.blockedUsers?.includes(this.user?.uid),
          );
          return registered ? registered.uid : null;
        }),
        catchError(() => of(null)), // Return false in case of an error
      );
  }

  /**
   * Check if a contact is in any of the user's chats
   * @param contactuid - The UID of the contact to check
   */
  isContactInUserChats(contactuid: string): Observable<boolean> {
    return this.chats$.pipe(
      map((chats) => {
        // First filter chats to only include those where current user is a participant
        const userChats = chats.filter((chat) =>
          chat.participants.some((participant) => participant.uid === this.user.uid),
        );

        // Then check if the contact is in any of the user's chats
        return userChats.some((chat) =>
          chat.participants.some((participant) => participant.uid === contactuid),
        );
      }),
    );
  }
}
