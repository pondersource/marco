import { on } from '@ember/modifier';
import { fn } from '@ember/helper';
import { htmlSafe } from '@ember/template';
import Icon from '#components/icon';
import DrawerHeader from '#components/drawer-header';
import iconRounded from '../../icons/icon-rounded.svg?raw';

<template>
  <DrawerHeader
    @logo={{htmlSafe iconRounded}}
    @title="Marco"
    @onClose={{@onClose}}
  />

  <div class="sidebar-content">
    <ul class="app-menu">
      <li>
        <button type="button" {{on "click" @onSavedPlaces}}>
          <Icon @name="bookmark" @size={{20}} />
          <span>Saved Places</span>
        </button>
      </li>
      <li>
        <button type="button" {{on "click" @onActivity}}>
          <Icon @name="activity" @size={{20}} />
          <span>Activity</span>
        </button>
      </li>
      <li>
        <button type="button" {{on "click" @onContributions}}>
          <Icon @name="user-check" @size={{20}} />
          <span>My Contributions</span>
        </button>
      </li>
      <li>
        <button type="button" {{on "click" (fn @onNavigate "settings")}}>
          <Icon @name="settings" @size={{20}} />
          <span>Settings</span>
        </button>
      </li>
      <li>
        <button type="button" {{on "click" (fn @onNavigate "about")}}>
          <Icon @name="info" @size={{20}} />
          <span>About</span>
        </button>
      </li>
    </ul>
  </div>
</template>
