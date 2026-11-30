import Component from '@glimmer/component';
import { action } from '@ember/object';
import { service } from '@ember/service';
import DrawerHeader from '#components/drawer-header';
import AppMenuSettingsMapUi from './settings/map-ui';
import AppMenuSettingsApis from './settings/apis';
import AppMenuSettingsNostr from './settings/nostr';
import AppMenuSettingsExperimental from './settings/experimental';

export default class AppMenuSettings extends Component {
  @service settings;

  @action
  updateSetting(key, event) {
    let value = event.target.value;
    if (value === 'true') value = true;
    if (value === 'false') value = false;

    this.settings.update(key, value);
  }

  <template>
    <DrawerHeader @title="Settings" @onBack={{@onBack}} @onClose={{@onClose}} />

    <div class="sidebar-content">
      <section class="settings-section">
        <AppMenuSettingsMapUi @onChange={{this.updateSetting}} />
        <AppMenuSettingsApis @onChange={{this.updateSetting}} />
        <AppMenuSettingsNostr @onChange={{this.updateSetting}} />
        <AppMenuSettingsExperimental @onChange={{this.updateSetting}} />
      </section>
    </div>
  </template>
}
