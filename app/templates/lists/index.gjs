import Component from '@glimmer/component';
import { service } from '@ember/service';
import ListsIndexSheet from '#components/lists-index-sheet';

export default class ListsIndexTemplate extends Component {
  @service mapUi;

  <template>
    {{#if this.mapUi.isSidebarVisible}}
      <ListsIndexSheet />
    {{/if}}
  </template>
}
