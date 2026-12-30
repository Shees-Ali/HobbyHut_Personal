import { AfterViewInit, Component, ElementRef, Input, OnDestroy, ViewChild } from '@angular/core';
import { ModalController } from '@ionic/angular';

/** A video that the app shows as a thumbnail and plays in a small in-app window. */
export interface PreviewVideo {
  title: string;
  /** Video URL: an asset path for now, a Firebase Storage URL later. */
  src: string;
  thumbnail: string;
}

/** Set while a preview is opening or open, so a double tap cannot stack two playing windows. */
let previewOpen = false;

/** Opens `video` in a small window over the current page, like a chat app's video preview. */
export async function openVideoPreview(
  modalController: ModalController,
  video: PreviewVideo,
): Promise<void> {
  if (previewOpen) {
    return;
  }
  previewOpen = true;
  try {
    const modal = await modalController.create({
      component: VideoPreviewComponent,
      componentProps: { video },
      cssClass: 'videoPreviewModal',
    });
    modal.onWillDismiss().then(() => (previewOpen = false));
    await modal.present();
  } catch (error) {
    previewOpen = false;
    throw error;
  }
}

@Component({
  selector: 'app-video-preview',
  templateUrl: './video-preview.component.html',
  styleUrls: ['./video-preview.component.scss'],
})
export class VideoPreviewComponent implements AfterViewInit, OnDestroy {
  @Input() video: PreviewVideo;
  @ViewChild('player', { static: true }) player: ElementRef<HTMLVideoElement>;
  private stopped = false;

  constructor(private modalController: ModalController) {}

  ngAfterViewInit() {
    // Autoplay can be refused (no user gesture, low power mode); the controls still let them start it.
    this.player.nativeElement
      .play()
      .then(() => {
        // Closed while autoplay was still starting: don't let it start playing afterwards.
        if (this.stopped) {
          this.stop();
        }
      })
      .catch(() => {});
  }

  /** Runs however the window was closed (button, backdrop, back button, Escape). */
  ngOnDestroy() {
    this.stop();
  }

  /** Pauses and unloads the video, so no sound can carry on after the window is gone. */
  private stop() {
    this.stopped = true;
    const player = this.player?.nativeElement;
    if (!player) {
      return;
    }
    player.pause();
    player.removeAttribute('src');
    player.load();
  }

  /** Taps on the dimmed area around the window close it; taps on the window itself do not. */
  onBackdropClick(event: MouseEvent) {
    if (event.target === event.currentTarget) {
      this.close();
    }
  }

  close() {
    this.stop();
    this.modalController.dismiss();
  }
}
