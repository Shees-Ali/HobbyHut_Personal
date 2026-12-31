import { Component, OnDestroy, OnInit } from '@angular/core';
import { FormControl, Validators } from '@angular/forms';
import { Router } from '@angular/router';
import { startWith, throttleTime, map } from 'rxjs/operators';
import { CoreFacade } from '../core/core.facade';
import { User } from '../core/core.model';
import { Location } from '@angular/common';
import { AlertController } from '@ionic/angular';
import { Observable, Subscription } from 'rxjs';

@Component({
  selector: 'app-post-chat',
  templateUrl: './post-chat.page.html',
  styleUrls: ['./post-chat.page.scss'],
})
export class PostChatPage implements OnInit, OnDestroy {
  post: any = {};
  chatInput = new FormControl('', Validators.min(1));
  textareaRows$ = this.chatInput.valueChanges.pipe(
    throttleTime(600),
    map(this.calculateTextareaRows),
    startWith(1)
  );
  messages = [];
  participants = [];
  currentUser: User;
  /** Messages still waiting for a connection. */
  waiting$: Observable<number>;
  /** Current profile pictures by user id; the ones stored in the chat may be old. */
  private photos: { [uid: string]: string } = {};
  private chatSubscription?: Subscription;
  /** While typing, the note shrinks to leave room for the chat. */
  isTyping = false;
  private typingTimer?: ReturnType<typeof setTimeout>;
  private isVisible = false;
  private isDeleted = false;

  constructor(
    private router: Router,
    private coreFacade: CoreFacade,
    private location: Location,
    private alertController: AlertController
  ) { }

  ngOnInit() {
    this.currentUser = this.coreFacade.user;
    this.post = this.router.getCurrentNavigation().extras.state
    this.coreFacade.updateCountonOpenChat(this.post['data'].chatId).then((res)=>{
      // console.log('res: ', res);
    });
    this.waiting$ = this.coreFacade.waitingMessages$(this.post['data'].chatId);
    this.loadPhotos([this.post['data'].createdBy]);
    this.watchChat();
  }

  private watchChat() {
    this.chatSubscription = this.coreFacade.watchPostChat(this.post['data'].chatId).subscribe((chat) => {
      if (!chat) {
        this.onDeleted();
        return;
      }
      this.messages = chat.messages || [];
      this.participants = chat.participants || [];
      this.loadPhotos(this.participants.map((p) => p.uid));
      const me = this.participants.find((p) => p.uid === this.currentUser.uid);
      if (me && me.unreadCount) {
        this.coreFacade.updateCountonOpenChat(this.post['data'].chatId);
      }
    })
  }

  /** Waits a moment after typing, so the page does not move under a tap on Send. */
  setTyping(typing: boolean) {
    clearTimeout(this.typingTimer);
    if (typing) {
      this.isTyping = true;
    } else {
      this.typingTimer = setTimeout(() => (this.isTyping = false), 250);
    }
  }

  ngOnDestroy() {
    clearTimeout(this.typingTimer);
    this.chatSubscription?.unsubscribe();
  }

  ionViewDidEnter() {
    this.isVisible = true;
    if (this.isDeleted) {
      this.leaveDeleted();
    }
  }

  ionViewWillLeave() {
    this.isVisible = false;
  }

  /** Someone else deleted the post. If another page is on top, leave when this one is back. */
  private onDeleted() {
    this.chatSubscription?.unsubscribe();
    this.isDeleted = true;
    if (this.isVisible) {
      this.leaveDeleted();
    }
  }

  private leaveDeleted() {
    this.coreFacade.presentToast('This post has been deleted.');
    this.location.back();
  }

  /** Looks up profile pictures that are not known yet. */
  private loadPhotos(uids: string[]) {
    uids
      .filter((uid) => uid && this.photos[uid] === undefined)
      .forEach(async (uid) => {
        this.photos[uid] = '';
        this.photos[uid] = await this.coreFacade.getCurrentPhoto(uid);
      });
  }

  isAdmin() {
    return this.post['data'].createdBy === this.currentUser.uid;
  }
  async deletePost() {
    const alert = await this.alertController.create({
      header: 'Delete this post?',
      message: 'The post and its group chat will be removed for everyone. This cannot be undone.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive' },
      ],
    });
    await alert.present();
    if ((await alert.onDidDismiss()).role !== 'destructive') {
      return;
    }
    // Stop listening first, so this page does not report its own deletion.
    this.chatSubscription?.unsubscribe();
    const deleted = await this.coreFacade.feedback.run(
      () => this.coreFacade.deletePost(this.post['id'], this.post['data'].chatId),
      { success: 'Post deleted.', failure: 'Could not delete your post.' }
    );
    if (deleted) {
      this.location.back();
    } else {
      this.watchChat();
    }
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
  sendMessage() {
    const text: string = this.chatInput.value;
    if (!text || !text.trim()) {
      return;
    }
    const message = { text, timestamp: Date.now(), senderID: this.currentUser.uid };
    let joining;
    if (!this.userIsParticipent(this.currentUser.uid, this.participants)) {
      joining = {
        uid: this.currentUser.uid,
        photoUrl: this.currentUser.photos || [],
        displayName: this.currentUser.displayName,
        timestamp: Date.now(),
        isAdmin: false
      };
      this.participants = [...this.participants, joining];
    }
    // The message is in the list at once; offline it waits there for the connection.
    this.chatInput.reset();
    this.coreFacade
      .sendPostMessage(this.post['id'], this.post['data'].chatId, message, joining)
      .catch((err) => {
        this.coreFacade.feedback.error(err, 'Message not sent.');
        if (!this.chatInput.value) {
          this.chatInput.setValue(text);
        }
      });
  }

  isMessageFromAdmin(message) {
    return message.senderID == this.post['data'].createdBy;
  }

  getPhoto(userId) {
    if (this.photos[userId]) {
      return this.photos[userId];
    }
    let url = '';
    this.participants.forEach((participant) => {
      if (participant.uid == userId) {
        url = participant.photoUrl.length > 0 ? participant.photoUrl[participant.photoUrl.length - 1] : '';
      }
    });
    return url;
  }

  userIsParticipent(userId, myArray) {
    for (let i = 0; i < myArray.length; i++) {
      if (myArray[i].uid === userId) {
        return true;
      }
    }
  }

  goToProfile(userId){
    this.router.navigate([`/tabs/home-main/home/hobby-room/${this.post['data'].hobbyId}/profile/${userId}`]);
  }

  editPost(){
    this.router.navigate([`/tabs/home-main/home/hobby-room/${this.post['data'].hobbyId}/edit-post`],{ state: this.post });
  }
}
