import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createAtomicPlaces } from '../app/utils/atomic-places.js';

const prop = (key) => `https://atomicdata.dev/properties/${key}`;
const prefix = 'marco-place/v1:';
function fixture() {
  const data = new Map();
  function resource(subject) {
    const props = { ...data.get(subject) };
    return {
      subject,
      get: (name) => props[name],
      set: (name, value) => (props[name] = value),
      save: async () => data.set(subject, props),
      destroy: async () => data.delete(subject),
    };
  }
  function add(subject, title, record, parent = 'places') {
    data.set(subject, {
      [prop('parent')]: parent,
      [prop('isA')]: ['place'],
      [prop('name')]: title,
      [prop('description')]: prefix + JSON.stringify(record),
    });
  }
  const store = {
    getData: async () => ({ table: 'places', rowClass: 'place' }),
    query: async ({ page, pageSize }) =>
      [...data.keys()].slice(page * pageSize, (page + 1) * pageSize),
    getMany: async (subjects) => subjects.map(resource),
    getResource: async (subject) => resource(subject),
    newResource: async ({ parent, isA, propVals }) => {
      data.set('new', {
        ...propVals,
        [prop('parent')]: parent,
        [prop('isA')]: isA,
      });
      return resource('new');
    },
  };
  return { data, add, store };
}

test('loads legacy place title, location, notes, and named collection', async () => {
  const { store, add } = fixture();
  add('legacy', 'Nijmegen', {
    lat: 51.84,
    lon: 5.86,
    notes: 'Good coffee',
    list: 'Cities',
  });
  add('other', 'Private', { lat: 51.84, lon: 5.86 }, 'other app');
  const places = createAtomicPlaces(store);
  const [place] = await places.getPlaces();
  assert.equal(place.title, 'Nijmegen');
  assert.equal(place.description, 'Good coffee');
  assert.equal(place.lat, 51.84);
  assert.equal(
    (await places.lists.getAll()).find((list) => list.title === 'Cities')
      .placeRefs[0].id,
    'legacy',
  );
  assert.equal((await places.getPlaces()).length, 1);
  await assert.rejects(places.remove('other'), /outside/);
});

test('saves place and collection changes under the Atomic table across reopens', async () => {
  const { store, data } = fixture();
  const places = createAtomicPlaces(store);
  const place = await places.store({
    title: 'The park',
    lat: 50,
    lon: 6,
    description: 'Bring lunch',
  });
  await places.lists.addPlace('to-go', place.id);
  const reopened = createAtomicPlaces(store);
  assert.equal((await reopened.lists.getPlaces('to-go'))[0].title, 'The park');
  await reopened.lists.removePlace('to-go', place.id);
  assert.deepEqual(await reopened.lists.getPlaces('to-go'), []);
  const json = JSON.parse(
    data.get(place.id)[prop('description')].slice(prefix.length),
  );
  assert.equal(json.notes, 'Bring lunch');
  await reopened.remove(place.id);
  assert.deepEqual(await reopened.getPlaces(), []);
});
