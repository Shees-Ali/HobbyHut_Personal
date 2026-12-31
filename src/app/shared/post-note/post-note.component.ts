import { AfterViewChecked, Component, ElementRef, HostBinding, Input, ViewChild } from '@angular/core';
import * as moment from 'moment';
import { SkillLevel } from '../../core/core.model';

/**
 * A noticeboard post drawn as a sticky note.
 * - board: on the noticeboard, with the start of the description
 * - full: above the group chat, with the whole description
 * - compact: above the group chat while typing
 */
@Component({
  selector: 'app-post-note',
  templateUrl: './post-note.component.html',
  styleUrls: ['./post-note.component.scss'],
})
export class PostNoteComponent implements AfterViewChecked {
  /** The `data` of a post. */
  @Input() post: any;
  @Input() photo = '';
  @Input() variant: 'board' | 'full' | 'compact' = 'board';
  /** Picks the paper colour and the tilt. */
  @Input() index = 1;

  @ViewChild('text') private text?: ElementRef<HTMLElement>;

  @HostBinding('class') get hostClass(): string {
    const number = Math.abs(this.index || 0) % 4;
    return `${this.variant} paper-${number}`;
  }

  get month(): string {
    return moment(this.post.startDate).format('MMM');
  }

  get date(): string {
    return moment(this.post.startDate).format('DD');
  }

  get day(): string {
    return moment(this.post.startDate).format(this.variant === 'full' ? 'dddd' : 'ddd');
  }

  get startTime(): string {
    return moment(this.post.startTime).format('LT');
  }

  /** "9:00 – 10:00 AM", "9:00 AM – 1:00 PM" or, over several days, "9:00 AM – Tue 1:00 PM". */
  get timeRange(): string {
    const start = moment(this.post.startTime);
    const end = moment(this.post.endTime);
    if (!moment(this.post.startDate).isSame(this.post.endDate, 'day')) {
      return `${start.format('LT')} – ${moment(this.post.endDate).format('ddd')} ${end.format('LT')}`;
    }
    const sameHalf = start.format('A') === end.format('A');
    return `${start.format(sameHalf ? 'h:mm' : 'LT')} – ${end.format('LT')}`;
  }

  get skillIcon(): string {
    switch (this.post.userSkill) {
      case SkillLevel.BEGINNER:
        return 'assets/icon/icon-beginner.png';
      case SkillLevel.INTERMEDIATE:
        return 'assets/icon/icon-intermediate.png';
      case SkillLevel.ADVANCED:
        return 'assets/icon/icon-advanced.png';
      default:
        return 'assets/icon/icon-pro.png';
    }
  }

  ngAfterViewChecked() {
    this.markMoreText();
  }

  /** Fades the last line while there is more to scroll to. */
  markMoreText() {
    const el = this.text?.nativeElement;
    if (el) {
      el.classList.toggle('more', el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    }
  }
}
