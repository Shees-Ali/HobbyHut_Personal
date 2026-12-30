import { ContactState } from 'src/app/core/contact-state';

export interface SearchUser {
  uid: string;
  displayName: string;
  username: string;
  photos?: string[];
  isPrivate: boolean;
  state: ContactState;
}
