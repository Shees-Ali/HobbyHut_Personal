import { NgModule } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';

import { IonicModule } from '@ionic/angular';

import { PostChatPageRoutingModule } from './post-chat-routing.module';

import { PostChatPage } from './post-chat.page';
import { SharedModule } from '../shared/shared.module';

@NgModule({
  imports: [
    CommonModule,
    FormsModule,
    IonicModule,
    PostChatPageRoutingModule,
    ReactiveFormsModule,
    SharedModule,
  ],
  declarations: [PostChatPage]
})
export class PostChatPageModule {}
