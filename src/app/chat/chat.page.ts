import { CoreFacade } from './../core/core.facade';
import { Component, OnInit, ViewChild } from '@angular/core';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { FormControl, Validators } from '@angular/forms';
import { map, startWith, throttle, throttleTime, tap } from 'rxjs/operators';
import { IonContent, Platform } from '@ionic/angular';
import { Observable, Subscription } from 'rxjs';
import { Badge } from '@awesome-cordova-plugins/badge/ngx';
import { Message } from '../core/core.model';

/** One rendered chat bubble, with the grouping and labels worked out ahead of the template. */
interface ChatRow {
  message: Message;
  mine: boolean;
  /** "Today", "Yesterday" or a date, on the first message of each day. */
  dayLabel?: string;
  /** First bubble of a run from the same sender, so it gets more space above it. */
  groupStart: boolean;
  /** Show the time under the last bubble of a run, or before a gap of 5+ minutes. */
  showTime: boolean;
}

/** Messages further apart than this start a new group. */
const GROUP_GAP_MS = 5 * 60 * 1000;

@Component({
  selector: 'app-chat',
  templateUrl: './chat.page.html',
  styleUrls: ['./chat.page.scss']
})
export class ChatPage implements OnInit {
  chatInput = new FormControl('', Validators.min(1));
  @ViewChild('ionContent', { static: true }) content: IonContent;
  private onResumeSubscription: Subscription;
  private onPauseSubscription: Subscription;
  messages = [];
  messages$: Observable<ChatRow[]>;
  flag: boolean = false;
  message: string = '';
  sign = '&#x270C;'
  cubicSymbol = ' &#x23F0;';
  private params: Params;

  emoji_bust = '👥';
  emoji_alarm = '⏰';
  emoji_callmehand = '🤙';

  textareaRows$ = this.chatInput.valueChanges.pipe(
    throttleTime(600),
    map(this.calculateTextareaRows),
    startWith(1)
  );
  user = this.coreFacade.user;
  icon: string;
  displayName = "";
  photoUrl: any;
  msg: string = "";
  participant_uid: any;
  /** Messages still waiting for a connection. */
  waiting$: Observable<number>;
  constructor(private route: ActivatedRoute,
    private coreFacade: CoreFacade,
    private badge: Badge,
    private router: Router,
    private platform: Platform) {
    this.onResumeSubscription = platform.resume.subscribe(() => {
      // do something meaningful when the app is put in the foreground
      this.coreFacade.updateChatTimestamp(this.params.chatID, true);
    });
    this.onPauseSubscription = platform.pause.subscribe(() => {
      // do something meaningful when the app is put in the foreground
      this.coreFacade.updateChatTimestamp(this.params.chatID, false);
    });
  }

  calculateTextareaRows(value) {
    if (!value) {
      return 1;
    }

    const words = value.split(' ');
    const wordsPerLine = 7;
    const proposedRows = Math.ceil(words.length / wordsPerLine);

    if (proposedRows < 1) {
      return 1;
    }

    const maxRows = 4;
    return proposedRows > maxRows ? maxRows : proposedRows;
  }

  ngOnInit() {
    this.participant_uid = this.router.getCurrentNavigation().extras.state
    // console.log(new Date())
    this.params = this.route.snapshot.params;
    // console.log(this.params)
    this.displayName = this.params.displayName;
    this.photoUrl = this.params.photoUrl;
    this.coreFacade.updateChatTimestamp(this.params.chatID, true);
    this.waiting$ = this.coreFacade.waitingMessages$(this.params.chatID);
    this.loadPartner();
    this.messages$ = this.coreFacade.fetchChatDetails(this.params.chatID).pipe(
      tap((chat: any) => {
        // console.log(chat)
        this.messages = chat?.messages || [];
      }),
      map((chat: any) => this.toRows(chat?.messages || [])),
      tap(_ =>
        setTimeout(() => {
          this.content.scrollToBottom(300);
        }, 200)
      )
    );
  }

  /** The picture passed along from the list, or stored in the chat, may be an old one. */
  private async loadPartner() {
    try {
      const chat = await this.coreFacade.fetchChatDetailsOnce(this.params.chatID);
      const partner = chat?.participants?.find((p) => p.uid !== this.coreFacade.user?.uid);
      if (partner) {
        this.participant_uid = partner.uid;
        this.photoUrl = await this.coreFacade.getCurrentPhoto(
          partner.uid,
          this.photoUrl || partner.photoUrl,
        );
      }
    } catch (err) {
      console.error('Could not load the profile picture', err);
    }
  }

  /** Groups consecutive messages by sender and adds day separators and times. */
  private toRows(messages: Message[]): ChatRow[] {
    const myId = this.coreFacade.user?.uid;
    return messages.map((message, i) => {
      const prev = messages[i - 1];
      const next = messages[i + 1];
      const newDay = !prev || !this.isSameDay(prev.timestamp, message.timestamp);
      const groupStart =
        newDay ||
        prev.senderID !== message.senderID ||
        message.timestamp - prev.timestamp > GROUP_GAP_MS;
      const showTime =
        !next ||
        next.senderID !== message.senderID ||
        !this.isSameDay(message.timestamp, next.timestamp) ||
        next.timestamp - message.timestamp > GROUP_GAP_MS;
      return {
        message,
        mine: message.senderID === myId,
        dayLabel: newDay ? this.dayLabel(message.timestamp) : undefined,
        groupStart,
        showTime,
      };
    });
  }

  private isSameDay(a: number, b: number) {
    return new Date(a).toDateString() === new Date(b).toDateString();
  }

  private dayLabel(timestamp: number) {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(today.getDate() - 1);
    if (this.isSameDay(timestamp, today.getTime())) {
      return 'Today';
    }
    if (this.isSameDay(timestamp, yesterday.getTime())) {
      return 'Yesterday';
    }
    const sameYear = new Date(timestamp).getFullYear() === today.getFullYear();
    return new Date(timestamp).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: sameYear ? undefined : 'numeric',
    });
  }

  trackRow(_index: number, row: ChatRow) {
    return `${row.message.timestamp}-${row.message.senderID}`;
  }

  ionViewWillEnter() {
    this.coreFacade.updateLastLoginTime();
  }
  ngOnDestroy(): void {
    this.coreFacade.updateChatTimestamp(this.params.chatID, false);
    this.onResumeSubscription.unsubscribe();
    this.onPauseSubscription.unsubscribe();
  }

  Addemoji(emojicode) {
    // console.log(emojicode)
    this.flag = true;
    if (emojicode == 1) emojicode = "Wanna hang?🤙";
    if (emojicode == 2) emojicode = "Next time";
    if (emojicode == 3) emojicode = "Let's do it";

    var msg = '';
    if (this.chatInput.value == null || !this.chatInput.value || this.chatInput.value == "") {
      msg = emojicode
    } else {
      msg = this.chatInput.value + emojicode;
    }
    this.chatInput.setValue(msg);
  }

  sendMessage() {
    const text = this.chatInput.value;
    if (!text || !text.trim()) {
      return;
    }
    const currentUser = this.coreFacade.user;
    if (!currentUser) {
      this.coreFacade.presentToast('Please wait, your profile is still loading.');
      return;
    }

    const message = [{ text, timestamp: Date.now(), senderID: currentUser.uid }];

    this.badge.clear();

    // The message is in the list at once; offline it waits there for the connection.
    this.chatInput.reset();
    this.coreFacade.sendMessage(this.params.chatID, message).catch((err) => {
      console.error('Failed to send message to chat', this.params.chatID, err);
      this.coreFacade.presentToast('Message not sent. Please try again.');
      if (!this.chatInput.value) {
        this.chatInput.setValue(text);
      }
    });
  }


  handleSelection(event) {
    // console.log(event.char);
    this.messages += event.char;
  }

  onAvatarClick() {
    this.router.navigate(['tabs/messages/profile/user', this.participant_uid]);
  }
}
