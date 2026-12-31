import { CommonModule } from '@angular/common';
import { NgModule } from '@angular/core';
import { StopwatchComponent } from './stopwatch.component';

@NgModule({
  declarations: [StopwatchComponent],
  imports: [CommonModule],
  exports: [StopwatchComponent],
})
export class StopwatchModule {}
