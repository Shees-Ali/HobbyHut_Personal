import { CoreFacade } from './../core/core.facade';
import { Component, OnInit, Input } from '@angular/core';
import { ActivatedRoute, Params, Router } from '@angular/router';
import { FormBuilder, FormGroup } from '@angular/forms';
import { map, tap } from 'rxjs/operators';
import { AlertController, IonToggle, ModalController } from '@ionic/angular';
import { Observable } from 'rxjs';
import { FromContactsComponent } from '../shared/from-contacts/from-contacts.component';
import { User } from '../core/core.model';
import { openVideoPreview, PreviewVideo } from '../shared/video-preview/video-preview.component';

@Component({
  selector: 'app-settings',
  templateUrl: './settings.page.html',
  styleUrls: ['./settings.page.scss'],
})
export class SettingsPage implements OnInit {
  params: Params;
  user;
  pushNotificationSettings;
  dispplayToggleSection: boolean = false;
  activeSection: 'notifications' | 'account' = 'notifications'; // ← only addition
  @Input() hobbyName: string;
  /** Live, so the privacy switch reflects the saved value. */
  me$: Observable<User>;
  /** True from the moment the privacy switch is flipped until it is saved or cancelled. */
  isSavingPrivacy = false;
  /** "How to use" videos, streamed from Firebase Storage; only the small thumbnails are bundled. */
  readonly guideVideos: PreviewVideo[] = [
    {
      title: 'Gary',
      src: 'https://firebasestorage.googleapis.com/v0/b/hobby-hut-dev.appspot.com/o/setting_videos%2FGary.mp4?alt=media&token=d4380dae-fd45-411a-8002-6c982854b733',
      thumbnail: 'assets/setting_video/garry_thumbnail.jpeg',
    },
    {
      title: 'Barry',
      src: 'https://firebasestorage.googleapis.com/v0/b/hobby-hut-dev.appspot.com/o/setting_videos%2FBarry.mp4?alt=media&token=d372a753-ee0d-43d5-b6f9-5e5c5bb66059',
      thumbnail: 'assets/setting_video/baary_thumnail.jpeg',
    },
    {
      title: 'Jane',
      src: 'https://firebasestorage.googleapis.com/v0/b/hobby-hut-dev.appspot.com/o/setting_videos%2FJane_01.mp4?alt=media&token=97c06bbb-9250-4292-a25d-4185b6b58862',
      thumbnail: 'assets/setting_video/jane_thumbnail.jpeg',
    },
    {
      title: 'Jenny',
      src: 'https://firebasestorage.googleapis.com/v0/b/hobby-hut-dev.appspot.com/o/setting_videos%2FJenny.mp4?alt=media&token=567b10f1-4d15-46b5-b8e0-566439129f3b',
      thumbnail: 'assets/setting_video/jenny_thumbnail.jpeg',
    },
  ];
  /** Length of each guide video as "m:ss", keyed by `src`; filled in once its metadata loads. */
  durations: Record<string, string> = {};

  constructor(
    private route: ActivatedRoute,
    private coreFacade: CoreFacade,
    private router: Router,
    public alertController: AlertController,
    private modalController: ModalController
  ) {}

  get skillMeta() {
    return this.user.hobbies.find((hobby) => hobby.name === this.hobbyName).meta;
  }

  async deleteAccount() {
    const deleted = await this.coreFacade.feedback.run(() => this.coreFacade.deleteAccount(), {
      loading: 'Deleting your account',
      success: 'Your account has been deleted.',
      failure: 'Could not delete your account.',
    });
    if (deleted) {
      this.router.navigate(['sign-in'], { replaceUrl: true });
    }
  }

  ngOnInit() {
    this.params = this.route.snapshot.params;
    this.me$ = this.coreFacade.user$;
    this.getCurrentUser();
    this.loadVideoDurations();
  }

  /** Reads only each video's header, so the cards can show its length without downloading it. */
  private loadVideoDurations() {
    for (const video of this.guideVideos) {
      const probe = document.createElement('video');
      probe.preload = 'metadata';
      probe.onloadedmetadata = () => {
        const seconds = Math.round(probe.duration);
        if (isFinite(seconds)) {
          const rest = (seconds % 60).toString().padStart(2, '0');
          this.durations = { ...this.durations, [video.src]: `${Math.floor(seconds / 60)}:${rest}` };
        }
        probe.removeAttribute('src');
        probe.load();
      };
      probe.src = video.src;
    }
  }

  /** The switch only stays flipped once the user has confirmed and the change is saved. */
  async onPrivacyToggle(toggle: IonToggle, user: User) {
    const current = user.isPrivate === true;
    const wanted = toggle.checked;
    // Also fires when the switch is set from code, including the reset below.
    if (wanted === current || this.isSavingPrivacy) {
      return;
    }
    this.isSavingPrivacy = true;
    toggle.checked = current;
    try {
      if (await this.confirmPrivacyChange(wanted)) {
        await this.coreFacade.feedback.run(() => this.coreFacade.setProfilePrivacy(wanted), {
          failure: 'Could not change your privacy setting.',
        });
      }
    } finally {
      this.isSavingPrivacy = false;
    }
  }

  private async confirmPrivacyChange(makePrivate: boolean): Promise<boolean> {
    const alert = await this.alertController.create({
      header: makePrivate ? 'Make your profile private?' : 'Make your profile public?',
      message: makePrivate
        ? 'Only friends will see you in hobby rooms, "Anyone ready" and contacts. Others can ' +
          'find you only by your exact username, and you approve every request. You will ' +
          'also only see your contacts.'
        : 'Anyone using the app will be able to find and view you.',
      buttons: [
        { text: makePrivate ? 'Keep public' : 'Stay private', role: 'cancel' },
        { text: makePrivate ? 'Make private' : 'Make public', role: 'confirm' },
      ],
    });
    await alert.present();
    const { role } = await alert.onDidDismiss();
    return role === 'confirm';
  }

  ionViewWillEnter() {
    this.coreFacade.updateLastLoginTime();
    // The Top 5 toggle can also be changed on the Contacts page.
    this.getCurrentUser();
  }

  async presentAlertMultipleButtons() {
    const alert = await this.alertController.create({
      cssClass: 'deleteAccount',
      header: 'Delete Account',
      subHeader: 'Are you sure want to delete your account?',
      buttons: [
        { text: 'No', role: 'cancel', cssClass: 'secondary' },
        { text: 'Yes', handler: () => { this.deleteAccount(); } },
      ],
    });
    await alert.present();
  }

  async getCurrentUser() {
    this.user = await this.coreFacade.getCurrentUser();
    if (this.user && this.user.pushNotificationSettings) {
      this.pushNotificationSettings = {
        messagesReceived: this.user.pushNotificationSettings.messagesReceived,
        messagesRequested: this.user.pushNotificationSettings.messagesRequested,
        groupMessage: this.user.pushNotificationSettings.groupMessage,
        timerFromTop20Contacts: this.user.pushNotificationSettings.timerFromTop20Contacts,
        timerToTop5Contacts: this.user.pushNotificationSettings.timerToTop5Contacts,
        proGameRequest: this.user.pushNotificationSettings.proGameRequest,
        recordBookPublic: this.user.pushNotificationSettings.recordBookPublic,
      };
    } else {
      this.pushNotificationSettings = {
        messagesReceived: true,
        messagesRequested: true,
        groupMessage: true,
        timerFromTop20Contacts: true,
        timerToTop5Contacts: true,
        proGameRequest: true,
        recordBookPublic: true,
      };
    }
    this.dispplayToggleSection = true;
  }

  onClick() {}

  playGuideVideo(video: PreviewVideo) {
    openVideoPreview(this.modalController, video);
  }

  async displayFromContacts() {
    const modal = await this.modalController.create({
      component: FromContactsComponent,
    });
    await modal.present();
  }

  updateUserSettingsForMessageReceived($event) {
    this.pushNotificationSettings.messagesReceived = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  updateUserSettingsForMessageRequested($event) {
    this.pushNotificationSettings.messagesRequested = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  updateUserSettingsForTimerFromTop20Contacts($event) {
    this.pushNotificationSettings.timerFromTop20Contacts = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  updateUserSettingsForTimerToTop5Contacts($event) {
    this.pushNotificationSettings.timerToTop5Contacts = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  updateUserSettingsForProGameRequest($event) {
    this.pushNotificationSettings.proGameRequest = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  updateUserpushNotificationSettings() {
    this.coreFacade.updateUserpushNotificationSettings(this.pushNotificationSettings);
  }

  updateUserSettingsForGroupMessage($event) {
    this.pushNotificationSettings.groupMessage = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  updateUserSettingsForMakeBookRecordPublic($event) {
    this.pushNotificationSettings.recordBookPublic = $event.detail.checked;
    this.updateUserpushNotificationSettings();
  }

  async signOut() {
    const signedOut = await this.coreFacade.feedback.run(() => this.coreFacade.signOut(), {
      failure: 'Could not sign out.',
    });
    if (signedOut) {
      this.coreFacade.currentSelectedhobby = null;
      this.router.navigate(['sign-in'], {
        replaceUrl: true,
        state: { goToPage: 'sign-in' },
      });
    }
  }
}