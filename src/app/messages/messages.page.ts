import { Component, OnInit, OnDestroy } from '@angular/core';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { combineLatest, Observable, Subscription } from 'rxjs';
import { map, take } from 'rxjs/operators';
import { CoreFacade } from './../core/core.facade';
import { EmailComposer } from '@ionic-native/email-composer/ngx';
import { Badge } from '@awesome-cordova-plugins/badge/ngx';
import { AngularFirestore } from '@angular/fire/compat/firestore';
import * as moment from 'moment';
import { ModalController } from '@ionic/angular';
import { RequestsComponent } from '../shared/requests/requests.component';
import { SearchFriendsComponent } from '../shared/search-friends/search-friends.component';
import { Chat } from './interfaces/Chat';
import { FromContactsComponent } from '../shared/from-contacts/from-contacts.component';

/** How many people fit in the Top 5. */
const TOP_FIVE_SIZE = 5;

@Component({
  selector: 'app-messages',
  templateUrl: './messages.page.html',
  styleUrls: ['./messages.page.scss'],
})
export class MessagesPage implements OnInit, OnDestroy {
  messages$: Observable<Chat[]>;
  /** The Top 5 in order, without gaps. */
  topFiveChats: Chat[] = [];
  /** Current profile pictures by user id; the ones stored in the chats may be old. */
  private photos: { [uid: string]: Promise<string> } = {};
  params: Params;
  timestamp;
  messageTypeStatus: boolean = true;
  currentPopover;
  messages = [];
  lstUserMessage = [];
  messagesSubscription: Subscription;
  messageFlag: boolean = false;
  unreadCount: any = 0;
  requestCount: any = 0;
  unreadRequest: any = [];
  isLoading: boolean = false;
  maxlength = 0;
  messageLength: number;
  toptenString: string;
  isDisplayGroups: boolean = false;
  postMessage = [];
  isLoadingPostMessage: boolean = true;
  radius: any;
  unreadMessage: any = 0;
  unreadGroupMessage: any = 0;
  currentUserId: string;
  /** Whether the Top 5 are notified when the Ready Now timer is pressed. */
  timerToTop5Contacts = true;
  constructor(
    private emailComposer: EmailComposer,
    private router: Router,
    private route: ActivatedRoute,
    private coreFacade: CoreFacade,
    private badge: Badge,
    private afFs: AngularFirestore,
    private modalController: ModalController
  ) {
    this.timestamp = Date.now();
  }

  ngOnInit() {
    this.isLoading = true;
    this.getUnreadMessagesCount();
    this.getUnreadGroupMessage();

    this.params = this.route.snapshot.params;

    this.messages$ = combineLatest([
      this.coreFacade.chats$,
      this.coreFacade.fetchActiveUsers(),
    ]).pipe(
      map(([chats, activeUsers]: [any[], any[]]) => {
        chats.sort(function (chat1, chat2) {
          if (chat2.meta && chat1.meta) {
            return chat2.meta.timestamp - chat1.meta.timestamp;
          }
        });
        return chats
          .map((chat) => {
            if (chat.participants) {
              const chatParticipant = chat.participants.filter(
                (participant) => participant.uid !== this.coreFacade.user.uid
              )[0];
              const chatUser = chat.participants.filter(
                (participant) => participant.uid === this.coreFacade.user.uid
              )[0];

              return {
                ...chat,
                participant: {
                  ...chatParticipant,
                  isActive: activeUsers.find((activeUser) => {
                    return activeUser.uid === chatParticipant.uid;
                  }),
                  isLast:
                    (chatUser && chatUser.unreadCount > 0) ||
                    (this.coreFacade.user.uid !== chat.meta.lastSenderID &&
                      chatUser &&
                      chat.meta['timestamp'] > chatUser['timestamp']),
                },
              };
            }
          })
          .filter((chat) => {
            if (chat) {
              return chat.participants.find(
                (participantUser: { uid: string }) =>
                  participantUser.uid === this.coreFacade.user.uid
              );
            }
          });
      })
    );

    this.coreFacade.postChat$.subscribe((chats: Chat[]) => {
      chats = chats.filter((chat: Chat) => {
        const chatParticipant = chat.participants.filter(
          (participant) => participant.uid == this.coreFacade.user.uid
        );
        if (chatParticipant.length > 0) {
          return true;
        } else {
          return false;
        }
      });
      chats.sort((chat1, chat2) => {
        if (chat2.meta && chat1.meta) {
          return chat2.meta.timestamp - chat1.meta.timestamp;
        }
      });
      chats.forEach((chat) => {
        const chatParticipant = chat.participants.filter(
          (participant) => participant.uid == this.coreFacade.user.uid
        );
        if (chatParticipant.length > 0 && chatParticipant[0].unreadCount > 0) {
          chat.chatUnreadMessage = true;
        }
      });
      this.postMessage = chats;
      this.isLoadingPostMessage = false;
      this.showAdminPhotos();
    });
  }

  ionViewWillEnter() {
    this.coreFacade.updateLastLoginTime();
    // Also changeable in Settings, so read it each time the page is shown.
    this.timerToTop5Contacts =
      this.coreFacade.user?.pushNotificationSettings?.timerToTop5Contacts !== false;
  }

  onTop5NotifyToggle(event: CustomEvent) {
    const checked = event.detail.checked === true;
    if (checked === this.timerToTop5Contacts) {
      return;
    }
    this.timerToTop5Contacts = checked;
    this.coreFacade.updateUserpushNotificationSettings({ timerToTop5Contacts: checked });
  }

  /** Looked up once until the next visit or refresh. `stored` is used if there is none. */
  private async currentPhoto(uid: string, stored: string): Promise<string> {
    this.photos[uid] = this.photos[uid] || this.coreFacade.getCurrentPhoto(uid);
    return (await this.photos[uid]) || stored || '../../assets/images/palm-tree.png';
  }

  /** Replaces the pictures stored in the chats with the current ones. */
  private showCurrentPhotos(chats: any[]): Promise<unknown> {
    return Promise.all(
      chats.map(async ({ participant }) => {
        participant.photoUrl = await this.currentPhoto(participant.uid, participant.photoUrl);
      }),
    );
  }

  private showAdminPhotos() {
    this.postMessage.forEach(async (chat) => {
      const admin = chat.participants.find((element) => element.isAdmin == true);
      if (admin) {
        chat.adminPhoto = await this.currentPhoto(admin.uid, [].concat(admin.photoUrl || []).pop());
      }
    });
  }

  async refresh(event) {
    await this.coreFacade.refreshFromServer();
    this.photos = {};
    await this.showCurrentPhotos([...this.topFiveChats, ...this.messages]);
    this.showAdminPhotos();
    event.target.complete();
  }

  ionViewDidEnter() {
    this.unreadRequest = [];
    this.photos = {};
    this.getAllMessages();
    this.showAdminPhotos();
    this.timestamp = Date.now();
    this.coreFacade.notifyMessageReceived(false);
  }

  getAllMessages() {
    this.isLoading = true;
    this.messages = [];
    this.messagesSubscription?.unsubscribe();
    this.messagesSubscription = this.messages$.subscribe((resChats: Chat[]) => {
      if (!this.coreFacade.user) {
        // Signed out: nothing of this user may stay on this page.
        this.messages = [];
        this.topFiveChats = [];
        this.unreadRequest = [];
        return;
      }
      const origninalChats: any[] = resChats;

      // Filter out chats marked as request
      resChats = resChats.filter((x) => x.meta.isMessageRequest == false);
      this.currentUserId = this.coreFacade.user.uid;
      const currentUserId = this.coreFacade.user.uid;
      // Filter out chats that are marked as topFive for the current user
      this.messages = resChats.filter(
        (x) =>
          !x.meta.isInTopFive ||
          !x.meta.isInTopFive[currentUserId] ||
          x.meta.isInTopFive[currentUserId] !== true
      );
      // Get topFiveChats for the current user
      const position = (chat) => chat.meta.topFivePosition?.[currentUserId] ?? TOP_FIVE_SIZE;
      this.topFiveChats = resChats
        .filter((x) => x.meta.isInTopFive && x.meta.isInTopFive[currentUserId] === true)
        .sort((chat1, chat2) => position(chat1) - position(chat2));
      this.messageLength = this.messages.length;
      this.isLoading = false;
      this.unreadRequest = origninalChats.filter(
        (x) => x.participants[0].uid == currentUserId && x.meta.isMessageRequest == true
      );
      this.showCurrentPhotos(origninalChats).then(() => {
        const chat = origninalChats.find(
          (x) => x.participant.uid == this.coreFacade.messageUserId
        );
        if (this.coreFacade.messageUserId != null && chat) {
          this.coreFacade.messageUserId = null;
          this.router.navigate(
            [
              'messages',
              chat.chatID,
              'chat',
              {
                displayName: chat.participant.displayName,
                photoUrl: chat.participant.photoUrl,
              },
            ],
            { state: { uid: chat.participant.uid } }
          );
        }
      });
    });
  }

  getUserMessage() {
    this.maxlength += 10;
    this.lstUserMessage = this.messages.slice(0, this.maxlength);
  }

  async onScrollMessage($event) {
    const scrollElement = await $event.target.getScrollElement();
    if (scrollElement.scrollTop === scrollElement.scrollHeight - scrollElement.clientHeight) {
      this.getUserMessage();
    }
  }

  onOpenMessage({ chatID, messages, participant, meta }) {
    this.badge.clear();
    if (meta.isMessageRequest) {
      this.router.navigate(['profile/user', participant.uid], {
        relativeTo: this.route,
      });
    } else {
      this.router.navigate(
        [
          'messages',
          chatID,
          'chat',
          { displayName: participant.displayName, photoUrl: participant.photoUrl },
        ],
        { state: participant.uid }
      );
      this.timestamp = Date.now();
    }
  }

  onAvatarClick({ chatID, messages, participant, meta }) {
    this.router.navigate(['profile/user', participant.uid], {
      relativeTo: this.route,
    });
  }

  async handleAcceptRequest({ chatID, messages }) {
    this.messageFlag = true;
    const accepted = await this.coreFacade.feedback.run(
      () => this.coreFacade.acceptRequest(chatID),
      { failure: 'Could not accept the request.' }
    );
    if (accepted) {
      this.getUnreadMessagesCount();
    }
  }

  handleDeclineRequest({ chatID, messages }) {
    this.coreFacade.feedback.run(() => this.coreFacade.declineRequest(chatID), {
      failure: 'Could not decline the request.',
    });
  }

  async handleBlockUser(message) {
    const topFive = this.topFiveWithout(message);
    const blocked = await this.coreFacade.feedback.run(
      () => this.coreFacade.blockMessage(message),
      { success: 'User blocked.', failure: 'Could not block this user.' }
    );
    if (blocked) {
      this.closeTopFiveGap(topFive);
    }
  }

  async handleUnmatch(message) {
    const topFive = this.topFiveWithout(message);
    const removed = await this.coreFacade.feedback.run(
      () => this.coreFacade.removeFromChatsAndFriends(message),
      { failure: 'Could not remove this friend.' }
    );
    if (removed) {
      this.closeTopFiveGap(topFive);
    }
  }

  handleReportUser(message) {
    let user = this.coreFacade.user.displayName;
    let otherUser = message.participant.displayName;

    let email = {
      to: 'info@wannahangtime.app',
      cc: [],
      bcc: [],
      attachment: [],
      subject: 'Report User',
      body: `"${user}" has reported "${otherUser}"`,
      isHtml: false,
      app: 'gmail',
    };
    this.emailComposer.open(email);
  }

  onSegmentChanged(event) {
    if (event.detail.value === 'messages') {
      this.isDisplayGroups = false;
    } else if (event.detail.value === 'groups') {
      this.isDisplayGroups = true;
    }
  }

  getUnreadMessagesCount() {
    const joined$ = combineLatest([this.coreFacade.user$, this.coreFacade.chats$]);

    joined$.subscribe(([user, chats]: any) => {
      this.unreadCount = 0;
      this.unreadMessage = 0;
      chats.forEach((chat) => {
        if (chat.participants) {
          const chatUser = chat.participants.filter(
            (participant) => participant.uid === this.coreFacade.user.uid
          )[0];
          if (chatUser && chatUser.unreadCount) {
            this.unreadCount = this.unreadCount + chatUser.unreadCount;
          }
          if (chatUser && chatUser.unreadCount > 0 && !chat.meta.isMessageRequest) {
            this.unreadMessage += chatUser.unreadCount;
          }
        }
      });
    });
  }

  async displayRequests() {
    const modal = await this.modalController.create({
      component: RequestsComponent,
      cssClass: 'homeFilterModal',
      componentProps: {
        messages$: this.messages$,
      },
    });

    await modal.present();
    await modal.onDidDismiss().then(() => {
      this.getUnreadMessagesCount();
    });
  }

  async openPostMessage(messages) {
    let postInfo = {};
    this.afFs
      .collection('posts', (ref) => ref.where('chatId', '==', messages.postChatID))
      .valueChanges({ idField: 'id' })
      .pipe(take(1))
      .subscribe((data: any) => {
        if (!data[0]) {
          this.coreFacade.presentToast('This post is no longer available.');
          return;
        }
        data[0]['formatedStartDate'] = moment(data[0].startDate).format('MMM DD').split(' ')[1];
        data[0]['formatedStartMonth'] = moment(data[0].startDate).format('MMM DD').split(' ')[0];
        data[0]['formatedStartTime'] = moment(data[0].startTime).format('LT');
        // data[0]['formatedEndDate'] = moment(data[0].endDate).format("MMM DD").split(" ")[1];
        // data[0]['formatedEndMonth'] = moment(data[0].endDate).format("MMM DD").split(" ")[0];
        data[0]['formatedEndTime'] = moment(data[0].endTime).format('LT');
        const { id, ...rest } = data[0];
        postInfo = {
          data: rest,
          id: id,
        };
        this.router.navigate(['/post-chat', postInfo['id']], { state: postInfo });
      });
  }

  getAdminImage(message) {
    const admin = message.participants.find((element) => element.isAdmin == true);
    return message.adminPhoto || [].concat(admin?.photoUrl || []).pop();
  }

  onPostAvatarClick({ participants }) {
    const participantId = participants.find((element) => element.isAdmin == true).uid;
    if (participantId != this.coreFacade.user.uid) {
      this.router.navigate(['profile/user', participantId], {
        relativeTo: this.route,
      });
    } else {
      this.router.navigate(['/tabs/profile'], { relativeTo: this.route });
    }
  }

  getUnreadGroupMessage() {
    const postChat$ = combineLatest(this.coreFacade.user$, this.coreFacade.postChat$);
    postChat$.subscribe(([user, chats]: any) => {
      this.unreadGroupMessage = 0;
      chats.forEach((chat) => {
        if (chat.participants) {
          const chatUser = chat.participants.filter(
            (participant) => participant.uid === this.coreFacade.user.uid
          )[0];
          if (chatUser && chatUser.unreadCount) {
            this.unreadGroupMessage = this.unreadGroupMessage + chatUser.unreadCount;
          }
        }
      });
    });
  }

  ngOnDestroy(): void {
    this.coreFacade.messageUserId = null;
    this.messages = [];
    this.messagesSubscription?.unsubscribe();
  }

  /** Slots of the Top 5 that are still free, by index. */
  get emptyTopFiveSlots(): number[] {
    const slots = [];
    for (let i = this.topFiveChats.length; i < TOP_FIVE_SIZE; i++) {
      slots.push(i);
    }
    return slots;
  }

  trackByChatID(_index: number, chat: Chat): string {
    return chat.chatID;
  }

  /** Puts someone in the next free slot of the Top 5. */
  handleAddUser(chat: Chat) {
    if (this.topFiveChats.length >= TOP_FIVE_SIZE) {
      this.coreFacade.presentToast('Your Top 5 is full. Remove someone first.');
      return;
    }
    this.saveTopFive([...this.topFiveChats, chat]);
  }

  // Handles the removal of a chat from the top five list
  handleRemoveFromTopFive(message: Chat) {
    this.saveTopFive(this.topFiveWithout(message), message.chatID);
  }

  onReorderTopFive(event) {
    // Moves the row on the screen as well.
    this.topFiveChats = event.detail.complete(this.topFiveChats);
    this.saveTopFive(this.topFiveChats);
  }

  private topFiveWithout(chat: Chat): Chat[] {
    return this.topFiveChats.filter((other) => other.chatID !== chat.chatID);
  }

  private saveTopFive(chats: Chat[], removedChatID?: string) {
    return this.coreFacade.feedback.run(
      () =>
        this.coreFacade.saveTopFive(
          chats.map((chat) => chat.chatID),
          removedChatID
        ),
      { failure: 'Could not update your Top 5.' }
    );
  }

  /** After a friend was removed: the others move up if that friend was in the Top 5. */
  private closeTopFiveGap(remaining: Chat[]) {
    const moved = remaining.some(
      (chat, index) => chat.meta.topFivePosition?.[this.currentUserId] !== index
    );
    if (moved) {
      this.saveTopFive(remaining);
    }
  }

  // Display the from contacts modal to add friends
  displayAddFriends() {
    this.modalController
      .create({
        component: FromContactsComponent,
      })
      .then((modal) => {
        modal.present();
        modal.onDidDismiss().then(() => {
        });
      });
  }

  async displaySearchFriends() {
    const modal = await this.modalController.create({
      component: SearchFriendsComponent,
      cssClass: ['homeFilterModal', 'searchModal'],
    });
    await modal.present();
  }
}
