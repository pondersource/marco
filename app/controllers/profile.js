import { action } from '@ember/object';
import { tracked } from '@glimmer/tracking';
import ContributionsController from './contributions';

export default class ProfileController extends ContributionsController {
  @tracked metadata = null;

  get profile() {
    return {
      title:
        this.metadata?.display_name ||
        this.metadata?.name ||
        `${this.model.npub.slice(0, 12)}…`,
      avatar: this.metadata?.picture,
    };
  }

  get scrollKey() {
    return `profile:${this.model.pubkey}`;
  }

  get returnRoute() {
    return { name: 'profile', model: this.model.npub };
  }

  @action
  backToActivity() {
    this.router.transitionTo('activity');
  }
}
