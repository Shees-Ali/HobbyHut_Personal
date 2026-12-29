import { Component, HostListener, Input } from '@angular/core';

/** Above a message box: says that there is no connection and what happens to messages. */
@Component({
  selector: 'app-send-status',
  templateUrl: './send-status.component.html',
  styleUrls: ['./send-status.component.scss'],
})
export class SendStatusComponent {
  /** Messages that have not reached the server yet. */
  @Input() waiting = 0;
  isOffline = navigator.onLine === false;

  @HostListener('window:online')
  @HostListener('window:offline')
  onConnectionChange() {
    this.isOffline = navigator.onLine === false;
  }
}
