import Route from '@ember/routing/route';
import { service } from '@ember/service';
import { decodeProfilePointer } from 'applesauce-core/helpers/pointers';
import { ProfileModel } from 'applesauce-core/models/profile';

export default class ProfileRoute extends Route {
  @service contributions;
  @service mapUi;
  @service nostrData;
  @service router;
  @service toast;

  model({ npub }, transition) {
    const pointer = /^npub1/i.test(npub) && decodeProfilePointer(npub);
    if (!pointer) return null;

    const from = transition.from?.name;
    const fromActivity =
      from === 'activity' ||
      (from === 'place' &&
        this.mapUi.returnToRoute?.model === npub &&
        this.mapUi.profileFromActivity);
    return { npub, pubkey: pointer.pubkey, fromActivity };
  }

  redirect(model) {
    if (!model) {
      this.toast.show('Invalid Nostr profile link.');
      this.router.replaceWith('index');
    }
  }

  setupController(controller, model) {
    super.setupController(controller, model);
    this.mapUi.showSidebar();
    this.mapUi.profileFromActivity = model.fromActivity;
    this.profileSub?.unsubscribe();
    controller.metadata = null;
    this.profileSub = this.nostrData.store
      .model(ProfileModel, model.pubkey)
      .subscribe((metadata) => {
        controller.metadata = metadata;
      });
    controller.loadContributionsTask.perform(model.pubkey);
  }

  deactivate() {
    this.profileSub?.unsubscribe();
    this.contributions.stop();
  }
}
