import Component from '@glimmer/component';
import { service } from '@ember/service';
import { on } from '@ember/modifier';
import { fn } from '@ember/helper';

// Tells the user that a change made here lost from one on another device.
export default class ConflictNotices extends Component {
  @service storage;

  <template>
    <div class="conflict-notices" role="status">
      {{#each this.storage.conflicts key="id" as |conflict|}}
        <div class="conflict-notice">
          <p>{{conflict.message}}</p>
          <div class="conflict-notice-actions">
            <button
              type="button"
              {{on "click" (fn this.storage.restoreMyVersion conflict)}}
            >{{conflict.action}}</button>
            <button
              type="button"
              {{on "click" (fn this.storage.dismissConflict conflict)}}
            >Close</button>
          </div>
        </div>
      {{/each}}
    </div>
  </template>
}
