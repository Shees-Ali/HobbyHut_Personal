import { Component, Input } from '@angular/core';

/**
 * The Ready Now watch as a picture: it shows what it is given and does nothing when tapped.
 * The size comes from --hh-timer-size, which the page can set on <app-stopwatch>.
 */
@Component({
  selector: 'app-stopwatch',
  templateUrl: './stopwatch.component.html',
  styleUrls: ['./stopwatch.component.scss'],
})
export class StopwatchComponent {
  /** Turns the number white and starts the gold line and the glow. */
  @Input() running = false;
  /** The number, or a short word such as "Send". */
  @Input() value: number | string = 30;
  /** The small text under the number. */
  @Input() unit = '';

  get isWord(): boolean {
    return typeof this.value === 'string';
  }
}
