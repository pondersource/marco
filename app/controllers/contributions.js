import Controller from '@ember/controller';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';

export default class ContributionsController extends Controller {
  @service router;
  @service mapUi;
  @service nostrAuth;
  @service contributions;

  get scrollKey() {
    return 'contributions';
  }

  get returnRoute() {
    return { name: 'contributions' };
  }

  loadContributionsTask = task({ restartable: true }, async (pubkey) => {
    if (!pubkey) return;
    await this.contributions.load(pubkey);
  });

  get scrollTop() {
    return this.mapUi.getScrollPosition(this.scrollKey);
  }

  get items() {
    return this.contributions.items;
  }

  get isConnected() {
    return this.nostrAuth.isConnected;
  }

  @action
  selectContribution(item) {
    if (!item) return;

    const sidebarContent = document.querySelector(
      '.sheet-top .sidebar-content'
    );
    if (sidebarContent) {
      this.mapUi.saveScrollPosition(this.scrollKey, sidebarContent.scrollTop);
    }

    this.mapUi.returnToRoute = this.returnRoute;
    this.mapUi.showSidebar();
    this.mapUi.preventNextZoom = true;

    this.router.transitionTo(`/place/${item.placeIdentifier}`);
  }

  @action
  onNostrConnected() {
    this.loadContributionsTask.perform(this.nostrAuth.pubkey);
  }

  @action
  backToMenu() {
    this.router.transitionTo('menu');
  }

  @action
  close() {
    this.router.transitionTo('index');
  }
}
