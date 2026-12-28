import Controller from '@ember/controller';

// `photo` carries the event id of a deep-linked place photo (e.g. from
// `/e/:event_id`) so the place details carousel can focus it. Declared here so
// Ember tracks it as a query parameter; `refreshModel: false` on the route
// keeps the place model from reloading when only the photo changes.
export default class PlaceController extends Controller {
  queryParams = ['photo'];

  photo = null;
}
