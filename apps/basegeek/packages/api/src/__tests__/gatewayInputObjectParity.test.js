/**
 * gatewayInputObjectParity.test.js
 *
 * The blind spot `tools/gql-arg-audit.mjs` cannot cover, covered here instead.
 *
 * That tool compares a frontend document's variables with the gateway's root
 * *argument* lists. When a mutation takes `input: SomeInput!` that is one
 * argument, and the fields inside it are invisible to a static pass — doubly
 * so when the frontend sends `variables: { input: data }`, a name whose keys
 * are built in another module.
 *
 * That gap cost a whole feature. fitnessgeek's Medications page has always
 * sent `suggested_indications` inside `FitnessMedicationInput`, which declared
 * no such field — readable on `FitnessMedication`, present on the model
 * (`@geeksuite/schemas/fitnessgeek/medication`), missing only from the input
 * type. And this failure mode is not the usual silent one: an unrecognized
 * field on an input-object VARIABLE is a coercion error, so graphql-js refuses
 * the entire operation before any resolver runs — even when the value is `[]`,
 * which it is for most medications. Every Add and every Edit Medication
 * errored.
 *
 * So this suite coerces the real payloads the real frontends build against the
 * real merged schema. Variable coercion happens before execution, so an
 * unknown or mistyped input field shows up as an error with no resolver, no
 * Mongo and no network involved.
 *
 * GENERATED, not hand-picked (BURN_REVIEW #15). The original version of this
 * file covered exactly one input type by hand; the merged gateway declares 23
 * root fields that take an input-object argument, and 21 of them had no
 * fixture at all — a blind spot inside the blind-spot-closer. `ROOT_FIELDS`
 * below is computed from the schema itself, not copied out of it, so a new
 * input-object-taking field is caught by the completeness test the moment it
 * lands, whether or not anyone remembers to add a fixture for it. See
 * `apps/basegeek/DOCS/CONTEXT.md` ("The gatewayInputObjectParity contract")
 * for the rule this test enforces.
 */

import { buildASTSchema, graphql } from 'graphql';
import { typeDefs } from '../graphql/index.js';

const schema = buildASTSchema(typeDefs);

/**
 * Run an operation for its *coercion* only. The schema is built from SDL with
 * no resolver map, so every field resolves to null and nothing is executed
 * that could touch a database — any error here is a schema/payload mismatch.
 *
 * A root field typed to return a non-null object or list (`Task!`,
 * `[CalendarEvent!]!`, …) needs one exception: with no resolver the default
 * value is `undefined`, and GraphQL raises an EXECUTION error — "Cannot
 * return null for a non-nullable field" — before coercion is even the
 * question. That is not what this suite checks, so `rootValue` lets a
 * fixture hand back a minimal, harmless stand-in (`{}` for an object type,
 * `[]` for a list) purely to clear that non-null floor; every fixture then
 * selects a field that requires no further resolution against it (an empty
 * list has no items to resolve; `__typename` needs none either).
 */
async function coercionErrors(source, variableValues, rootValue) {
  const result = await graphql({ schema, source, variableValues, rootValue });
  return (result.errors ?? []).map((e) => e.message);
}

function unwrapNamedType(type) {
  let t = type;
  while (t.kind === 'NonNullType' || t.kind === 'ListType') t = t.type;
  return t;
}

/**
 * Every root Query/Mutation field with at least one argument whose type
 * resolves (through NonNull/List wrappers) to a declared input object. This
 * is exactly `gql-arg-audit`'s blind spot, generated instead of remembered.
 */
function inputObjectRootFields() {
  const inputTypeNames = new Set(
    typeDefs.definitions
      .filter((d) => d.kind === 'InputObjectTypeDefinition')
      .map((d) => d.name.value)
  );
  const roots = typeDefs.definitions.filter(
    (d) =>
      d.kind === 'ObjectTypeDefinition' &&
      (d.name.value === 'Query' || d.name.value === 'Mutation')
  );

  const results = [];
  for (const root of roots) {
    for (const field of root.fields || []) {
      const inputArgNames = (field.arguments || [])
        .filter((arg) => {
          const named = unwrapNamedType(arg.type);
          return named.kind === 'NamedType' && inputTypeNames.has(named.name.value);
        })
        .map((arg) => arg.name.value);
      if (inputArgNames.length > 0) {
        results.push({ key: `${root.name.value}.${field.name.value}`, args: inputArgNames });
      }
    }
  }
  return results.sort((a, b) => a.key.localeCompare(b.key));
}

/**
 * FIXTURES — one entry per input-object-taking root field, keyed
 * `Root.field`. Each fixture is copied field-for-field from the real
 * frontend call site named in its comment, coerced against the real merged
 * schema. Where a builder wraps the payload before sending it (normalizes
 * shape, strips keys, merges sub-objects), the fixture reflects what
 * actually crosses the wire, not the raw form state.
 */
const FIXTURES = {
  // ── gamegeek ───────────────────────────────────────────────────────────
  'Query.games': {
    // apps/gamegeek/frontend/src/graphql/queries.js GET_GAMES, variables from
    // src/utils/libraryFilter.js buildGamesVariables() / toFilterInput()
    // (apps/gamegeek/DOCS/TAGS_AND_FILTERS.md §B1: every GameFilterInput field).
    source: `
      query GetGames($page: Int, $limit: Int, $owned: String, $sort: String, $sortDir: String, $filter: GameFilterInput, $seed: Int) {
        games(page: $page, limit: $limit, owned: $owned, sort: $sort, sortDir: $sortDir, filter: $filter, seed: $seed) { __typename }
      }
    `,
    rootValue: { games: () => ({}) },
    variables: {
      page: 2,
      limit: 48,
      sort: 'random',
      sortDir: 'asc',
      seed: 12345,
      owned: 'true',
      filter: {
        q: 'hades',
        shelves: ['backlog', 'unshelved'],
        genres: ['RPG'],
        tags: ['Roguelike', 'Cozy'],
        tagMatch: 'all',
        storefronts: ['epic'],
        platforms: ['pc'],
        formats: ['subscription'],
        modes: ['single'],
        played: 'recent',
        favorite: true,
        releaseYearMin: 2015,
        releaseYearMax: 2020,
        lengths: ['short', 'unknown'],
        metadata: ['no-match', 'ambiguous'],
        hasCover: false,
      },
    },
  },
  'Query.gameFacets': {
    // apps/gamegeek/frontend/src/graphql/queries.js GET_GAME_FACETS — the same toFilterInput() filter.
    source: `
      query GetGameFacets($filter: GameFilterInput) {
        gameFacets(filter: $filter) { __typename }
      }
    `,
    rootValue: { gameFacets: () => ({}) },
    variables: { filter: { storefronts: ['epic', 'gog'], played: 'never', tags: ['Horror'] } },
  },
  // ── bookgeek (library) ─────────────────────────────────────────────────
  'Query.books': {
    // apps/bookgeek/web/src/graphql/queries.js GET_BOOKS, variables from
    // src/utils/libraryFilter.js buildBooksVariables() / the codec's
    // toFilterInput() — every BookFilterInput field (Phase C2).
    source: `
      query GetBooks($page: Int, $limit: Int, $sort: String, $sortDir: String, $author: String, $tag: String, $shelf: String, $owned: String, $q: String, $filter: BookFilterInput, $seed: Int) {
        books(page: $page, limit: $limit, sort: $sort, sortDir: $sortDir, author: $author, tag: $tag, shelf: $shelf, owned: $owned, q: $q, filter: $filter, seed: $seed) { __typename }
      }
    `,
    rootValue: { books: () => ({}) },
    variables: {
      page: 2,
      limit: 50,
      sort: 'random',
      sortDir: 'asc',
      seed: 81234,
      filter: {
        q: 'earth',
        shelves: ['read', 'custom-comfort-reads'],
        authors: ['Ursula K. Le Guin'],
        authorText: 'guin',
        series: ['Earthsea'],
        tags: ['fantasy', 'classic'],
        tagMatch: 'all',
        formats: ['epub'],
        languages: ['en'],
        owned: true,
        hasFile: true,
        readYearMin: 2020,
        readYearMax: 2024,
        ratingMin: 4,
        ratingMax: 5,
      },
    },
  },
  'Query.bookFacets': {
    // apps/bookgeek/web/src/graphql/queries.js GET_BOOK_FACETS — the same toFilterInput() filter.
    source: `
      query GetBookFacets($filter: BookFilterInput) {
        bookFacets(filter: $filter) { __typename }
      }
    `,
    rootValue: { bookFacets: () => ({}) },
    variables: { filter: { shelves: ['unread'], tags: ['science fiction'], ratingMin: 3 } },
  },
  // ── fitnessgeek ────────────────────────────────────────────────────────
  'Mutation.addFitnessMedication': {
    // apps/fitnessgeek/frontend/src/pages/Medications.jsx buildPayload()
    source: `
      mutation AddFitnessMedication($input: FitnessMedicationInput!) {
        addFitnessMedication(input: $input) { id }
      }
    `,
    variables: {
      input: {
        display_name: 'Metformin',
        is_supplement: false,
        med_type: 'rx',
        rxcui: '6809',
        ingredient_name: 'metformin',
        strength: '500 mg',
        times_of_day: ['morning', 'evening'],
        suggested_indications: ['Type 2 diabetes mellitus'],
        user_indications: ['blood sugar'],
        supply_start_date: '2026-09-05',
        days_supply: 90,
      },
    },
  },
  'Mutation.updateFitnessMedication': {
    // apps/fitnessgeek/frontend/src/pages/Medications.jsx buildPayload(), same shape on edit
    source: `
      mutation UpdateFitnessMedication($id: ID!, $input: FitnessMedicationInput!) {
        updateFitnessMedication(id: $id, input: $input) { id }
      }
    `,
    variables: {
      id: 'med1',
      input: {
        display_name: 'Metformin',
        is_supplement: false,
        med_type: 'rx',
        rxcui: '6809',
        ingredient_name: 'metformin',
        strength: '500 mg',
        times_of_day: ['morning', 'evening'],
        suggested_indications: ['Type 2 diabetes mellitus'],
        user_indications: ['blood sugar'],
        supply_start_date: '2026-09-05',
        days_supply: 90,
      },
    },
  },
  'Mutation.saveFitnessPushSubscription': {
    // The browser's subscription.toJSON() plus the device's own zone.
    source: `
      mutation SaveFitnessPush($endpoint: String!, $keys: FitnessPushKeysInput!, $userAgent: String, $timeZone: String!) {
        saveFitnessPushSubscription(endpoint: $endpoint, keys: $keys, userAgent: $userAgent, timeZone: $timeZone) { id }
      }
    `,
    variables: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
      keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa40HI', auth: '8Q6Zz1qN9tOa' },
      userAgent: 'Mozilla/5.0',
      timeZone: 'America/Chicago',
    },
  },
  'Mutation.setFitnessReminders': {
    source: `
      mutation SetFitnessReminders($input: FitnessRemindersInput!) {
        setFitnessReminders(input: $input) { __typename }
      }
    `,
    variables: {
      input: {
        meals: { breakfast: { on: true, at: '08:30' }, lunch: { on: false }, dinner: { at: '18:00' } },
        meds: { morning: { on: true, at: '08:00' }, afternoon: { on: false }, evening: { on: false }, bedtime: { on: true, at: '22:00' } },
      },
    },
  },
  'Mutation.addBloodPressure': {
    // apps/fitnessgeek/frontend/src/services/bpService.js createBPLog()
    //
    // `measured_at` is in here because the service SENDS it (conditionally,
    // when the dialog built one). A fixture that lags the real payload is a
    // tripwire pointed at the wrong spot: this suite caught the identical
    // `suggested_indications` bug for medications, then missed `measured_at`
    // for blood pressure in 2026-09 for exactly that reason — the field was
    // added to the schema, the model and the service, and the fixture here
    // still described the old call. When you teach a service to send a new
    // input field, add it here in the same commit.
    source: `
      mutation AddBp($input: BloodPressureInput!) { addBloodPressure(input: $input) { id } }
    `,
    variables: {
      input: {
        systolic: 118,
        diastolic: 76,
        pulse: 68,
        measured_at: '2026-09-05T08:01:00.000Z',
        log_date: '2026-09-05',
        notes: 'resting',
      },
    },
  },
  'Mutation.updateBloodPressure': {
    // apps/fitnessgeek/frontend/src/services/bpService.js updateBPLog()
    source: `
      mutation UpdateBp($id: ID!, $input: BloodPressureInput!) { updateBloodPressure(id: $id, input: $input) { id } }
    `,
    variables: {
      id: 'bp1',
      input: {
        systolic: 118,
        diastolic: 76,
        pulse: 68,
        measured_at: '2026-09-05T08:01:00.000Z',
        log_date: '2026-09-05',
        notes: 'resting',
      },
    },
  },
  'Mutation.addFitnessFood': {
    // apps/fitnessgeek/frontend/src/services/apiService.js normalizeFoodInput(),
    // fed by foodService.create()
    source: `
      mutation AddFitnessFood($input: FitnessFoodInput!) { addFitnessFood(input: $input) { id } }
    `,
    variables: {
      input: {
        name: 'Snack Bar',
        brand: 'Acme',
        serving_size: 40,
        serving_unit: 'g',
        barcode: '012345678905',
        nutrition: {
          calories_per_serving: 150,
          protein_grams: 5,
          carbs_grams: 20,
          fat_grams: 6,
          fiber_grams: 2,
          sugar_grams: 8,
          sodium_mg: 120,
        },
        source: 'custom',
      },
    },
  },
  'Mutation.updateFitnessFood': {
    // apps/fitnessgeek/frontend/src/services/apiService.js normalizeFoodUpdateInput(),
    // fed by foodService.update() / MyFoods.jsx. FitnessFoodInput is the same
    // full-object shape on update — name/serving_size/serving_unit/nutrition
    // stay required, which is why MyFoods.jsx always resends the current
    // value for those even when unchanged (see typeDefs.js's own comment).
    source: `
      mutation UpdateFitnessFood($id: ID!, $input: FitnessFoodInput!) { updateFitnessFood(id: $id, input: $input) { id } }
    `,
    variables: {
      id: 'food1',
      input: {
        name: 'Snack Bar',
        brand: 'Acme',
        serving_size: 40,
        serving_unit: 'g',
        nutrition: {
          calories_per_serving: 150,
          protein_grams: 5,
          carbs_grams: 20,
          fat_grams: 6,
          fiber_grams: 2,
          sugar_grams: 8,
          sodium_mg: 120,
        },
      },
    },
  },
  'Mutation.addFitnessMeal': {
    // apps/fitnessgeek/frontend/src/components/FoodLog/SaveMealDialog.jsx handleSave()
    source: `
      mutation AddFitnessMeal($input: FitnessMealInput!) { addFitnessMeal(input: $input) { id } }
    `,
    variables: {
      input: {
        name: 'Breakfast Combo',
        meal_type: 'breakfast',
        food_items: [{ food_item_id: '507f1f77bcf86cd799439011', servings: 1 }],
      },
    },
  },
  'Mutation.updateFitnessMeal': {
    // apps/fitnessgeek/frontend/src/components/Meals/EditMealDialog.jsx (payload, via handleSave)
    source: `
      mutation UpdateFitnessMeal($id: ID!, $input: FitnessMealInput!) { updateFitnessMeal(id: $id, input: $input) { id } }
    `,
    variables: {
      id: 'meal1',
      input: {
        name: 'Breakfast Combo',
        meal_type: 'breakfast',
        food_items: [{ food_item_id: '507f1f77bcf86cd799439011', servings: 1 }],
      },
    },
  },
  'Mutation.addFitnessWeight': {
    // apps/fitnessgeek/frontend/src/services/weightService.js addWeightLog()
    source: `
      mutation AddFitnessWeight($input: WeightInput!) { addFitnessWeight(input: $input) { id } }
    `,
    variables: { input: { weight_value: 172.4, log_date: '2026-09-05', notes: '' } },
  },
  'Mutation.updateFitnessWeight': {
    // apps/fitnessgeek/frontend/src/services/weightService.js updateWeightLog()
    source: `
      mutation UpdateFitnessWeight($id: ID!, $input: WeightInput!) { updateFitnessWeight(id: $id, input: $input) { id } }
    `,
    variables: { id: 'w1', input: { weight_value: 172.4, log_date: '2026-09-05', notes: '' } },
  },
  'Mutation.addFoodLog': {
    // apps/fitnessgeek/frontend/src/services/apiService.js normalizeFoodLogInput(),
    // fed by useFoodLog.js addFoodToLog() -> fitnessGeekService.addFoodToLog()
    source: `
      mutation AddFoodLog($input: FoodLogInput!) { addFoodLog(input: $input) { id } }
    `,
    variables: {
      input: {
        log_date: '2026-09-05',
        meal_type: 'lunch',
        servings: 1.5,
        food_item: {
          name: 'Chicken Breast',
          serving_size: 150,
          serving_unit: 'g',
          nutrition: {
            calories_per_serving: 165,
            protein_grams: 31,
            carbs_grams: 0,
            fat_grams: 3.6,
            fiber_grams: 0,
            sugar_grams: 0,
            sodium_mg: 74,
          },
          source: 'custom',
        },
        notes: 'grilled',
      },
    },
  },
  'Mutation.updateFoodLog': {
    // apps/fitnessgeek/frontend/src/components/FoodLog/EditLogDialog.jsx handleSave(),
    // fed through fitnessGeekService.updateFoodLog() -> normalizeFoodLogUpdateInput()
    source: `
      mutation UpdateFoodLog($id: ID!, $input: FoodLogUpdateInput!) { updateFoodLog(id: $id, input: $input) { id } }
    `,
    variables: {
      id: 'log1',
      input: {
        servings: 2,
        meal_type: 'dinner',
        notes: 'note',
        nutrition: { calories_per_serving: 200, protein_grams: 10, carbs_grams: 15, fat_grams: 5 },
      },
    },
  },
  'Mutation.updateFitnessUserSettings': {
    // apps/fitnessgeek/frontend/src/pages/Settings.jsx saveSettings(),
    // fed through settingsService.updateSettings() -> apiService sanitizeSettingsInput()
    source: `
      mutation UpdateFitnessUserSettings($input: FitnessUserSettingsInput!) {
        updateFitnessUserSettings(input: $input) { id }
      }
    `,
    variables: {
      input: {
        theme: 'dark',
        influxEnabled: false,
        dashboard: { show_current_weight: true, card_order: ['weight', 'food'] },
        garmin: { enabled: false, username: '' },
        notifications: { mealReminders: true },
        nutrition_goal: { calories: 2000 },
        weight_goal: { targetWeight: 165 },
        units: { weight: 'lb' },
        ai: { enabled: true },
        household: { active: false },
      },
    },
  },
  'Mutation.fitnessInsightsChat': {
    // apps/fitnessgeek/frontend/src/services/insightsService.js chat()
    source: `
      mutation AiChat($message: String!, $history: [ChatMessageInput]) {
        fitnessInsightsChat(message: $message, history: $history) { type content }
      }
    `,
    variables: {
      message: 'What should I eat today?',
      history: [
        { role: 'user', content: 'How am I doing on protein this week?' },
        { role: 'assistant', content: 'You are averaging 92g/day.' },
      ],
    },
  },

  // ── bookgeek ───────────────────────────────────────────────────────────
  'Mutation.createBook': {
    // apps/bookgeek/web/src/App.jsx handleCreateBook()
    source: `
      mutation CreateBook($input: CreateBookInput!) { createBook(input: $input) { id } }
    `,
    variables: {
      input: {
        title: 'Dune',
        authors: ['Frank Herbert'],
        isbn: '9780441013593',
        shelf: 'want-to-read',
        owned: false,
      },
    },
  },
  'Mutation.updateBook': {
    // apps/bookgeek/web/src/App.jsx handleSaveEditForSelectedBook() (the main
    // edit dialog); handleUpdateProgress()/handleUpdateShelf() send smaller
    // single-field patches of the same UpdateBookInput.
    source: `
      mutation UpdateBook($id: ID!, $input: UpdateBookInput!) { updateBook(id: $id, input: $input) { id } }
    `,
    variables: {
      id: 'book1',
      input: {
        title: 'Dune',
        language: 'en',
        publisher: 'Ace',
        publishedDate: '1965-08-01',
        isbn: '9780441013593',
        isbn13: '9780441013593',
        goodreadsId: '234225',
        review: 'Great',
        authors: ['Frank Herbert'],
        tags: ['scifi'],
        rating: 5,
      },
    },
  },
  'Mutation.saveBookProfile': {
    // apps/bookgeek/web/src/App.jsx handleSaveProfile()
    source: `
      mutation SaveBookProfile($input: BookProfileInput!) { saveBookProfile(input: $input) { userId } }
    `,
    variables: { input: { kindleEmail: 'reader@kindle.com', deviceWord: 'bramble' } },
  },
  'Mutation.saveLibraryFilter': {
    // apps/bookgeek/web/src/hooks/useSavedViews.js save() — the whole
    // BookFilterInput as `filter` plus the sort, with the legacy fields an old
    // tab can still open (utils/libraryFilter.js legacyFieldsFor).
    //
    // Returns `[BookSavedFilter!]!` — non-null list; same `rootValue` fix as
    // `savePushSubscription` below, with an empty list rather than an object.
    source: `
      mutation SaveLibraryFilter($input: SaveLibraryFilterInput!) { saveLibraryFilter(input: $input) { id } }
    `,
    rootValue: { saveLibraryFilter: () => [] },
    variables: {
      input: {
        name: 'Unread SciFi',
        filter: { q: 'dune', shelves: ['want-to-read'], tags: ['scifi'], ratingMin: 4 },
        sortBy: 'title',
        sortDir: 'asc',
        searchQuery: 'dune',
        authorFilter: '',
        tagFilter: 'scifi',
        shelfFilter: 'want-to-read',
      },
    },
  },

  // ── todogeek ───────────────────────────────────────────────────────────
  'Mutation.savePushSubscription': {
    // apps/todogeek/frontend/src/hooks/usePushReminders.js (subscription.toJSON())
    //
    // `savePushSubscription` returns `PushSubscription!` — non-null — so with
    // no resolver a bare `null` is an EXECUTION error, not the coercion error
    // this suite checks for. `rootValue` hands back an empty stand-in object
    // to clear that floor; `__typename` needs no further resolution against it.
    source: `
      mutation SavePushSubscription($input: PushSubscriptionInput!) {
        savePushSubscription(input: $input) { __typename }
      }
    `,
    variables: {
      input: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
        keys: { p256dh: 'BEl62iUYgUivxIkv69yViEuiBIa40HI', auth: '8Q6Zz1qN9tOa' },
        userAgent: 'Mozilla/5.0',
      },
    },
    rootValue: { savePushSubscription: () => ({}) },
  },
  'Mutation.updateTask': {
    // apps/todogeek/frontend/src/components/tasks/TaskEditor.jsx buildPayload()
    //
    // `updateTask` returns `Task!` — see the `rootValue` note on
    // `savePushSubscription` above; same reason, same fix.
    source: `
      mutation UpdateTask($id: ID!, $input: UpdateTaskInput!, $editScope: EditScope) {
        updateTask(id: $id, input: $input, editScope: $editScope) { __typename }
      }
    `,
    variables: {
      id: 'task1',
      input: {
        content: 'Write chapter 3',
        signifier: '*',
        status: 'pending',
        priority: 2,
        note: '',
        tags: ['writing'],
        dueDate: '2026-09-10T00:00:00.000Z',
        isBacklog: false,
        recurrenceRule: null,
        collectionId: null,
      },
    },
    rootValue: { updateTask: () => ({}) },
  },

  'Mutation.foldInApply': {
    // apps/notegeek/frontend/src/components/foldin/FoldInSheet.jsx apply()
    // — operations are utils/foldIn.js toOperationInput() of what
    // foldInPreview returned (only the defined input fields; new_section
    // carries afterHeading: null for "at the end"). One op of each type,
    // because each type uses a different subset of FoldInOperationInput.
    //
    // Returns `FoldInResult!` — same `rootValue` fix as savePushSubscription.
    source: `
      mutation FoldInApply($noteId: ID!, $baseUpdatedAt: String!, $operations: [FoldInOperationInput!]!) {
        foldInApply(noteId: $noteId, baseUpdatedAt: $baseUpdatedAt, operations: $operations) { __typename }
      }
    `,
    variables: {
      noteId: 'note1',
      baseUpdatedAt: '2026-10-01T18:00:00.000Z',
      operations: [
        { type: 'insert_after_heading', why: 'New species', heading: 'Widow spiders', markdown: 'Brown widow.' },
        { type: 'insert_under_section_end', why: 'Detail', heading: 'Widow spiders', markdown: 'Egg sacs are spiky.' },
        { type: 'append_to_list', why: 'Another one', anchor: 'Black widow', items: ['Brown widow'] },
        { type: 'add_table_row', why: 'Sighting', tableHeaderRow: '| Name | Where | Size |', cells: ['Zebra jumper', 'Mailbox', '5 mm'] },
        { type: 'replace_text', why: 'Correction', find: 'orange hourglass', replace: 'red hourglass', reason: 'Correction' },
        { type: 'new_section', why: 'New group', afterHeading: null, heading: 'Orb weavers', level: 2, markdown: 'Big round webs.' },
      ],
    },
    rootValue: { foldInApply: () => ({}) },
  },

  // ── thinggeek: The Attic (2026-10-02, DOCS/THINGGEEK_PLAN.md "The Attic") ──
  // Payloads are what apps/thinggeek/frontend/src/views/attic/ builds. Each
  // returns a non-null object — same `rootValue` stand-in as foldInApply.
  'Mutation.createAtticPerson': {
    // views/attic/AtticView.jsx PersonSheet save() (PeoplePicker sends { name } only)
    source: `
      mutation CreateAtticPerson($input: AtticPersonInput!) {
        createAtticPerson(input: $input) { __typename }
      }
    `,
    variables: { input: { name: 'Heather', relation: 'Spouse', birthDate: '1984-05-02T00:00:00.000Z' } },
    rootValue: { createAtticPerson: () => ({}) },
  },
  'Mutation.updateAtticPerson': {
    // views/attic/AtticView.jsx PersonSheet save() for an existing person
    source: `
      mutation UpdateAtticPerson($id: ID!, $input: AtticPersonInput!) {
        updateAtticPerson(id: $id, input: $input) { __typename }
      }
    `,
    variables: { id: 'p1', input: { name: 'Clint', relation: null, birthDate: null } },
    rootValue: { updateAtticPerson: () => ({}) },
  },
  'Mutation.createAtticDocumentType': {
    // views/attic/AtticTypesView.jsx typeInputFrom()
    source: `
      mutation CreateAtticDocumentType($input: AtticDocumentTypeInput!) {
        createAtticDocumentType(input: $input) { __typename }
      }
    `,
    variables: {
      input: {
        name: 'Boat registration',
        expiryLabel: 'Expires',
        expiryWarnDays: 30,
        fields: [{ key: 'registrationNumber', label: 'Registration number', kind: 'text', identifier: true, strict: false, required: false, choices: [] }],
      },
    },
    rootValue: { createAtticDocumentType: () => ({}) },
  },
  'Mutation.updateAtticDocumentType': {
    // views/attic/AtticTypesView.jsx typeInputFrom() for an existing type
    source: `
      mutation UpdateAtticDocumentType($id: ID!, $input: AtticDocumentTypeInput!) {
        updateAtticDocumentType(id: $id, input: $input) { __typename }
      }
    `,
    variables: { id: 'ty1', input: { name: 'Passport', expiryLabel: 'Expires', expiryWarnDays: 270, fields: [{ key: 'number', label: 'Passport number', kind: 'text', identifier: true, strict: false, required: false, choices: [] }] } },
    rootValue: { updateAtticDocumentType: () => ({}) },
  },
  'Mutation.createAtticDocument': {
    // views/attic/AtticDocumentForm.jsx documentInputFrom(..., { create: true }) —
    // never an identifier value (those go to the backend, sealed)
    source: `
      mutation CreateAtticDocument($input: AtticDocumentInput!) {
        createAtticDocument(input: $input) { __typename }
      }
    `,
    variables: {
      input: { typeId: 'ty1', personIds: ['p1'], title: null, fields: { country: 'USA' }, issued: null, expires: '2027-04-20T00:00:00.000Z', links: ['t1'], notes: '' },
    },
    rootValue: { createAtticDocument: () => ({}) },
  },
  'Mutation.updateAtticDocument': {
    // views/attic/AtticDocumentForm.jsx documentInputFrom(..., { create: false });
    // AtticDocumentPage.jsx removeFile() sends { files: [{ id }] } alone
    source: `
      mutation UpdateAtticDocument($id: ID!, $input: AtticDocumentInput!) {
        updateAtticDocument(id: $id, input: $input) { __typename }
      }
    `,
    variables: {
      id: 'd1',
      input: { personIds: ['p1', 'p2'], title: 'Joint policy', fields: { carrier: 'State Farm' }, issued: '2025-04-01T00:00:00.000Z', expires: '2026-12-01T00:00:00.000Z', links: [], notes: 'Agent: call before renewing.', files: [{ id: 'e1' }, { id: 'e2', side: 'back', caption: 'Back' }] },
    },
    rootValue: { updateAtticDocument: () => ({}) },
  },

  // basegeek's one entry here was 'Mutation.bulkUpdateFreeTiers' until Phase 3
  // (2026-09-07). The mutation, its FreeTierUpdateInput and the Catalog tab's
  // Save-all that called it all went together
  // (apps/basegeek/DOCS/AIGEEK_STATUS_PAGE.md §3). Nothing on the status page
  // sends an input object to basegeek's own schema, so the app has no case
  // here rather than a placeholder one.

  // ── newsgeek ────────────────────────────────────────────────────────────
  'Mutation.newsSetPrefs': {
    // apps/newsgeek/frontend/src/graphql/mutations.js SET_NEWS_PREFS, sent by
    // views/LatestView.jsx toggleFreeToRead() with the flipped switch value:
    // `{ input: { freeToReadOnly: next } }`, nothing else. The gateway ships
    // a deploy ahead of that frontend (gateway first, then the UI), so the
    // payload is written here inline, as every fixture is; this test never
    // reads the frontend tree and passes with or without it.
    source: `
      mutation NewsSetPrefs($input: NewsPrefsInput!) {
        newsSetPrefs(input: $input) { __typename }
      }
    `,
    rootValue: { newsSetPrefs: () => ({}) },
    variables: { input: { freeToReadOnly: true } },
  },

  // ── glance (StartGeek's calendar widget) ────────────────────────────────
  'Query.calendarEvents': {
    // apps/startgeek/src/components/CalendarModule.jsx (sources) +
    // apps/startgeek/src/hooks/useCalendarEvents.js (from/to)
    //
    // Returns `[CalendarEvent!]!` — non-null list; same `rootValue` fix as
    // `saveLibraryFilter` above.
    source: `
      query CalendarEvents($sources: [CalendarSourceInput!]!, $from: Date, $to: Date) {
        calendarEvents(sources: $sources, from: $from, to: $to) { id }
      }
    `,
    rootValue: { calendarEvents: () => [] },
    variables: {
      sources: [{ url: 'https://calendar.example.com/family.ics', color: '#4285F4' }],
      from: '2026-09-05',
      to: '2026-09-19',
    },
  },
};

/**
 * Root fields with no live frontend caller today. `setNutritionGoals` is
 * reachable only through `goalsService.saveGoals()`
 * (apps/fitnessgeek/frontend/src/services/goalsService.js), which nothing in
 * the frontend tree calls — `getGoals`/`getDerivedMacros` are the only live
 * callers of that service. There is therefore no real payload to copy a
 * fixture from; it is listed here, explicitly, rather than silently absent,
 * so the completeness test still passes and a future caller shows up as a
 * fixture gap instead of a silent hole. If a caller is ever added, move this
 * entry to FIXTURES with that caller's real payload.
 */
//
// The gamegeek entries (2026-09-24) are the gateway landing before the
// frontend that calls it: apps/gamegeek/frontend declares the documents in
// src/graphql/mutations.js, but no page builds a payload yet, so there is no
// real payload to copy. Move each to FIXTURES with its real call site as the
// pages land (DOCS/GameGeekPlan.md).
const NO_FRONTEND_CALLER = new Set([
  'Mutation.setNutritionGoals',
  'Mutation.createGame',
  'Mutation.updateGame',
  'Mutation.setGameState',
  'Mutation.logGameSession',
  'Mutation.saveGamePlaythrough',
  'Mutation.saveGameProfile',
  'Mutation.saveGameFilter',
  // thinggeek (2026-09-25): the gateway lands the same night as
  // apps/thinggeek/frontend, whose pages are being built alongside it — no
  // real payload to copy yet. Move each to FIXTURES with its real call site
  // as the pages land (DOCS/THINGGEEK_PLAN.md).
  'Query.things',
  'Query.thingFacets',
  'Query.thingInsuranceTotals',
  'Mutation.createThing',
  'Mutation.updateThing',
  'Mutation.createThingType',
  'Mutation.updateThingType',
  // createPlace / updatePlace removed 2026-09-26: places became things
  // (containment — a move is updateThing's parentId).
  'Mutation.saveThingFilter',
  // newsgeek (2026-10-10): the gateway lands alongside apps/newsgeek/frontend, whose
  // Sources screen is being built — no real payload to copy yet. Move both to
  // FIXTURES with the real call site once it lands (DOCS/NEWSGEEK_PLAN.md).
  'Mutation.newsCreateSource',
  'Mutation.newsUpdateSource',
]);

describe('every input-object-taking root field is enumerated and accounted for', () => {
  test('the coverage lists match the schema exactly', () => {
    const actual = inputObjectRootFields().map((f) => f.key).sort();
    const accounted = [...new Set([...Object.keys(FIXTURES), ...NO_FRONTEND_CALLER])].sort();

    // Fails both directions: a new input-object field with neither a fixture
    // nor a no-frontend-caller entry, AND a fixture/entry left behind for a
    // field the schema no longer declares (renamed, removed, or retyped).
    expect(accounted).toEqual(actual);
  });

  // 23 until Phase 3 (2026-09-07), when `bulkUpdateFreeTiers` and its
  // `FreeTierUpdateInput` went with the Catalog tab's Save-all
  // (apps/basegeek/DOCS/AIGEEK_STATUS_PAGE.md §3).
  // 30 from 2026-09-24: gamegeek's eight input-object mutations.
  // 32 from 2026-09-25: games(filter) and gameFacets(filter) take GameFilterInput
  // (apps/gamegeek/DOCS/TAGS_AND_FILTERS.md §B1).
  // 31 from 2026-09-25 (later same day): createGames (paste-a-list) removed —
  // Playnite is the only supported import (Chef's call).
  // 41 from 2026-09-25 (night): thinggeek's ten — things/thingFacets/
  // thingInsuranceTotals (ThingFilterInput) and seven input-object mutations.
  // 43 from 2026-09-25 (night): bookgeek's books(filter) and bookFacets(filter)
  // take BookFilterInput (DOCS/BOOKGEEK_CLEANUP_PLAN.md Phase C2).
  // 41 from 2026-09-26: thinggeek's createPlace and updatePlace (PlaceInput)
  // removed — the Place tree became the containment graph
  // (DOCS/THINGGEEK_PLAN.md "Containment").
  // 42 from 2026-10-01: notegeek's foldInApply ([FoldInOperationInput!]!).
  // 48 from 2026-10-02: thinggeek's Attic — create/update person, document
  // type and document (DOCS/THINGGEEK_PLAN.md "The Attic").
  // 50 from 2026-10-10: newsgeek's newsCreateSource / newsUpdateSource (NewsSourceInput).
  // 51 from 2026-10-10 (later): newsgeek's newsSetPrefs (NewsPrefsInput), the "Free to read" switch.
  // 53 from 2026-12-29: fitnessgeek's saveFitnessPushSubscription (FitnessPushKeysInput) and setFitnessReminders.
  test('the count matches the audit: 53 root fields take an input-object argument', () => {
    expect(inputObjectRootFields()).toHaveLength(53);
  });

  test('FIXTURES and NO_FRONTEND_CALLER never claim the same field', () => {
    const overlap = Object.keys(FIXTURES).filter((k) => NO_FRONTEND_CALLER.has(k));
    expect(overlap).toEqual([]);
  });
});

describe.each(Object.entries(FIXTURES))('%s', (key, fixture) => {
  test('the real frontend payload coerces cleanly against the real schema', async () => {
    const errors = await coercionErrors(fixture.source, fixture.variables, fixture.rootValue);
    expect(errors).toEqual([]);
  });
});

// newsgeek (2026-10-10): NewsPrefsInput.readerLinks ([NewsReaderLinkInput!]), the
// "Open with…" links. Caller: the Settings page apps/newsgeek/frontend is building
// alongside this gateway change, which saves the whole list:
// `{ input: { readerLinks: [{ label, template }, …] } }`. The root field
// (newsSetPrefs) already has its FIXTURES entry for the Free-to-read switch;
// this is the second real payload shape sent to it.
describe('NewsPrefsInput accepts what the NewsGeek Settings page sends', () => {
  const source = FIXTURES['Mutation.newsSetPrefs'].source;
  const rootValue = FIXTURES['Mutation.newsSetPrefs'].rootValue;

  test('a readerLinks list coerces cleanly', async () => {
    const errors = await coercionErrors(source, {
      input: { readerLinks: [{ label: 'Reader', template: 'https://example.com/read?u={url}&t={title}' }] },
    }, rootValue);
    expect(errors).toEqual([]);
  });

  test('an empty list (clear all) coerces too', async () => {
    expect(await coercionErrors(source, { input: { readerLinks: [] } }, rootValue)).toEqual([]);
  });

  test('the guard is armed — an unknown link field is refused', async () => {
    const errors = await coercionErrors(source, {
      input: { readerLinks: [{ label: 'R', template: 'https://example.com/?u={url}', id: 'x' }] },
    }, rootValue);
    expect(errors.join(' ')).toMatch(/"id" is not defined by type "NewsReaderLinkInput"/);
  });

  // newsgeek (2026-10-11): NewsPrefsInput.sectionQuotas (NewsSectionQuotasInput),
  // Today's per-section caps. No page sends it yet (Settings will); the
  // gateway's own shape — some sections, null to reset one — is pinned here.
  test('a sectionQuotas override (with a null reset) coerces cleanly', async () => {
    expect(await coercionErrors(source, { input: { sectionQuotas: { local: 10, tech: null } } }, rootValue)).toEqual([]);
  });

  test('the guard is armed — an unknown section is refused', async () => {
    const errors = await coercionErrors(source, { input: { sectionQuotas: { sports: 3 } } }, rootValue);
    expect(errors.join(' ')).toMatch(/"sports" is not defined by type "NewsSectionQuotasInput"/);
  });

  // newsgeek (2026-10-11): NewsSectionQuotasInput.around (Around Arkansas).
  test('an around quota coerces cleanly', async () => {
    expect(await coercionErrors(source, { input: { sectionQuotas: { around: 3, state: null } } }, rootValue)).toEqual([]);
  });

  // newsgeek (2026-10-11): NewsPrefsInput.openInNewTab, sent by Settings → Reading
  // as `{ input: { openInNewTab: <the switch> } }`, nothing else.
  test('openInNewTab coerces cleanly', async () => {
    expect(await coercionErrors(source, { input: { openInNewTab: false } }, rootValue)).toEqual([]);
  });

  test('the guard is armed — a misspelt window flag is refused', async () => {
    const errors = await coercionErrors(source, { input: { openInNewWindow: false } }, rootValue);
    expect(errors.join(' ')).toMatch(/"openInNewWindow" is not defined by type "NewsPrefsInput"/);
  });

  test('a reader link id is read-only — NewsReaderLinkInput still has no id', () => {
    const input = typeDefs.definitions.find((d) => d.kind === 'InputObjectTypeDefinition' && d.name.value === 'NewsReaderLinkInput');
    const output = typeDefs.definitions.find((d) => d.kind === 'ObjectTypeDefinition' && d.name.value === 'NewsReaderLink');
    expect(input.fields.map((f) => f.name.value)).toEqual(['label', 'template']);
    expect(output.fields.map((f) => f.name.value)).toEqual(['id', 'label', 'template']);
  });
});

describe('FitnessMedicationInput accepts what Medications.jsx actually sends', () => {
  test('a schedule coerces, on add and on an edit that says which day it is', async () => {
    const input = { display_name: 'Ozempic', times_of_day: [], schedule_kind: 'some_days', schedule_days: ['mon'], suggested_indications: [], user_indications: [] };
    expect(await coercionErrors(FIXTURES['Mutation.addFitnessMedication'].source, { input })).toEqual([]);
    expect(await coercionErrors(
      'mutation ($id: ID!, $input: FitnessMedicationInput!, $as_of: String) { updateFitnessMedication(id: $id, input: $input, as_of: $as_of) { id } }',
      { id: 'med1', input, as_of: '2026-12-28' },
    )).toEqual([]);
  });

  test('an empty suggested_indications coerces too — the common case', async () => {
    // The value being `[]` is exactly why this went unnoticed as "probably
    // harmless". It is not: the field's presence is what breaks it.
    const errors = await coercionErrors(FIXTURES['Mutation.addFitnessMedication'].source, {
      input: { display_name: 'Vitamin D', suggested_indications: [] },
    });
    expect(errors).toEqual([]);
  });

  test('the guard is armed — a genuinely unknown field is still refused', async () => {
    const errors = await coercionErrors(FIXTURES['Mutation.addFitnessMedication'].source, {
      input: { display_name: 'Metformin', not_a_real_field: 1 },
    });
    expect(errors.join(' ')).toMatch(/not_a_real_field.*is not defined by type/);
  });

  test('suggested_indications is readable as well as writable', () => {
    // Write-only or read-only is the asymmetry that starts this class of bug.
    const output = typeDefs.definitions.find(
      (d) => d.kind === 'ObjectTypeDefinition' && d.name.value === 'FitnessMedication'
    );
    const input = typeDefs.definitions.find(
      (d) => d.kind === 'InputObjectTypeDefinition' && d.name.value === 'FitnessMedicationInput'
    );
    const names = (def) => def.fields.map((f) => f.name.value);
    expect(names(output)).toContain('suggested_indications');
    expect(names(input)).toContain('suggested_indications');
  });
});
