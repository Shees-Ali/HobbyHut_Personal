import { Component } from '@angular/core';
import { LEGAL_LINKS } from '../../core/legal-links';

/** Links to the Terms and the Privacy Policy. Shows only those that have an address. */
@Component({
  selector: 'app-legal-links',
  templateUrl: './legal-links.component.html',
  styleUrls: ['./legal-links.component.scss'],
})
export class LegalLinksComponent {
  readonly links = [
    { label: 'Terms of Service', url: LEGAL_LINKS.termsUrl },
    { label: 'Privacy Policy', url: LEGAL_LINKS.privacyPolicyUrl },
  ].filter((link) => !!link.url);
}
