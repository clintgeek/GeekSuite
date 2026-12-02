/**
 * Where things stand (2026-12-02).
 *
 * The playtest of 2026-12-01 read well and did not hold together: the boy was
 * in the truck, then behind a stranger, then being asked after as someone
 * else's; the truck ran dry in the opening, drove on turn 1, was switched off
 * on turn 2 and idled on turn 6; and a nine-year-old produced a badge reading
 * "Core Systems Architect" against a plan that made him the engineer's son.
 * The cases below are those. No database, no network, no model.
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import aiService from '../services/aiService.js';
import sceneLedgerService, { ledgerOf, MAX_THINGS } from '../services/sceneLedgerService.js';
import gameMasterService from '../services/gameMasterService.js';
import directorService, { directorState } from '../services/directorService.js';
import contextService from '../services/contextService.js';
import stateCommitService from '../services/stateCommitService.js';
import stateExtractionService from '../services/stateExtractionService.js';
import authorService from '../services/authorService.js';
import canonQueryService from '../services/canonQueryService.js';
import Story from '../models/Story.js';
import storyController from '../controllers/storyController.js';

const seq = (...values) => { let i = 0; return () => (i < values.length ? values[i++] : 0.99); };

const PLAN = () => ({
  truths: [
    { id: 'truth_1', question: 'Who is the boy?', answer: 'He is the son of the Callaway lead engineer.', clues: ['A tracker sewn into his jacket.', 'He fears sirens.'] }
  ],
  fronts: [],
  cast: [
    { name: 'The Kid', role: 'Companion', want: 'Safety.', voice: 'silent', secret: 'He knows what is on the drive.' },
    { name: 'Sarah', role: 'Scavenger', want: 'Food.', voice: 'raspy', secret: '' }
  ],
  situations: [],
  hooks: []
});

const makeStory = (overrides = {}) => ({
  _id: 'story-ledger',
  userId: 'u1',
  title: 'The Reboot',
  genre: 'Post-Apocalyptic',
  worldState: { setting: 'Missouri', currentSituation: 'At the bridge', currentLocationName: 'Moreau River Bridge', turnNumber: 3 },
  aiContext: { storyTone: 'gritty', technologyLevel: 'modern' },
  characters: [
    { name: 'Johnathan', isPlayer: true, status: 'alive', description: 'an electrician', skills: [], inventory: [{ name: 'Shotgun', quantity: 1 }], conditions: [] },
    { name: 'The Kid', isPlayer: false, status: 'alive', description: 'Companion', locationName: '' },
    { name: 'Sarah', isPlayer: false, status: 'alive', description: 'Scavenger', locationName: 'somewhere else entirely' }
  ],
  locations: [{ name: 'Moreau River Bridge', description: 'a blocked span', state: 'intact' }],
  storyThreads: [],
  storyState: { establishedFacts: [], canonAlerts: [] },
  storySummaries: [],
  events: [],
  diceResults: [],
  stats: { totalInteractions: 2 },
  gm: {
    version: 1, source: 'model', bible: null, plan: PLAN(), director: null,
    scene: {
      place: 'beside the 4x4 at the north end of the Moreau bridge',
      with: ['The Kid'],
      people: [{ name: 'Sarah', where: 'standing in the ditch by the jackknifed semi', turn: 1 }],
      things: [{ name: "Jim's 4x4", state: 'out of fuel, engine dead', where: 'north end of the bridge', turn: 1 }],
      turn: 1
    }
  },
  ...overrides
});

describe('the ledger', () => {
  test('a companion the author named starts at the player\'s side', () => {
    const story = makeStory({ gm: undefined, characters: [] });
    const written = authorService.fallbackPlan({ prompt: 'A man and a kid.', answers: '' });
    written.plan.cast = [{ name: 'The Kid', role: 'Companion', want: 'Safety', voice: 'silent', secret: '' }, { name: 'Sarah', role: 'Scavenger', want: 'Food', voice: 'raspy', secret: '' }];
    authorService.applyToStory(story, written, { prompt: 'A man and a kid.', answers: '' });
    assert.deepEqual(ledgerOf(story).with, ['The Kid'], 'the companion, and not the stranger');
  });

  test('a turn names only what changed; the rest stays as recorded', () => {
    const story = makeStory();
    const changed = sceneLedgerService.apply(story, { place: 'in the drainage ditch under the bridge', with: ['the kid'] }, { turn: 4 });
    const s = story.gm.scene;
    assert.equal(changed, 1);
    assert.equal(s.place, 'in the drainage ditch under the bridge');
    assert.deepEqual(s.with, ['The Kid'], 'same person, the spelling on record');
    assert.equal(s.things[0].state, 'out of fuel, engine dead', 'the truck was not mentioned and has not changed');
    assert.equal(s.people[0].where, 'standing in the ditch by the jackknifed semi');
  });

  test('an absent "with" leaves the companion where he was', () => {
    const story = makeStory();
    sceneLedgerService.apply(story, { place: 'the tree line' }, { turn: 4 });
    assert.deepEqual(story.gm.scene.with, ['The Kid']);
  });

  test('a companion the scribe merely forgot to list is still there (2026-12-02: "left behind at the culvert")', () => {
    const story = makeStory();
    // The opening that put a stranger in the passenger seat and never mentioned the boy.
    sceneLedgerService.apply(story, { place: 'in the truck outside Kingdom City', with: ['Sarah'] }, { turn: 1 });
    assert.deepEqual(story.gm.scene.with, ['The Kid', 'Sarah'], 'missing from the list is not gone');
    sceneLedgerService.apply(story, { place: 'the far bank', with: [] }, { turn: 9 });
    assert.deepEqual(story.gm.scene.with, ['The Kid', 'Sarah']);
  });

  test('he leaves when the scribe says where he went, and that is what is kept', () => {
    const story = makeStory();
    sceneLedgerService.apply(story, { with: [], people: [{ name: 'The Kid', where: 'ran into the thicket uphill' }] }, { turn: 9 });
    assert.equal(story.gm.scene.people.find((p) => p.name === 'The Kid').where, 'ran into the thicket uphill');
  });

  test('a person marked "gone" comes off the list', () => {
    const story = makeStory();
    assert.equal(sceneLedgerService.apply(story, { people: [{ name: 'Sarah', where: 'gone' }] }, { turn: 9 }), 1);
    assert.deepEqual(story.gm.scene.people, []);
  });

  test('nobody is in two places: joining the player removes them from elsewhere', () => {
    const story = makeStory();
    sceneLedgerService.apply(story, { with: ['The Kid', 'Sarah'], people: [{ name: 'Sarah', where: 'in the ditch' }] }, { turn: 5 });
    const s = story.gm.scene;
    assert.deepEqual(s.with, ['The Kid', 'Sarah']);
    assert.ok(!s.people.some((p) => p.name === 'Sarah'));
  });

  test('the player and the dead are never "with you"', () => {
    const story = makeStory();
    story.characters.find((c) => c.name === 'Sarah').status = 'dead';
    sceneLedgerService.apply(story, { with: ['Johnathan', 'Sarah', 'The Kid'] }, { turn: 5 });
    assert.deepEqual(story.gm.scene.with, ['The Kid']);
  });

  test('a thing is found under a looser name, and updated rather than doubled', () => {
    const story = makeStory();
    sceneLedgerService.apply(story, { things: [{ name: 'the 4x4', state: 'refuelled, engine running' }] }, { turn: 6 });
    const things = story.gm.scene.things;
    assert.equal(things.length, 1);
    assert.equal(things[0].state, 'refuelled, engine running');
    assert.equal(things[0].where, 'north end of the bridge', 'a state change does not erase where it is');
  });

  test('names match by whole words: the Kid is not the Kid\'s father', () => {
    const story = makeStory();
    sceneLedgerService.apply(story, { with: [], people: [{ name: "The Kid's father", where: 'at the plant, six weeks ago' }] }, { turn: 7 });
    assert.deepEqual(story.gm.scene.with, ['The Kid'], 'a relative being somewhere is not the boy leaving');
    assert.ok(story.gm.scene.people.some((p) => p.name === "The Kid's father"));
  });

  test('the list of things is capped, newest kept', () => {
    const story = makeStory();
    for (let i = 0; i < MAX_THINGS + 4; i += 1) {
      sceneLedgerService.apply(story, { things: [{ name: `crate number ${i}`, state: 'sealed' }] }, { turn: 10 + i });
    }
    const names = story.gm.scene.things.map((t) => t.name);
    assert.equal(names.length, MAX_THINGS);
    assert.ok(names.includes(`crate number ${MAX_THINGS + 3}`));
    assert.ok(!names.includes("Jim's 4x4"), 'the oldest untouched entry is the one dropped');
  });

  test('garbage changes nothing', () => {
    const story = makeStory();
    const before = JSON.stringify(story.gm.scene);
    assert.equal(sceneLedgerService.apply(story, null), 0);
    assert.equal(sceneLedgerService.apply(story, 'the bridge'), 0);
    assert.equal(sceneLedgerService.apply(story, { place: '', with: 'everyone', people: [{ name: 'x' }, null], things: [{ state: 'broken' }, { name: 'y' }] }), 0);
    assert.equal(JSON.stringify(story.gm.scene), before);
  });

  test('the commit step applies the scribe\'s ledger, after deaths', () => {
    const story = makeStory();
    const report = stateCommitService.applyProposal(story, {
      characterUpdates: [{ name: 'The Kid', status: 'dead' }],
      ledger: { place: 'the river bank', with: ['The Kid'], things: [{ name: 'Shotgun', state: 'lost in the river', where: 'the Moreau river' }] }
    }, { presentCharacterNames: ['The Kid'], turn: 12 });
    assert.ok(report.applied >= 2);
    assert.equal(story.gm.scene.place, 'the river bank');
    assert.deepEqual(story.gm.scene.with, [], 'someone who died this turn is not kept at the player\'s side');
    assert.ok(story.gm.scene.things.some((t) => t.name === 'Shotgun' && t.state === 'lost in the river'));
  });

  test('the scribe is shown the record and its proposal keeps the ledger', () => {
    const prompt = stateExtractionService.buildExtractionPrompt(makeStory(), 'I wait', 'Nothing moves.', {});
    assert.match(prompt, /WHERE THINGS STAND \(the engine's record BEFORE this turn\):\nYou are: beside the 4x4/);
    assert.match(prompt, /Thing: Jim's 4x4 — out of fuel, engine dead/);
    const parsed = stateExtractionService.parseProposal('{"ledger":{"place":"the ditch","with":["The Kid"]}}');
    assert.deepEqual(parsed.ledger, { place: 'the ditch', with: ['The Kid'] });
    assert.equal(stateExtractionService.parseProposal('{"ledger":["x"]}').ledger, null);
  });
});

describe('the narrator is shown where things stand', () => {
  test('every turn, whatever the player typed — the dead truck is not left to a relevance score', async () => {
    const story = makeStory();
    // "I press on" matched nothing about fuel on 2026-12-01, and the truck drove.
    const { user } = await contextService.buildTurnContext(story, 'I press on, carefully.');
    assert.match(user, /=== WHERE THINGS STAND/);
    assert.match(user, /With you: The Kid/);
    assert.match(user, /Thing: Jim's 4x4 — out of fuel, engine dead; north end of the bridge/);
    assert.match(user, /Elsewhere: Sarah — standing in the ditch/);
    assert.ok(user.indexOf('=== WHERE THINGS STAND') < user.indexOf('=== PLAYER ACTION ==='), 'read just before the action it constrains');
    assert.ok(user.indexOf('=== WHERE THINGS STAND') > user.indexOf('=== RECENT STORY'), 'and after the recent story, so it is the fresher of the two');
  });

  test('the companion is in CHARACTERS PRESENT though his location string is empty', async () => {
    const story = makeStory();
    // Sarah is named, so the "nobody is here yet" fallback does not run and
    // only the ledger can put the boy in the scene.
    const { user, turnContext } = await contextService.buildTurnContext(story, '"Sarah, wait."');
    assert.ok(turnContext.presentCharacterNames.includes('The Kid'));
    assert.match(user, /CHARACTERS PRESENT IN SCENE[\s\S]*The Kid \[alive\]/);
  });

  test('a story with no ledger gets no empty section', async () => {
    const story = makeStory();
    delete story.gm.scene;
    const { user } = await contextService.buildTurnContext(story, 'I wait.');
    assert.ok(!user.includes('WHERE THINGS STAND'));
  });

  test('the rules name the record and forbid going along with a false premise', () => {
    const system = contextService.buildSystem(makeStory());
    assert.match(system, /WHERE THINGS STAND is the engine's record/);
    assert.match(system, /out of fuel does not move, idle or start/);
    assert.match(system, /never invent evidence that settles one/);
  });
});

describe('the referee checks the premise', () => {
  const realFeature = aiService.feature;
  afterEach(() => { aiService.feature = realFeature; });

  test('the referee is shown the record and what is carried', async () => {
    let sent = null;
    aiService.feature = async (name, payload) => { sent = payload; return { ok: true, data: { premise: 'ok', kind: 'look', roll: false, stake: '' } }; };
    await gameMasterService.prepareTurn(makeStory(), 'I look around', { turn: 4, rng: seq(0.99) });
    const user = sent.messages[1].content;
    assert.match(user, /WHERE THINGS STAND:\nYou are: beside the 4x4/);
    assert.match(user, /Jim's 4x4 — out of fuel, engine dead/);
    assert.match(user, /CARRYING: Shotgun x1/);
    assert.match(sent.messages[0].content, /Premise comes first/);
  });

  test('driving the dead truck: no roll, and the narrator is told the fact first (2026-12-01, turn 1)', async () => {
    aiService.feature = async () => ({ ok: true, data: { premise: 'wrong', correction: 'The truck is out of fuel and its engine is already dead.', kind: 'move', roll: true, difficulty: 'normal', stake: 'they see you' } });
    const story = makeStory();
    const turn = await gameMasterService.prepareTurn(story, 'I nudge the truck forward', { turn: 4, rng: seq(0.5, 0.99) });
    assert.equal(turn.check, null, 'an action that cannot happen is not rolled for');
    assert.equal(turn.beat.premise, 'The truck is out of fuel and its engine is already dead.');
    assert.match(turn.beat.text, /^THE PLAYER'S ACTION ASSUMES SOMETHING THAT IS NOT SO\. The fact: The truck is out of fuel/);
    const { user } = await contextService.buildTurnContext(story, 'I nudge the truck forward', { beat: turn.beat });
    assert.match(user.slice(user.indexOf('=== THIS TURN')), /ASSUMES SOMETHING THAT IS NOT SO/);
  });

  test('a "wrong" with no correction is not acted on', async () => {
    aiService.feature = async () => ({ ok: true, data: { premise: 'wrong', correction: '  ', kind: 'talk', roll: false, stake: '' } });
    const turn = await gameMasterService.prepareTurn(makeStory(), 'I ask her name', { turn: 4, rng: seq(0.99) });
    assert.equal(turn.ruling.premise, 'ok');
    assert.ok(!turn.beat.text.includes('NOT SO'));
  });

  test('an ordinary action is untouched, and the keyword stand-in never cries wrong', async () => {
    aiService.feature = async () => ({ ok: true, data: { premise: 'ok', correction: 'ignored', kind: 'action', roll: true, difficulty: 'normal', stake: 'noise' } });
    const turn = await gameMasterService.prepareTurn(makeStory(), 'I force the door', { turn: 4, rng: seq(0.5, 0.99) });
    assert.ok(turn.check, 'still rolled');
    assert.equal(turn.ruling.correction, '');
    assert.ok(!turn.beat.premise);
    assert.equal(gameMasterService.ruleByKeyword('I drive the truck away').premise, 'ok');
  });
});

describe('answers come from the plan', () => {
  test('the narrator sees what has come out about a mystery, and never the answer', async () => {
    const story = makeStory();
    directorState(story).clues.truth_1 = 1;
    const { user } = await contextService.buildTurnContext(story, 'Who are you?');
    assert.match(user, /Who is the boy\?\n\s+Come out so far: A tracker sewn into his jacket\./);
    assert.ok(!user.includes('He fears sirens'), 'a clue not yet given is not shown');
    assert.ok(!user.includes('lead engineer'), 'the answer is not shown');
  });

  test('no answer while a clue is still to come', () => {
    const story = makeStory();
    const d = directorState(story);
    d.clues.truth_1 = 1;
    assert.equal(directorService.revealFor(story, d), null);
  });

  test('once every clue is out, the answer is given in the author\'s words — once', () => {
    const story = makeStory();
    const d = directorState(story);
    d.clues.truth_1 = 2;
    const move = directorService.revealFor(story, d);
    assert.equal(move.move, 'reveal:truth_1');
    assert.match(move.text, /The answer is exactly this[^:]*: He is the son of the Callaway lead engineer\./);
    assert.deepEqual(d.revealed, ['truth_1']);
    assert.equal(directorService.revealFor(story, d), null, 'not twice');
  });

  test('a critical success with every clue out earns the answer', () => {
    const story = makeStory();
    directorState(story).clues.truth_1 = 2;
    const beat = directorService.direct(story, { check: { outcome: 'critical' }, ruling: { kind: 'look', stake: '' }, turn: 9, rng: seq(0.99) });
    assert.equal(beat.move, 'reveal:truth_1');
    assert.match(beat.text, /son of the Callaway lead engineer/);
  });

  test('after that the answer stays in front of the narrator as established', async () => {
    const story = makeStory();
    const d = directorState(story);
    d.clues.truth_1 = 2;
    directorService.revealFor(story, d);
    const { user } = await contextService.buildTurnContext(story, 'I wait.');
    assert.match(user, /ANSWERED \(established — never contradict\): He is the son of the Callaway lead engineer\./);
  });
});

describe('speech is not a question to the engine', () => {
  test('a quoted line reaches the game master (2026-12-02, turn 3 was answered with a canon card)', () => {
    assert.equal(canonQueryService.isCanonQuery('"We don\'t want trouble. What do you want, and what do you know about the road south?"'), false);
    assert.equal(canonQueryService.isCanonQuery('“What does Marta know about the gate?”'), false, 'curly quotes too');
    assert.equal(canonQueryService.isCanonQuery('What do you know about the road south?'), false, '"you" is someone in the scene');
  });

  test('a real question to the engine is still one', () => {
    assert.equal(canonQueryService.isCanonQuery('What does Marta know about the gate?'), true);
    assert.equal(canonQueryService.isCanonQuery('What do we actually know about the truck?'), true);
    assert.equal(canonQueryService.isCanonQuery('/recall the truck'), true);
  });
});

describe('the opening scene', () => {
  const real = { writePlan: authorService.writePlan, generate: aiService.generateStoryResponse, extract: stateExtractionService.extractChanges };
  afterEach(() => {
    authorService.writePlan = real.writePlan;
    aiService.generateStoryResponse = real.generate;
    stateExtractionService.extractChanges = real.extract;
  });

  test('the companion is named to the narrator, and survives an opening that forgets him', async () => {
    const brief = 'I am driving south. There is a kid with me who has not said a word.';
    const story = new Story({
      userId: 'u1', title: 'The Reboot', genre: 'Post-Apocalyptic',
      worldState: { setting: 'To be determined', currentSituation: 'Story setup in progress' },
      aiContext: { lastPrompt: brief, storyTone: 'gritty', technologyLevel: 'modern' },
      status: 'setup',
      stats: { totalInteractions: 0, totalDiceRolls: 0, lastActive: new Date() },
      events: [{ type: 'narrative', description: `Story Setup: ${brief}`, timestamp: new Date() }]
    });
    story.save = async function save() { return this; };

    authorService.writePlan = async (b) => {
      const written = authorService.fallbackPlan(b);
      written.pc = { ...written.pc, name: 'Johnathan' };
      written.plan.cast = [
        { name: 'The Kid', role: 'Companion', want: 'Safety', voice: 'silent', secret: '' },
        { name: 'Sarah', role: 'Scavenger', want: 'Water', voice: 'raspy', secret: '' }
      ];
      return written;
    };
    let pack = null;
    aiService.generateStoryResponse = async (_s, _i, _d, _t, _c, p) => { pack = p; return { content: 'Sarah claws at the passenger door. Three men step out of the pines.' }; };
    // The scribe reads an opening that never mentions the boy.
    stateExtractionService.extractChanges = async () => ({ proposal: stateExtractionService.sanitizeProposal({ ledger: { place: 'in the truck outside Kingdom City', with: ['Sarah'] } }), modelUsed: null });

    const res = await storyController.runTurn({ headers: {}, body: {} }, story, { userInput: 'Gritty. No magic.', clientId: 'open-1' });
    assert.ok(res.body.aiResponse, JSON.stringify(res.body).slice(0, 200));
    assert.match(pack.user, /=== WITH YOU[^\n]*\nThe Kid\n/);
    assert.match(pack.user, /The Kid is with the player, as the player described, and must be seen in this scene/);
    assert.match(pack.user, /Someone new is in the scene: Sarah/);
    assert.deepEqual(story.gm.scene.with, ['The Kid', 'Sarah'], 'he is still at the player\'s side');
    assert.ok(!story.gm.scene.people.some((p) => p.name === 'The Kid'));
  });
});

describe('the author\'s hooks', () => {
  test('a sentence lifted from the brief is not a thread; a short question is', () => {
    const prompt = 'Six weeks ago the Callaway reactor went up and took the grid with it. I am Johnathan, an electrician.';
    const clean = authorService.sanitize({
      bible: { premise: 'A man crosses a dead state.', tone: 'gritty', setting: 'Missouri' },
      pc: { name: 'Johnathan', description: 'an electrician', goal: 'reach Springfield', traits: [], gear: [] },
      plan: {
        truths: [{ question: 'Who is the kid?', answer: 'The engineer\'s son.', clues: ['a', 'b', 'c'] }],
        fronts: [], cast: [], situations: ['A blocked bridge.'],
        hooks: ['Six weeks ago the Callaway reactor went up and took the grid with it.', 'Who is the kid?', 'Reach my family near Springfield']
      }
    }, { prompt, answers: '' });
    assert.deepEqual(clean.plan.hooks, ['Who is the kid?', 'Reach my family near Springfield']);
  });
});
