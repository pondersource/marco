import { LinkTo } from '@ember/routing';
import { npubEncode } from 'applesauce-core/helpers/pointers';
import Icon from './icon';

function profileId(pubkey) {
  return /^[a-f0-9]{64}$/i.test(pubkey) ? npubEncode(pubkey) : null;
}

const Avatar = <template>
  {{#if @src}}
    <img class="sender-avatar" src={{@src}} alt="" loading="lazy" />
  {{else}}
    <span class="sender-avatar-placeholder">
      <Icon @name="user" @size={{16}} @color="#999" />
    </span>
  {{/if}}
</template>;

<template>
  {{#let (profileId @pubkey) as |npub|}}
    {{#if npub}}
      <LinkTo
        @route="profile"
        @model={{npub}}
        class="profile-link"
        aria-label="View {{@name}}’s profile"
      >
        <Avatar @src={{@src}} />
      </LinkTo>
    {{else}}
      <Avatar @src={{@src}} />
    {{/if}}
  {{/let}}
</template>
