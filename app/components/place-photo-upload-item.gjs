import Component from '@glimmer/component';
import { tracked } from '@glimmer/tracking';
import { service } from '@ember/service';
import { action } from '@ember/object';
import { task } from 'ember-concurrency';
import Icon from '#components/icon';
import { on } from '@ember/modifier';
import { fn } from '@ember/helper';
import { isMobile } from '../utils/device';
import Blurhash from './blurhash';

const MAX_IMAGE_DIMENSION = 1920;
const IMAGE_QUALITY = 0.85;
const MAX_THUMBNAIL_DIMENSION = 350;
const THUMBNAIL_QUALITY = 0.9;

export default class PlacePhotoUploadItem extends Component {
  @service blossom;
  @service imageProcessor;
  @service toast;

  @tracked thumbnailUrl = '';
  @tracked blurhash = '';
  @tracked error = '';
  @tracked statusText = '';

  constructor() {
    super(...arguments);
    if (this.args.file) {
      this.thumbnailUrl = URL.createObjectURL(this.args.file);
      this.uploadTask.perform(this.args.file);
    }
  }

  willDestroy() {
    super.willDestroy(...arguments);
    if (this.thumbnailUrl) {
      URL.revokeObjectURL(this.thumbnailUrl);
    }
  }

  @action
  showErrorToast() {
    if (this.error) {
      this.toast.show(this.error);
    }
  }

  // Swap the preview from the raw (multi-megapixel) file URL to the small
  // processed thumbnail, so the browser can release the decoded original.
  updateThumbnailPreview(blob) {
    if (this.thumbnailUrl) {
      URL.revokeObjectURL(this.thumbnailUrl);
    }
    this.thumbnailUrl = URL.createObjectURL(blob);
  }

  uploadTask = task(async (file) => {
    this.error = '';
    this.statusText = 'Processing';
    try {
      // 1. Process main image, thumbnail and blurhash in a single worker pass.
      const { mainBlob, mainDim, thumbBlob, blurhash } =
        await this.imageProcessor.processPhoto(file, {
          maxDimension: MAX_IMAGE_DIMENSION,
          quality: IMAGE_QUALITY,
          thumbMaxDimension: MAX_THUMBNAIL_DIMENSION,
          thumbQuality: THUMBNAIL_QUALITY,
          computeBlurhash: true,
        });

      this.blurhash = blurhash;
      this.updateThumbnailPreview(thumbBlob);

      // 2. Upload main image
      // 3. Upload thumbnail
      let mainResult, thumbResult;
      const isMobileDevice = isMobile();

      const mainProgress = (status) => {
        if (status === 'signing') this.statusText = 'Signing photo upload';
        if (status === 'uploading') this.statusText = 'Uploading photo';
      };

      const thumbProgress = (status) => {
        if (status === 'signing') this.statusText = 'Signing thumbnail upload';
        if (status === 'uploading') this.statusText = 'Uploading thumbnail';
      };

      if (isMobileDevice) {
        // Mobile: sequential uploads to preserve bandwidth and memory
        mainResult = await this.blossom.upload(mainBlob, {
          sequential: true,
          onProgress: mainProgress,
        });
        thumbResult = await this.blossom.upload(thumbBlob, {
          sequential: true,
          onProgress: thumbProgress,
        });
      } else {
        // Desktop: concurrent uploads
        const mainUploadPromise = this.blossom.upload(mainBlob, {
          onProgress: mainProgress,
        });
        const thumbUploadPromise = this.blossom.upload(thumbBlob, {
          onProgress: thumbProgress,
        });

        [mainResult, thumbResult] = await Promise.all([
          mainUploadPromise,
          thumbUploadPromise,
        ]);
      }

      if (this.args.onSuccess) {
        this.args.onSuccess({
          file,
          url: mainResult.url,
          fallbackUrls: mainResult.fallbackUrls,
          thumbUrl: thumbResult.url,
          blurhash,
          type: 'image/jpeg',
          dim: mainDim,
          hash: mainResult.hash,
          thumbHash: thumbResult.hash,
        });
      }
    } catch (e) {
      this.error = e.message;
    }
  });

  <template>
    <div
      class="photo-upload-item
        {{if this.uploadTask.isRunning 'is-uploading'}}
        {{if this.error 'has-error'}}"
    >
      {{#if this.blurhash}}
        <Blurhash @hash={{this.blurhash}} class="place-header-photo-blur" />
      {{/if}}
      <img src={{this.thumbnailUrl}} alt="thumbnail" decoding="async" />

      {{#if this.uploadTask.isRunning}}
        <div class="overlay">
          <Icon
            @name="loading-ring"
            @size={{24}}
            @color="white"
            class="spin-animation"
          />
          {{#if this.statusText}}
            <span class="upload-status-text">{{this.statusText}}</span>
          {{/if}}
        </div>
      {{/if}}

      {{#if this.error}}
        <button
          type="button"
          class="overlay error-overlay"
          title={{this.error}}
          {{on "click" this.showErrorToast}}
        >
          <Icon @name="alert-circle" @size={{24}} @color="white" />
        </button>
      {{/if}}

      <button
        type="button"
        class="btn-remove-photo"
        title="Remove photo"
        {{on "click" (fn @onRemove @file)}}
      >
        <Icon @name="x" @size={{16}} @color="white" />
      </button>
    </div>
  </template>
}
