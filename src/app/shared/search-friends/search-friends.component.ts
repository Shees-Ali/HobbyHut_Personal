import { Component, OnInit } from '@angular/core';
import { ModalController } from '@ionic/angular';
import { CoreFacade } from 'src/app/core/core.facade';
import { SearchUser } from './models/SearchUser';

@Component({
  selector: 'app-search-friends',
  templateUrl: './search-friends.component.html',
  styleUrls: ['./search-friends.component.scss'],
})
export class SearchFriendsComponent implements OnInit {
  searchQuery: string = '';
  searchResults: SearchUser[] = [];
  isSearching: boolean = false;
  /** The user whose button was tapped, while it is being saved. */
  addingUid: string | null = null;

  constructor(private modalCtrl: ModalController, private coreFacade: CoreFacade) {}

  ngOnInit() {}

  dismiss() {
    this.modalCtrl.dismiss();
  }

  async onSearchChange(event: any) {
    this.searchQuery = event.detail.value;

    if (!this.searchQuery || this.searchQuery.trim().length === 0) {
      this.searchResults = [];
      this.isSearching = false;
      return;
    }

    this.isSearching = true;
    try {
      // Search Firestore for the users
      this.searchResults = await this.coreFacade.searchUsersByUsername(this.searchQuery.trim());

    } catch (error) {
      console.error('Error searching users:', error);
      this.searchResults = [];
    }
    this.isSearching = false;
  }

  /** Adds a public user, asks a private one, or accepts the request they already sent. */
  async addAsFriend(user: SearchUser) {
    if (this.addingUid) {
      return;
    }
    this.addingUid = user.uid;
    this.coreFacade.messageUserId = null;
    let result: 'added' | 'requested';
    const done = await this.coreFacade.feedback.run(
      async () => (result = await this.coreFacade.addFriend(user.uid)),
      { failure: 'Could not add this friend.' },
    );
    this.addingUid = null;
    if (done) {
      user.state = result === 'added' ? 'friends' : 'requested';
      this.coreFacade.feedback.toast(
        result === 'added' ? 'Added as friend successfully 🙂' : 'Friend request sent',
      );
    }
  }
}
