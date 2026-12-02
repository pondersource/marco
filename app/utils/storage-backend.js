import RemoteStorage from 'remotestoragejs';
import { withChanges } from '@pondersource/rs-apps';
import Places from '@remotestorage/module-places';
import Widget from 'remotestorage-widget';
import storageApiKeys from '../config/storage-providers';
import { configureProviderRedirects } from './provider-redirects';

export function createRemoteStorage() {
  const sdk = new URL('atomic-sdk/index.mjs', document.baseURI);
  RemoteStorage.Atomic.loadSDK = () => import(/* @vite-ignore */ sdk.href);
  const rs = new RemoteStorage({
    modules: [withChanges(Places, 'onChange', '')],
  });
  rs.setApiKeys(storageApiKeys);
  configureProviderRedirects(rs);
  rs.access.claim('places', 'rw');
  rs.caching.enable('/places/');
  window.remoteStorage = rs;
  return rs;
}

export function createStorageWidget(rs) {
  return new Widget(rs, {
    solidProviders: { allowAnyProvider: true },
    leaveOpen: true,
    skipInitial: true,
  });
}
