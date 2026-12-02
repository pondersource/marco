import Geohash from 'latlon-geohash';

const parent = 'https://atomicdata.dev/properties/parent';
const isA = 'https://atomicdata.dev/properties/isA';
const name = 'https://atomicdata.dev/properties/name';
const description = 'https://atomicdata.dev/properties/description';
const prefix = 'marco-place/v1:';
const pageSize = 100;
const defaults = [
  { id: 'to-go', title: 'Want to go', color: '#2e9e4f' },
  { id: 'to-do', title: 'To do', color: '#2a7fff' },
];

function legacyListId(title) {
  if (typeof title !== 'string' || !title.trim()) return undefined;
  const list = defaults.find(({ id, title: label }) =>
    [id, label.toLowerCase()].includes(title.trim().toLowerCase())
  );
  return list?.id ?? `custom-${encodeURIComponent(title.trim())}`;
}

export function createAtomicPlaces(store) {
  const context = store.getData().then(({ table, rowClass } = {}) => {
    if (!table || !rowClass) throw new Error('Marco needs a places table.');
    return { table, rowClass };
  });

  function decode(row, { table, rowClass }) {
    if (row.error) throw new Error('Atomic could not read a place.');
    const title = row.get(name);
    const data = row.get(description);
    if (
      row.get(parent) !== table ||
      !row.get(isA)?.includes(rowClass) ||
      typeof title !== 'string' ||
      typeof data !== 'string' ||
      !data.startsWith(prefix)
    )
      return undefined;

    let record;
    try {
      record = JSON.parse(data.slice(prefix.length));
    } catch {
      return undefined;
    }
    if (!record || !Number.isFinite(record.lat) || !Number.isFinite(record.lon))
      return undefined;
    const geohash = record.geohash ?? Geohash.encode(record.lat, record.lon, 6);
    const legacy = legacyListId(record.list);
    const listIds = Array.isArray(record.listIds)
      ? record.listIds
      : legacy
        ? [legacy]
        : [];
    return {
      ...record,
      id: row.subject,
      title,
      description: record.description ?? record.notes ?? '',
      tags: record.tags ?? [],
      osmTags: record.osmTags ?? {},
      geohash,
      listIds,
    };
  }

  async function getPlaces(prefixes = null) {
    const scope = await context;
    const result = [];
    for (let page = 0; ; page++) {
      const subjects = await store.query({
        property: parent,
        value: scope.table,
        page,
        pageSize,
      });
      if (!subjects.length) break;
      for (const row of await store.getMany(subjects)) {
        const place = decode(row, scope);
        if (
          place &&
          (!prefixes ||
            prefixes.some((start) => place.geohash.startsWith(start)))
        ) {
          result.push(place);
        }
      }
      if (subjects.length < pageSize) break;
    }
    return result;
  }

  async function save(place) {
    const scope = await context;
    const { id, title } = place;
    const row = id ? await store.getResource(id) : undefined;
    const old = row && decode(row, scope);
    if (row && !old)
      throw new Error('That place is outside these collections.');
    const data = { ...old, ...place };
    delete data.id;
    delete data.title;
    delete data._listIds;
    data.notes = data.description ?? data.notes ?? '';
    data.createdAt ??= new Date().toISOString();
    const propVals = {
      [name]: title,
      [description]: prefix + JSON.stringify(data),
    };
    if (row) {
      for (const [property, value] of Object.entries(propVals))
        row.set(property, value);
      await row.save();
      return decode(row, scope);
    }
    const created = await store.newResource({
      parent: scope.table,
      isA: [scope.rowClass],
      propVals,
    });
    return decode(created, scope);
  }

  async function updateList(listId, id, add) {
    const scope = await context;
    const place = decode(await store.getResource(id), scope);
    if (!place) throw new Error('That place is outside these collections.');
    const listIds = new Set(place.listIds);
    if (add) listIds.add(listId);
    else listIds.delete(listId);
    await save({ ...place, listIds: [...listIds] });
  }

  return {
    getPlaces,
    store: save,
    async remove(id) {
      const row = await store.getResource(id);
      if (!decode(row, await context))
        throw new Error('That place is outside these collections.');
      await row.destroy();
    },
    lists: {
      async initDefaults() {},
      async getAll() {
        const places = await getPlaces();
        const lists = new Map(
          defaults.map((list) => [list.id, { ...list, placeRefs: [] }])
        );
        for (const place of places) {
          for (const id of place.listIds) {
            if (!lists.has(id))
              lists.set(id, { id, title: place.list ?? id, placeRefs: [] });
            lists
              .get(id)
              .placeRefs.push({ id: place.id, geohash: place.geohash });
          }
        }
        return [...lists.values()];
      },
      async getPlaces(listId) {
        return (await getPlaces()).filter((place) =>
          place.listIds.includes(listId)
        );
      },
      addPlace: (listId, id) => updateList(listId, id, true),
      removePlace: (listId, id) => updateList(listId, id, false),
    },
  };
}
