/**
 * thinggeekSearch.test.js — the deterministic search box (no AI).
 *
 * Every q token (type:, tag:, in:, before:, after:, expiring:, due:,
 * missing:, has:), free text (AND of words over name, notes, tags and
 * attribute values — identifiers included), tagMatch, the structured
 * ThingFilterInput fields, and the rule that tokens AND with structured
 * fields. See graphql/thinggeek/filters.js for the grammar.
 *
 * Containment: in: names any ancestor — a location, or a container like the
 * boat — and matches everything inside it at any depth; locations themselves
 * are never results unless `kinds` (or a location type) asks for them.
 */
import {
  startHarness,
  stopHarness,
  cleanAll,
  errorCode,
  starterTypes,
  createThing,
  createLocation,
  insertFile,
  attach,
  names,
  dayFromToday,
  THINGS,
} from './thinggeekHarness.js';

beforeAll(startHarness, 60000);
afterAll(async () => {
  await cleanAll();
  await stopHarness();
});

let types;
let places;

/**
 *  name          type         inside                tags             acquired     value  dates           notes / attrs
 *  Wendy         boat         Boathouse             fishing, boat    2019-06-15   20000  reg +20d        "the family boat"; Lund, hull LUND1234
 *  Fish finder   electronics  Boathouse>Wendy       fishing          2023-07-02   —      —               Garmin Striker 4, serial GRM-998; overview photo
 *  Glock 19      firearm      House>Garage>Shelf 2  range            2020-01-10   500    warranty -5d    serial ABC123; id-plate photo, receipt doc
 *  Drill         tool         House>Garage          Power            2023-06-10   —      maint +80d      DeWalt, Battery
 *  Toaster       appliance    House>Kitchen         —                —            —      —               "Breville 4-slice"
 *
 * House, Garage, Shelf 2, Kitchen and Boathouse are Location things.
 */
beforeAll(async () => {
  await cleanAll();
  types = await starterTypes();
  const house = await createLocation('House');
  const garage = await createLocation('Garage', house.id);
  const shelf = await createLocation('Shelf 2', garage.id);
  const kitchen = await createLocation('Kitchen', house.id);
  const boathouse = await createLocation('Boathouse');
  places = { house, garage, shelf, kitchen, boathouse };

  const wendy = await createThing({
    name: 'Wendy',
    typeId: types.boat.id,
    parentId: boathouse.id,
    tags: ['fishing', 'boat'],
    acquired: { date: '2019-06-15' },
    value: { amount: 20000 },
    dates: [{ kind: 'registration', date: dayFromToday(20) }],
    notes: 'the family boat',
    attributes: { manufacturer: 'Lund', hullNumber: 'LUND1234' },
  });
  const finder = await createThing({
    name: 'Fish finder',
    typeId: types.electronics.id,
    parentId: wendy.id,
    tags: ['fishing'],
    acquired: { date: '2023-07-02' },
    attributes: { brand: 'Garmin', model: 'Striker 4', serial: 'GRM-998' },
  });
  await attach(finder.id, { photos: [{ fileId: (await insertFile())._id, role: 'overview' }] });
  const glock = await createThing({
    name: 'Glock 19',
    typeId: types.firearm.id,
    parentId: shelf.id,
    tags: ['range'],
    acquired: { date: '2020-01-10' },
    value: { amount: 500 },
    dates: [{ kind: 'warranty', date: dayFromToday(-5) }],
    attributes: { serial: 'ABC123', kind: 'Handgun' },
  });
  await attach(glock.id, {
    photos: [{ fileId: (await insertFile())._id, role: 'id-plate' }],
    documents: [{ fileId: (await insertFile({ kind: 'document' }))._id, role: 'receipt' }],
  });
  await createThing({
    name: 'Drill',
    typeId: types.tool.id,
    parentId: garage.id,
    tags: ['Power'],
    acquired: { date: '2023-06-10' },
    dates: [{ kind: 'maintenance', date: dayFromToday(80) }],
    attributes: { brand: 'DeWalt', power: 'Battery' },
  });
  await createThing({ name: 'Toaster', typeId: types.appliance.id, parentId: kitchen.id, notes: 'Breville 4-slice' });
}, 60000);

const q = (text, extra = {}) => names({ q: text, ...extra });

describe('tokens', () => {
  test('type: by key or name, case-insensitive; repeated = any; unknown = nothing', async () => {
    expect(await q('type:boat')).toEqual(['Wendy']);
    expect(await q('type:Firearm')).toEqual(['Glock 19']);
    expect(await q('type:boat type:firearm')).toEqual(['Glock 19', 'Wendy']);
    expect(await q('type:spaceship')).toEqual([]);
  });

  test('tag: case-insensitive exact; tagMatch any|all', async () => {
    expect(await q('tag:fishing')).toEqual(['Fish finder', 'Wendy']);
    expect(await q('tag:POWER')).toEqual(['Drill']);
    expect(await q('tag:fish')).toEqual([]);
    expect(await q('tag:fishing tag:boat')).toEqual(['Fish finder', 'Wendy']);
    expect(await q('tag:fishing tag:boat', { tagMatch: 'all' })).toEqual(['Wendy']);
  });

  test('tag: reads its value in the suite tag standard (kebab-case)', async () => {
    expect(await q('tag:Fishing_')).toEqual(['Fish finder', 'Wendy']);
    expect(await q('tag:#fishing')).toEqual(['Fish finder', 'Wendy']);
    expect(await names({ tags: ['Fishing'] })).toEqual(['Fish finder', 'Wendy']);
  });

  test('in: name, name path (suffix), quoted, or id — descendants included', async () => {
    expect(await q('in:garage')).toEqual(['Drill', 'Glock 19']);
    expect(await q('in:"shelf 2"')).toEqual(['Glock 19']);
    expect(await q('in:house')).toEqual(['Drill', 'Glock 19', 'Toaster']);
    expect(await q('in:house/garage')).toEqual(['Drill', 'Glock 19']);
    expect(await q('in:"House > Kitchen"')).toEqual(['Toaster']);
    expect(await q(`in:${places.garage.id}`)).toEqual(['Drill', 'Glock 19']);
    expect(await q('in:kitchen/garage')).toEqual([]);
    expect(await q('in:attic')).toEqual([]);
  });

  test('in: a container (the boat) matches what is inside it, not the boat; through it from the location above', async () => {
    expect(await q('in:wendy')).toEqual(['Fish finder']);
    expect(await q('in:boathouse/wendy')).toEqual(['Fish finder']);
    expect(await q('in:boathouse')).toEqual(['Fish finder', 'Wendy']);
    // Search input is data, never a pattern.
    expect(await q('in:"(a+)+"')).toEqual([]);
    expect(await q('in:.*')).toEqual([]);
  });

  test('before: / after: are strict, over the whole period', async () => {
    expect(await q('before:2020')).toEqual(['Wendy']);
    expect(await q('after:2023-06')).toEqual(['Fish finder']);
    expect(await q('after:2023')).toEqual([]);
    expect(await q('before:2023-06-10')).toEqual(['Glock 19', 'Wendy']);
    expect(await q('before:2023-06-11')).toEqual(['Drill', 'Glock 19', 'Wendy']);
    expect(await q('after:2019-06-15')).toEqual(['Drill', 'Fish finder', 'Glock 19']);
    expect(await q('after:2019 before:2023')).toEqual(['Glock 19']);
    // A bad period is just text (matches nothing here).
    expect(await q('before:2023-13')).toEqual([]);
  });

  test('due: / expiring: — within N days, overdue included', async () => {
    expect(await q('due:30d')).toEqual(['Glock 19', 'Wendy']);
    expect(await q('expiring:90d')).toEqual(['Drill', 'Glock 19', 'Wendy']);
    expect(await q('due:0d')).toEqual(['Glock 19']);
    expect(await q('expiring:19')).toEqual(['Glock 19']);
  });

  test('missing: every key', async () => {
    expect(await q('missing:photo')).toEqual(['Drill', 'Toaster', 'Wendy']);
    // boat: registrationNumber empty; tool/appliance: serial empty; electronics/firearm have serials.
    expect(await q('missing:serial')).toEqual(['Drill', 'Toaster', 'Wendy']);
    expect(await q('missing:id-plate')).toEqual(['Drill', 'Fish finder', 'Toaster', 'Wendy']);
    expect(await q('missing:receipt')).toEqual(['Drill', 'Fish finder', 'Toaster', 'Wendy']);
    expect(await q('missing:value')).toEqual(['Drill', 'Fish finder', 'Toaster']);
    expect(await q('missing:photo missing:value')).toEqual(['Drill', 'Toaster']);
    expect(await q('missing:foo')).toEqual([]);
  });

  test('has: photo | document | receipt | value', async () => {
    expect(await q('has:photo')).toEqual(['Fish finder', 'Glock 19']);
    expect(await q('has:document')).toEqual(['Glock 19']);
    expect(await q('has:receipt')).toEqual(['Glock 19']);
    expect(await q('has:value')).toEqual(['Glock 19', 'Wendy']);
  });
});

describe('free text', () => {
  test('over name, notes, tags and attribute values — identifiers included', async () => {
    expect(await q('lund')).toEqual(['Wendy']);
    expect(await q('LUND1234')).toEqual(['Wendy']);
    expect(await q('grm-998')).toEqual(['Fish finder']);
    expect(await q('family')).toEqual(['Wendy']);
    expect(await q('breville')).toEqual(['Toaster']);
    expect(await q('fish')).toEqual(['Fish finder', 'Wendy']); // name, and Wendy's "fishing" tag
    expect(await q('handgun')).toEqual(['Glock 19']); // a choice value
  });

  test('every word must match (AND); quoted phrases stay together', async () => {
    expect(await q('garmin striker')).toEqual(['Fish finder']);
    expect(await q('garmin lund')).toEqual([]);
    expect(await q('"striker 4"')).toEqual(['Fish finder']);
    expect(await q('"4 striker"')).toEqual([]);
  });

  test('escaped: regex metacharacters are literals', async () => {
    expect(await q('a.c')).toEqual([]);
    expect(await q('(')).toEqual([]);
    expect(await q('.*')).toEqual([]);
  });

  test('a word also matches where a thing is (any live place above it) and its type name', async () => {
    // The place's name: everything inside it at any depth, never the place itself.
    expect(await q('garage')).toEqual(['Drill', 'Glock 19']);
    expect(await q('boathouse')).toEqual(['Fish finder', 'Wendy']);
    expect(await q('wendy')).toEqual(['Fish finder', 'Wendy']); // the boat by name, the finder inside it
    // The type's name.
    expect(await q('firearm')).toEqual(['Glock 19']);
    expect(await q('appliance')).toEqual(['Toaster']);
    // Words still AND: a place and a name, a place and a type.
    expect(await q('garage drill')).toEqual(['Drill']);
    expect(await q('house tool')).toEqual(['Drill']);
    expect(await q('kitchen drill')).toEqual([]);
    // Still literal.
    expect(await q('gar.ge')).toEqual([]);
  });

  test('tokens and words combine; unknown keys are text', async () => {
    expect(await q('type:boat lund')).toEqual(['Wendy']);
    expect(await q('tag:fishing garmin')).toEqual(['Fish finder']);
    expect(await q('in:boathouse has:photo')).toEqual(['Fish finder']);
    expect(await q('color:red')).toEqual([]);
  });
});

describe('structured filter fields', () => {
  test('types, tags, places (descendants), due, missing (any-of), photos/documents, years, value', async () => {
    expect(await names({ types: [types.boat.id, types.tool.id] })).toEqual(['Drill', 'Wendy']);
    expect(await names({ tags: ['fishing', 'range'] })).toEqual(['Fish finder', 'Glock 19', 'Wendy']);
    expect(await names({ tags: ['fishing', 'boat'], tagMatch: 'all' })).toEqual(['Wendy']);
    expect(await names({ within: [places.house.id] })).toEqual(['Drill', 'Glock 19', 'Toaster']);
    expect(await names({ within: [places.shelf.id, places.boathouse.id] })).toEqual(['Fish finder', 'Glock 19', 'Wendy']);
    expect(await names({ due: ['overdue'] })).toEqual(['Glock 19']);
    expect(await names({ due: ['30d'] })).toEqual(['Wendy']);
    expect(await names({ due: ['90d'] })).toEqual(['Drill', 'Wendy']);
    expect(await names({ due: ['overdue', 'year'] })).toEqual(['Drill', 'Glock 19', 'Wendy']);
    expect(await names({ missing: ['value', 'photo'] })).toEqual(['Drill', 'Fish finder', 'Toaster', 'Wendy']);
    expect(await names({ hasPhotos: true })).toEqual(['Fish finder', 'Glock 19']);
    expect(await names({ hasPhotos: false })).toEqual(['Drill', 'Toaster', 'Wendy']);
    expect(await names({ hasDocuments: true })).toEqual(['Glock 19']);
    expect(await names({ acquiredYearMin: 2020, acquiredYearMax: 2023 })).toEqual(['Drill', 'Fish finder', 'Glock 19']);
    expect(await names({ acquiredYearMax: 2019 })).toEqual(['Wendy']);
    expect(await names({ valueMin: 100, valueMax: 1000 })).toEqual(['Glock 19']);
    expect(await names({ valueMin: 0 })).toEqual(['Glock 19', 'Wendy']);
  });

  test('tokens AND with the structured field of the same dimension', async () => {
    expect(await names({ types: [types.firearm.id], q: 'type:boat' })).toEqual([]);
    expect(await names({ types: [types.boat.id, types.firearm.id], q: 'type:boat' })).toEqual(['Wendy']);
    expect(await names({ within: [places.house.id], q: 'in:garage' })).toEqual(['Drill', 'Glock 19']);
  });

  test('closed vocabularies are validated', async () => {
    for (const filter of [{ tagMatch: 'some' }, { due: ['7d'] }, { missing: ['hat'] }, { kinds: ['room'] }, { acquiredYearMin: 2024, acquiredYearMax: 2020 }, { householdId: 'x' }]) {
      expect(await errorCode(THINGS, { filter })).toBe('BAD_USER_INPUT');
    }
  });
});

describe('kinds: locations are not inventory', () => {
  const LOCATIONS = ['Boathouse', 'Garage', 'House', 'Kitchen', 'Shelf 2'];

  test('by default no location is a result — not by name, not by any token', async () => {
    expect(await names()).toEqual(['Drill', 'Fish finder', 'Glock 19', 'Toaster', 'Wendy']);
    // "garage" finds what is IN the Garage (a word names places too), never the Garage itself.
    expect(await q('garage')).not.toContain('Garage');
    expect(await q('in:house')).not.toContain('Garage');
    expect(await q('missing:photo')).not.toContain('House');
  });

  test('kinds picks them; a location type asked for by name or id brings them in', async () => {
    expect(await names({ kinds: ['location'] })).toEqual(LOCATIONS);
    expect(await names({ kinds: ['container'] })).toEqual(['Wendy']);
    expect(await names({ kinds: ['item'] })).toEqual(['Drill', 'Fish finder', 'Glock 19', 'Toaster']);
    expect(await names({ kinds: ['location'], q: 'in:house' })).toEqual(['Garage', 'Kitchen', 'Shelf 2']);
    expect(await q('type:location')).toEqual(LOCATIONS);
    expect(await names({ types: [types.location.id] })).toEqual(LOCATIONS);
  });

  test('missing never matches a location, even when locations are asked for', async () => {
    const every = ['location', 'container', 'item'];
    expect(await names({ kinds: every, missing: ['photo'] })).toEqual(['Drill', 'Toaster', 'Wendy']);
    expect(await names({ kinds: every, q: 'missing:value' })).toEqual(['Drill', 'Fish finder', 'Toaster']);
  });
});
