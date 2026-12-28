import Component from '@glimmer/component';
import { LinkTo } from '@ember/routing';
import { npubEncode } from 'applesauce-core/helpers/pointers';
import Icon from './icon';
import UserAvatar from './user-avatar';

export default class ActivitySummaryItem extends Component {
  get npub() {
    return npubEncode(this.args.item.sender.senderPubkey);
  }

  get name() {
    return this.args.item.sender.senderName || `${this.npub.slice(0, 12)}…`;
  }

  get description() {
    const { hiddenPlaceCount: places, hiddenPhotoCount: photos } =
      this.args.item;
    const text = `shared ${photos} more ${photos === 1 ? 'photo' : 'photos'}`;
    return places
      ? `${text} at ${places} ${places === 1 ? 'place' : 'places'}`
      : text;
  }

  <template>
    <li>
      <LinkTo @route="profile" @model={{this.npub}} class="activity-summary">
        <UserAvatar @src={{@item.sender.senderAvatar}} />
        <span><strong>{{this.name}}</strong> {{this.description}}</span>
        <Icon @name="chevron-right" @size={{18}} />
      </LinkTo>
    </li>
  </template>
}
