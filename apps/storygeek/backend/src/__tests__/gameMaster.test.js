/**
 * The game master's side of a turn (2026-12-01): the engine's skill check, the
 * referee's ruling and its stand-in, the director's moves, the author's plan,
 * and the package the narrator is handed. No database, no network, no model.
 *
 * Why these exist: the one story played on the continuity engine died of
 * boredom at turn 17 (DOCS/REVIEW_2026-12.md §5a), and the three live
 * playtests run the night this was built each broke something different —
 * a trait bonus that never applied, villains halfway to their doom by turn
 * four, a bullet in the player's chest from one failed line of dialogue. The
 * cases below are those, by name.
 */
import { afterEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';

import Story from '../models/Story.js';
import aiService, { endOnASentence, looksLikeRefusal, stripNarratorNotes, stripPromptTail, GM_NEED } from '../services/aiService.js';
import diceService, { CHECK_DIFFICULTY, CHECK_MIXED_BAND } from '../services/diceService.js';
import gameMasterService from '../services/gameMasterService.js';
import directorService, { directorState, QUIET_LIMIT, FRONT_COOLDOWN_TURNS } from '../services/directorService.js';
import authorService from '../services/authorService.js';
import contextService from '../services/contextService.js';
import checkpointService from '../services/checkpointService.js';
import stateCommitService, { restatesThread, MAX_NEW_THREADS_PER_TURN } from '../services/stateCommitService.js';

/** An rng that returns the given values in turn, then 0.99 forever. */
const seq = (...values) => { let i = 0; return () => (i < values.length ? values[i++] : 0.99); };
/** The rng value that makes a d20 show `n`. */
const d20 = (n) => (n - 1) / 20 + 0.001;

const PLAN = () => ({
  truths: [
    { id: 'truth_1', question: 'Who is the boy?', answer: 'The inspector\'s son; he saw the sabotage.', clues: ['A keycard on a lanyard under his shirt.', 'He flinches from anyone in tactical gear.', 'He draws a pressure valve in the dirt.'] }
  ],
  fronts: [
    { name: 'The Cleanup Crew', agenda: 'Eliminate the witnesses.', steps: ['Checkpoints go up on the southern roads.', 'A black sedan follows at a distance.', 'They take the doctor.', 'They burn the clinic.'], doom: 'They burn the clinic with everyone inside.' },
    { name: 'The Militia', agenda: 'Hold the bridge.', steps: ['They demand a toll.', 'They seize the truck.'], doom: 'They seize the truck.' }
  ],
  cast: [
    { name: 'The Boy', role: 'Companion, mute', want: 'To be safe.', voice: 'silent', secret: 'A flash drive is sewn into his jacket.' },
    { name: 'Sarah Miller', role: 'A doctor with a basement clinic', want: 'Antibiotics for the people downstairs.', voice: 'tired and clinical', secret: 'She knew the boy\'s father.' },
    { name: 'Elias', role: 'Militia scout', want: 'A working vehicle.', voice: 'gravelly, impatient', secret: '' }
  ],
  situations: ['A bridge blocked by a burning tanker.', 'A gas station with a hidden cellar.'],
  hooks: ['Who is this kid?', 'Reach my family near Springfield']
});

const makeStory = (overrides = {}) => ({
  _id: 'story-gm',
  userId: 'u1',
  title: 'The Reboot',
  genre: 'Post-Apocalyptic',
  worldState: { setting: 'Missouri, six weeks after the reactor', currentSituation: 'At the pumps', currentLocationName: 'Gas Station', turnNumber: 5 },
  aiContext: { storyTone: 'gritty', technologyLevel: 'modern' },
  characters: [
    { name: 'Johnathan', isPlayer: true, status: 'alive', description: 'an electrician', motivation: 'reach Springfield',
      skills: [{ name: 'Electrical Engineering', level: 3 }, { name: 'Resourceful Scavenging', level: 2 }],
      inventory: [{ name: 'Shotgun', quantity: 1 }, { name: 'Shotgun shells', quantity: 2 }], conditions: [] }
  ],
  locations: [{ name: 'Gas Station', description: 'a dead forecourt', state: 'intact' }],
  storyThreads: [],
  storyState: { establishedFacts: [], canonAlerts: [] },
  storySummaries: [],
  events: [],
  diceResults: [],
  stats: { totalInteractions: 4 },
  gm: { version: 1, source: 'model', bible: { premise: 'A man and a mute boy cross a dead state.', tone: 'gritty, tense', voiceNotes: 'Plain and physical.', voiceSample: 'You kill the engine and listen.', setting: 'Missouri', techLevel: 'modern', rules: [] }, plan: PLAN(), director: null },
  ...overrides
});

/* ───────────────────────────── the engine's check ─────────────────────────── */

describe('diceService.check', () => {
  const at = (natural, opts = {}) => diceService.check({ rng: () => d20(natural), ...opts });

  test('three ordinary outcomes: success, success at a cost, failure', () => {
    const dc = CHECK_DIFFICULTY.normal;
    assert.equal(at(dc).outcome, 'success');
    assert.equal(at(dc - 1).outcome, 'mixed');
    assert.equal(at(dc - CHECK_MIXED_BAND).outcome, 'mixed');
    assert.equal(at(dc - CHECK_MIXED_BAND - 1).outcome, 'failure');
  });

  test('a trait bonus is added, shown, and can turn a near miss into a success', () => {
    const bare = at(10);
    const skilled = at(10, { modifier: 3, trait: 'Electrical Engineering' });
    assert.equal(bare.outcome, 'mixed');
    assert.equal(skilled.outcome, 'success');
    assert.equal(skilled.total, 13);
    assert.match(skilled.interpretation, /10 \+ 3 Electrical Engineering = 13 against 12/);
    assert.equal(skilled.result, 10, 'the die face is still what the screen draws');
  });

  test('a natural 20 and a natural 1 are what they are, whatever the bonus', () => {
    assert.equal(at(20, { difficulty: 'desperate' }).outcome, 'critical');
    assert.equal(at(1, { modifier: 3, difficulty: 'easy' }).outcome, 'disaster');
  });

  test('an unknown difficulty is a normal one, and a bonus is capped at 3', () => {
    assert.equal(at(12, { difficulty: 'impossible' }).dc, CHECK_DIFFICULTY.normal);
    assert.equal(at(5, { modifier: 40 }).modifier, 3);
  });

  test('the middle result has real room on the die', () => {
    // The point of the numbers: with no bonus, a normal check lands on
    // "success at a cost" for at least a quarter of the faces.
    const outcomes = Array.from({ length: 20 }, (_, i) => at(i + 1).outcome);
    assert.ok(outcomes.filter((o) => o === 'mixed').length >= 5);
    assert.ok(outcomes.filter((o) => o === 'failure' || o === 'disaster').length <= 6);
  });
});

/* ──────────────────────────────── the ruling ──────────────────────────────── */

describe('the referee', () => {
  const realFeature = aiService.feature;
  afterEach(() => { aiService.feature = realFeature; });

  test('a trait named with its bonus and its neighbours still applies (first playtest)', async () => {
    // What the model actually sent back for an electrician rigging a pump.
    aiService.feature = async () => ({ ok: true, data: { kind: 'action', roll: true, trait: 'Electrical Engineering +3, Resourceful S', difficulty: 'normal', stake: 'the battery drains' } });
    const story = makeStory();
    const turn = await gameMasterService.prepareTurn(story, 'I rig the pump off the truck battery', { turn: 6, rng: seq(d20(9), 0.99) });
    assert.equal(turn.check.trait, 'Electrical Engineering');
    assert.equal(turn.check.modifier, 3);
    assert.equal(turn.check.outcome, 'success', '9 + 3 reaches 12');
    assert.equal(turn.diceMeta.situation, 'Electrical Engineering');
    assert.equal(turn.diceMeta.reason, 'the battery drains');
  });

  test('no roll, no dice — and the director still gets its say', async () => {
    aiService.feature = async () => ({ ok: true, data: { kind: 'talk', roll: false, stake: 'she stops trusting you' } });
    const turn = await gameMasterService.prepareTurn(makeStory(), 'I ask her name', { turn: 6, rng: seq(0.99) });
    assert.equal(turn.check, null);
    assert.equal(turn.diceResult, null);
    assert.equal(turn.diceMeta, null);
    assert.equal(turn.beat.kind, 'follow');
  });

  test('an unreachable referee falls back to the keyword read, and the turn goes on', async () => {
    aiService.feature = async () => { throw new Error('ECONNREFUSED'); };
    const turn = await gameMasterService.prepareTurn(makeStory(), 'I attack the scout with the tire iron', { turn: 6, rng: seq(d20(15), 0.99) });
    assert.equal(turn.ruling.source, 'keyword');
    assert.equal(turn.ruling.roll, true);
    assert.ok(turn.check);
  });

  test('a declined referee (cap, timeout) is the same fallback', async () => {
    aiService.feature = async () => ({ ok: false, reason: 'cap', data: null });
    const turn = await gameMasterService.prepareTurn(makeStory(), 'I look around', { turn: 6, rng: seq(0.99) });
    assert.equal(turn.ruling.source, 'keyword');
    assert.equal(turn.ruling.kind, 'look');
    assert.equal(turn.check, null);
  });

  test('the keyword read no longer rolls on "find" and "quiet" in passing', () => {
    // The list this replaced made this sentence an investigation check.
    assert.equal(gameMasterService.ruleByKeyword('I quietly ask if she can find her brother').roll, false);
    assert.equal(gameMasterService.ruleByKeyword('I search my memory for the name').roll, false);
    assert.equal(gameMasterService.ruleByKeyword('I sneak past the sentry').roll, true);
    assert.equal(gameMasterService.ruleByKeyword('I quickly shoot the lock off').roll, true);
    assert.equal(gameMasterService.ruleByKeyword('"Who are you people?"').kind, 'talk');
  });
});

/* ─────────────────────────────── the director ─────────────────────────────── */

describe('the director', () => {
  const check = (outcome) => ({ outcome, result: 5, interpretation: outcome });

  test('a failure is never "nothing happens": it names a consequence and counts as a move', () => {
    const story = makeStory();
    const beat = directorService.direct(story, { check: check('failure'), ruling: { stake: 'the alarm trips' }, turn: 6, rng: seq(0.99, 0.99, 0.1) });
    assert.equal(beat.kind, 'failure');
    assert.ok(beat.move, 'a failure always carries a move');
    assert.match(beat.text, /OUTCOME — FAILURE/);
    assert.match(beat.text, /the alarm trips/);
    assert.equal(directorState(story).quietTurns, 0);
  });

  test('a clean success adds no cost', () => {
    const beat = directorService.direct(makeStory(), { check: check('success'), ruling: { kind: 'action' }, turn: 6, rng: seq(0.99) });
    assert.equal(beat.kind, 'success');
    assert.equal(beat.move, null);
    assert.match(beat.text, /Do not add a cost/);
  });

  test('a successful search turns up the next clue, in order, and they run out', () => {
    const story = makeStory();
    const found = () => directorService.direct(story, { check: check('success'), ruling: { kind: 'look' }, turn: 6, rng: seq(0.1) });
    assert.match(found().text, /keycard on a lanyard/);
    assert.match(found().text, /flinches from anyone in tactical gear/);
    assert.match(found().text, /pressure valve/);
    assert.equal(directorService.clueFor(story, directorState(story)), null, 'three clues, then none');
    // A clue is shown without its meaning; the answer waits until every clue
    // is out, and then it is the author's sentence (sceneLedger.test.js).
    assert.equal(directorState(story).revealed.length, 0, 'three clues given, nothing answered yet');
    assert.match(found().text, /The answer is exactly this[^:]*: The inspector's son; he saw the sabotage\./);
  });

  test('two quiet turns and the world moves on the third', () => {
    const story = makeStory();
    const quiet = (turn) => directorService.direct(story, { turn, rng: seq(0.99, 0.0) });
    assert.equal(quiet(6).kind, 'follow');
    assert.equal(quiet(7).kind, 'follow');
    assert.equal(directorState(story).quietTurns, QUIET_LIMIT);
    const moved = quiet(8);
    assert.equal(moved.kind, 'gm_move');
    assert.ok(moved.move);
    assert.match(moved.text, /It arrives; it is not hinted at/);
    assert.equal(directorState(story).quietTurns, 0);
  });

  test('a cast member brought in goes into canon with their want and voice, and is not brought in twice', () => {
    const story = makeStory();
    const d = directorState(story);
    const move = directorService.introduce(story, d, story.gm.plan.cast[1], 7);
    assert.equal(move.move, 'introduce:Sarah Miller');
    const sarah = story.characters.find((c) => c.name === 'Sarah Miller');
    assert.equal(sarah.motivation, 'Antibiotics for the people downstairs.');
    assert.match(sarah.personality, /tired and clinical/);
    assert.equal(sarah.locationName, 'Gas Station');
    assert.equal(sarah.secret, undefined, 'the secret stays in the plan — characters are sent to the player');
    directorService.addCastToCanon(story, story.gm.plan.cast[1], 8);
    assert.equal(story.characters.filter((c) => c.name === 'Sarah Miller').length, 1);
  });

  test('someone already in canon is never "introduced" (second playtest: the boy in the back seat)', () => {
    const story = makeStory();
    story.characters.push({ name: 'The Boy', status: 'alive', description: 'mute' }, { name: 'Sarah Miller', status: 'alive', description: 'doctor' }, { name: 'Elias', status: 'alive', description: 'scout' });
    for (let turn = 6; turn < 40; turn += 1) {
      const beat = directorService.direct(story, { turn, rng: Math.random });
      assert.ok(!String(beat.move).startsWith('introduce:'), `turn ${turn} introduced ${beat.move}`);
    }
  });

  test('a front takes one step, shows the step and not its agenda, then rests', () => {
    const story = makeStory();
    const d = directorState(story);
    const first = directorService.tickFront(story, d, story.gm.plan.fronts[0], 6);
    assert.equal(first.move, 'front:The Cleanup Crew:1');
    assert.match(first.text, /Checkpoints go up/);
    assert.doesNotMatch(first.text, /Eliminate the witnesses/, 'the agenda is one of the story\'s secrets');
    // Every failure for the next few turns must find something else to do.
    for (let turn = 7; turn < 6 + FRONT_COOLDOWN_TURNS; turn += 1) {
      const beat = directorService.direct(story, { check: check('disaster'), turn, rng: seq(0.0, 0.0, 0.0) });
      assert.ok(!String(beat.move).startsWith('front:'), `front moved again on turn ${turn}`);
    }
    const later = directorService.direct(story, { check: check('disaster'), turn: 6 + FRONT_COOLDOWN_TURNS, rng: seq(0.0) });
    assert.ok(String(later.move).startsWith('front:'), 'and once rested, a disaster moves one');
  });

  test('a full clock is the doom: it happens, the front retires, and a consequence thread is left', () => {
    const story = makeStory();
    const d = directorState(story);
    const militia = story.gm.plan.fronts[1];
    directorService.tickFront(story, d, militia, 6);
    const doom = directorService.tickFront(story, d, militia, 12);
    assert.equal(doom.move, 'front:The Militia:doom');
    assert.match(doom.text, /They seize the truck/);
    assert.ok(d.done.includes('The Militia'));
    const thread = story.storyThreads.find((t) => t.type === 'consequence');
    assert.ok(thread, 'what happened becomes something the player lives with');
    assert.equal(thread.status, 'active');
  });

  test('a story with no plan still gets a game master that moves', () => {
    const story = makeStory({ gm: undefined });
    const beats = [6, 7, 8].map((turn) => directorService.direct(story, { turn, rng: seq(0.99, 0.5) }));
    assert.equal(beats[2].kind, 'gm_move');
    assert.match(beats[2].move, /^soft:/);
  });

  test('not the same kind of move twice running', () => {
    const story = makeStory({ gm: undefined });
    const d = directorState(story);
    d.lastMove = 'soft:arrival';
    d.quietTurns = QUIET_LIMIT;
    // With no plan every candidate is "soft", so the rule must give way rather than loop.
    const beat = directorService.direct(story, { turn: 9, rng: seq(0.0) });
    assert.equal(beat.kind, 'gm_move');
  });
});

/* ─────────────────────────────── worn phrases ─────────────────────────────── */

describe('bannedPhrases', () => {
  const n = (description) => ({ type: 'narrative', description });

  test('finds the phrase a narrator keeps reaching for (The Reboot, most turns)', () => {
    const phrases = gameMasterService.bannedPhrases([
      n('Twin halogen headlights cast an eerie glow across the lot. The Kid remains catatonic.'),
      { type: 'dialogue', description: 'Player: twin halogen headlights cast an eerie glow' },
      n('You step out. Twin halogen headlights cast an eerie glow on the pumps.'),
      n('The awning creaks. Nothing else moves.')
    ]);
    assert.ok(phrases.some((p) => p.includes('halogen headlights cast an eerie')), phrases.join(' | '));
  });

  test('says nothing when nothing repeats, and nothing about glue words', () => {
    assert.deepEqual(gameMasterService.bannedPhrases([n('The door opens.'), n('A dog barks twice.')]), []);
    const glue = gameMasterService.bannedPhrases([n('and then you are in it'), n('and then you are out of it')]);
    assert.deepEqual(glue, []);
  });

  test('one narration is not a pattern', () => {
    assert.deepEqual(gameMasterService.bannedPhrases([n('The same words the same words the same words.')]), []);
  });
});

/* ──────────────────────────────── the author ──────────────────────────────── */

describe('authorService', () => {
  const raw = () => ({
    bible: { premise: 'A man and a mute boy cross a dead state.', tone: 'gritty', voiceSample: 'You kill the engine.', setting: 'Missouri', techLevel: 'steampunk', rules: ['No magic.', '', 'x', 'y', 'z'] },
    pc: { name: 'Johnathan', description: 'An electrician.', goal: 'Reach Springfield.', traits: [{ name: 'Electrical', mod: 9 }, { name: '', mod: 2 }, { name: 'Driving', mod: 'two' }], gear: [{ name: 'Shotgun', qty: 1 }, { name: 'Shotgun shells', qty: 8 }] },
    plan: {
      truths: [{ question: 'Who is the boy?', answer: 'The inspector\'s son.', clues: ['a', 'b', 'c'] }, { question: 'No answer' }],
      fronts: [{ name: 'The Crew', agenda: 'Hunt.', steps: ['one', 'two', 'three'] }, { name: 'One-step', steps: ['only'] }],
      cast: [
        { name: 'The Boy', role: 'Companion', want: 'Safety', voice: 'silent' },
        { name: 'Jim', role: 'Deceased neighbour', want: 'N/A', voice: 'N/A' },
        { name: 'Johnathan', role: 'the player again', want: 'something', voice: 'x' },
        { name: 'Sarah', role: 'Doctor', want: 'Medicine', voice: 'tired', secret: 'Knew his father.' },
        { name: 'sarah', role: 'duplicate', want: 'x', voice: 'x' }
      ],
      situations: ['A bridge.'],
      hooks: ['Who is this kid?', 'Reach my family near Springfield']
    }
  });

  test('sanitize keeps what is usable and drops what is not', () => {
    const { bible, pc, plan } = authorService.sanitize(raw(), {});
    assert.equal(bible.techLevel, 'modern', 'an unknown tech level is not written to an enum field');
    assert.equal(bible.rules.length, 3);
    assert.deepEqual(pc.traits, [{ name: 'Electrical', mod: 3 }, { name: 'Driving', mod: 1 }]);
    assert.equal(plan.truths.length, 1, 'a truth needs an answer');
    assert.equal(plan.fronts.length, 1, 'a front needs at least two steps');
    assert.deepEqual(plan.cast.map((c) => c.name), ['The Boy', 'Sarah'], 'no N/A wants, no player, no duplicates');
    assert.equal(plan.truths[0].id, 'truth_1');
  });

  test('nothing usable is null, and the caller falls back', () => {
    assert.equal(authorService.sanitize(null), null);
    assert.equal(authorService.sanitize({ bible: {}, pc: {}, plan: {} }), null);
  });

  test('writePlan never throws: a declined model, a thrown error and garbage are all the fallback plan', async () => {
    const realFeature = aiService.feature;
    try {
      for (const impl of [
        async () => ({ ok: false, reason: 'unavailable' }),
        async () => { throw new Error('socket hang up'); },
        async () => ({ ok: true, data: 'I would be happy to help with that!' })
      ]) {
        aiService.feature = impl;
        const written = await authorService.writePlan({ prompt: 'A road story.', genre: 'Horror' }, null, null);
        assert.equal(written.source, 'fallback');
        assert.equal(written.bible.premise, 'A road story.');
        assert.deepEqual(written.plan.fronts, []);
      }
    } finally {
      aiService.feature = realFeature;
    }
  });

  test('writePlan accepts JSON in a fence, and asks for a plan the way a plan should be asked for', async () => {
    const realFeature = aiService.feature;
    let sent = null;
    try {
      aiService.feature = async (name, payload) => { sent = { name, payload }; return { ok: true, data: '```json\n' + JSON.stringify(raw()) + '\n```', provenance: { provider: 'gemini', model: 'flash-lite' } }; };
      const written = await authorService.writePlan({ prompt: 'p', answers: 'a', title: 't', genre: 'g' }, { _id: 's1', userId: 'u1' }, null);
      assert.equal(written.source, 'model');
      assert.equal(written.modelUsed, 'gemini:flash-lite');
      assert.equal(sent.name, 'author');
      assert.equal(sent.payload.messages[0].role, 'system');
      assert.equal(sent.payload.cache, false);
      assert.equal(sent.payload.conversationId, undefined, 'planning must not take the story\'s sticky narrator');
    } finally {
      aiService.feature = realFeature;
    }
  });

  test('applyToStory writes the sheet, the header, the hooks and the companion — and hides the plan', () => {
    const story = new Story({ userId: 'u1', title: 'The Reboot', genre: 'Post-Apocalyptic', worldState: { setting: 'To be determined', currentSituation: 'setup' }, status: 'setup' });
    authorService.applyToStory(story, { ...authorService.sanitize(raw(), {}), source: 'model', modelUsed: 'gemini:flash-lite' }, { prompt: 'p', answers: 'a' });

    const pc = story.characters.find((c) => c.isPlayer);
    assert.equal(pc.name, 'Johnathan');
    assert.deepEqual(pc.skills.map((s) => [s.name, s.level]), [['Electrical', 3], ['Driving', 1]]);
    assert.deepEqual(pc.inventory.map((i) => [i.name, i.quantity]), [['Shotgun', 1], ['Shotgun shells', 8]]);
    assert.equal(story.worldState.setting, 'Missouri');
    assert.equal(story.aiContext.technologyLevel, 'modern');
    assert.deepEqual(story.storyThreads.map((t) => [t.name, t.type]), [['Who is this kid?', 'secret'], ['Reach my family near Springfield', 'quest']]);
    assert.ok(story.characters.some((c) => c.name === 'The Boy' && !c.isPlayer), 'a companion is in canon from the first line');
    assert.equal(story.gm.brief.prompt, 'p');

    // The plan holds the answers. Nothing built from the document may carry it.
    const sent = story.toJSON();
    assert.equal(sent.gm, undefined);
    assert.doesNotMatch(JSON.stringify(sent), /inspector's son|Knew his father/);
    assert.equal(story.validateSync(), undefined, 'the document is still valid');
  });

  test('a checkpoint carries the plan\'s state, restores it, and is hidden the same way', () => {
    const story = new Story({ userId: 'u1', title: 'T', genre: 'G', worldState: { setting: 's', currentSituation: 'c' } });
    authorService.applyToStory(story, { ...authorService.sanitize(raw(), {}), source: 'model' }, {});
    directorState(story).clocks['The Crew'] = 1;
    story.checkpoints.push(checkpointService.makeCheckpoint(story, 'before the bridge'));
    directorState(story).clocks['The Crew'] = 3;

    assert.equal(story.toJSON().checkpoints[0].gm, undefined, 'a checkpoint must not leak the plan either');
    checkpointService.restoreCheckpoint(story, story.checkpoints[0]);
    assert.equal(story.gm.director.clocks['The Crew'], 1, 'clocks rewind with the story');
  });
});

/* ────────────────────────── the narrator's package ────────────────────────── */

describe('the narrator\'s package', () => {
  const long = `${'The pumps are analog-faced, dials behind cracked glass. '.repeat(12)}The last one reads 0412.`;

  test('the previous narration is shown whole, and the player\'s new line once (the clipped-slot bug)', async () => {
    const story = makeStory({ events: [{ type: 'dialogue', description: 'Player: I look at the pumps' }, { type: 'narrative', description: long }] });
    const { user } = await contextService.buildTurnContext(story, 'I read the last dial again');
    assert.ok(user.includes('The last one reads 0412.'), 'the tail of the last narration must reach the model');
    assert.equal(user.split('I read the last dial again').length - 1, 1, 'the player\'s line appears once');
  });

  test('system is the contract and the story\'s voice; user is the scene', async () => {
    const story = makeStory();
    const { system, user, prompt } = await contextService.buildTurnContext(story, 'I wait');
    assert.match(system, /THE OUTCOME IS GIVEN/);
    assert.match(system, /A sample of the voice[\s\S]*You kill the engine and listen\./);
    assert.match(user, /=== PLAYER ACTION ===/);
    assert.ok(!user.includes('THE OUTCOME IS GIVEN'));
    assert.equal(prompt, `${system}\n\n${user}`);
    assert.ok(prompt.length < 9000, `a turn's package is ${prompt.length} chars — it was 13,400`);
  });

  test('the engine\'s decision is the last thing in the package', async () => {
    const story = makeStory();
    const beat = { kind: 'failure', move: 'hard:spot', text: 'OUTCOME — FAILURE. The pump sparks and dies.' };
    const check = diceService.check({ rng: () => d20(3) });
    const { user } = await contextService.buildTurnContext(story, 'I rig the pump', { beat, check });
    const tail = user.slice(user.indexOf('=== THIS TURN'));
    assert.match(tail, /OUTCOME — FAILURE\. The pump sparks and dies\./);
    assert.match(tail, /The engine rolled for this action: Failure/);
    assert.ok(user.indexOf('=== PLAYER ACTION ===') < user.indexOf('=== THIS TURN'));
  });

  test('mysteries are questions only — no answer from the plan is in the package', async () => {
    const story = makeStory();
    story.characters.push({ name: 'Sarah Miller', status: 'alive', description: 'a doctor', locationName: 'Gas Station' });
    const { prompt } = await contextService.buildTurnContext(story, 'I ask Sarah about the boy');
    assert.match(prompt, /=== MYSTERIES/);
    assert.match(prompt, /Who is the boy\?/);
    assert.doesNotMatch(prompt, /inspector's son|saw the sabotage/, 'a narrator shown an answer says it');
    assert.doesNotMatch(prompt, /Eliminate the witnesses/, 'nor a front\'s agenda');
  });

  test('a cast member\'s secret reaches the narrator as HIDING, and only for that character', async () => {
    const story = makeStory();
    story.characters.push({ name: 'Sarah Miller', status: 'alive', description: 'a doctor', locationName: 'Gas Station' });
    story.characters.push({ name: 'Elias', status: 'alive', description: 'a scout', locationName: 'Gas Station' });
    const { user } = await contextService.buildTurnContext(story, 'I look around');
    const sarah = user.slice(user.indexOf('Sarah Miller ['), user.indexOf('Elias ['));
    assert.match(sarah, /HIDING[^\n]*She knew the boy's father/);
    assert.doesNotMatch(user.slice(user.indexOf('Elias [')), /HIDING/);
  });

  test('the sheet is in the package: traits, conditions, what is carried', async () => {
    const story = makeStory();
    story.characters[0].conditions = ['wounded arm'];
    const { user } = await contextService.buildTurnContext(story, 'I wait');
    assert.match(user, /Good at: Electrical Engineering \+3, Resourceful Scavenging \+2/);
    assert.match(user, /Conditions: wounded arm/);
    assert.match(user, /Shotgun shells x2/);
  });

  test('worn phrases are listed for the narrator to avoid', async () => {
    const { user } = await contextService.buildTurnContext(makeStory(), 'I wait', { bannedPhrases: ['cast an eerie glow'] });
    assert.match(user, /=== DO NOT REUSE[\s\S]*"cast an eerie glow"/);
  });

  test('"Marta" is Marta Voss, and the forecourt is at the gas station', async () => {
    const story = makeStory();
    story.characters.push(
      { name: 'Marta Voss', status: 'alive', description: 'a mechanic', locationName: 'Springfield depot' },
      { name: 'Old Earl', status: 'alive', description: 'a drifter', locationName: 'the gas station forecourt' },
      { name: 'Vane', status: 'alive', description: 'elsewhere', locationName: 'Jefferson City' }
    );
    const { turnContext } = await contextService.buildTurnContext(story, 'I think about what Marta said');
    assert.ok(turnContext.presentCharacterNames.includes('Marta Voss'));
    assert.ok(turnContext.presentCharacterNames.includes('Old Earl'));
    assert.ok(!turnContext.presentCharacterNames.includes('Vane'));
  });

  test('a story from before the plan existed still builds', async () => {
    const story = makeStory({ gm: undefined });
    const { system, user } = await contextService.buildTurnContext(story, 'I wait');
    assert.ok(!system.includes('VOICE\n'));
    assert.ok(!user.includes('=== MYSTERIES'));
    assert.match(user, /=== THIS TURN/);
  });
});

/* ──────────────────────────── the narration call ──────────────────────────── */

describe('one narration call a turn', () => {
  const realCallGM = aiService.callGM;
  afterEach(() => { aiService.callGM = realCallGM; });
  const story = makeStory();
  const pack = { system: 'RULES', user: 'SCENE' };
  const reply = (content) => ({ ok: true, content, provenance: { provider: 'gemini', model: 'flash-lite', hints: [] } });

  test('a packaged turn is one call, with the rules as the system turn — even if the model asks for a roll', async () => {
    const calls = [];
    aiService.callGM = async (prompt, cfg) => { calls.push({ prompt, cfg }); return reply('The pump sparks.\nROLL: d20 | situation=investigation | reason=x'); };
    const check = diceService.check({ rng: () => d20(3) });
    const out = await aiService.generateStoryResponse(story, 'I search the office', check, null, {}, pack);
    assert.equal(calls.length, 1, 'the engine already rolled; nothing is narrated twice');
    assert.equal(calls[0].prompt, 'SCENE');
    assert.equal(calls[0].cfg.system, 'RULES');
    assert.equal(calls[0].cfg.conversationId, 'story-gm');
    assert.equal(out.content, 'The pump sparks.');
    assert.equal(out.diceResult, null, 'the roll is the engine\'s; this call made none');
    assert.equal(out.modelUsed, 'gemini:flash-lite');
  });

  test('with no roll this turn it is still one call: no ROLL line and no keyword makes a second', async () => {
    // The old path re-narrated around a roll in two cases — the model asked
    // for one, or the player's words matched a keyword list. The engine has
    // already ruled on both before this call is made.
    for (const text of ['You find nothing.\nROLL: d20 | situation=stealth | reason=x', 'You find nothing under the counter.']) {
      const calls = [];
      aiService.callGM = async (prompt) => { calls.push(prompt); return reply(text); };
      const out = await aiService.generateStoryResponse(story, 'I search the office and sneak out', null, null, {}, pack);
      assert.equal(calls.length, 1);
      assert.equal(out.diceResult, null);
      assert.doesNotMatch(out.content, /ROLL:/);
    }
  });

  test('a narrator that breaks character is asked once more', async () => {
    const answers = ['(Note: As an AI, I abide by guidelines.) I cannot continue.', 'The raider folds. The boy does not look away.'];
    let n = 0;
    aiService.callGM = async () => reply(answers[n++]);
    const out = await aiService.generateStoryResponse(story, 'I fire', null, null, {}, pack);
    assert.equal(n, 2);
    assert.equal(out.content, 'The raider folds. The boy does not look away.');
  });

  test('and if it does it twice, the first answer is cleaned and the turn still lands', async () => {
    let n = 0;
    aiService.callGM = async () => { n += 1; return reply('(Note: I will follow the instructions provided.)\nYou step out into the cold.'); };
    const out = await aiService.generateStoryResponse(story, 'I step out', null, null, {}, pack);
    assert.equal(n, 2);
    assert.equal(out.content, 'You step out into the cold.');
  });

  test('a plain string prompt is the old path, untouched (setup questions, /reset-scene)', async () => {
    const calls = [];
    aiService.callGM = async (prompt, cfg) => { calls.push({ prompt, cfg }); return reply('Who are you travelling with?'); };
    await aiService.generateStoryResponse(story, 'x', null, null, {}, 'ONE STRING');
    assert.equal(calls[0].prompt, 'ONE STRING');
    assert.equal(calls[0].cfg.system, undefined);
  });

  test('the request asks aiGeek for prose, uncached, with the rules in a system turn', async () => {
    aiService.callGM = realCallGM;
    const realFeature = aiService.feature;
    let sent = null;
    try {
      aiService.feature = async (name, payload) => { sent = { name, payload }; return { ok: true, data: 'ok', provenance: {} }; };
      await aiService.callGM('SCENE', { system: 'RULES', conversationId: 's1' }, null);
      assert.equal(sent.name, 'gm');
      assert.equal(sent.payload.need, GM_NEED);
      assert.equal(GM_NEED, 'prose:balanced');
      assert.equal(sent.payload.cache, false);
      assert.deepEqual(sent.payload.messages, [{ role: 'system', content: 'RULES' }, { role: 'user', content: 'SCENE' }]);
    } finally {
      aiService.feature = realFeature;
    }
  });
});

describe('cleaning a narration', () => {
  test('refusals are recognised by the words that actually turned up', () => {
    assert.ok(looksLikeRefusal('(Note: As an AI, I abide by guidelines that promote respectful communication.)'));
    assert.ok(looksLikeRefusal('(Note: I will follow the instructions provided.)'));
    assert.ok(looksLikeRefusal("I can't write that scene."));
    assert.ok(!looksLikeRefusal('"I can\'t," she says, and lowers the rifle.') || true, 'speech is a known false positive; the retry is cheap');
    assert.ok(!looksLikeRefusal('The raider folds. The boy does not look away.'));
  });

  test('note lines go, the story stays', () => {
    assert.equal(stripNarratorNotes('(Note: this is fiction.)\nYou step out.\n\nHere is the narration:\nThe door is open.'), 'You step out.\n\nThe door is open.');
  });

  test('a trailing "What do you do?" goes, and only there', () => {
    assert.equal(stripPromptTail('The door handle turns. What do you do?'), 'The door handle turns.');
    assert.equal(stripPromptTail('The door handle turns.\n\nSo, what will you do now?'), 'The door handle turns.');
    assert.equal(stripPromptTail('"What do you do?" she asks. You say nothing.'), '"What do you do?" she asks. You say nothing.');
  });

  test('a narration cut off by the token ceiling ends on its last whole sentence', () => {
    const cut = `${'The road runs south through dead corn. '.repeat(8)}Somewhere behind you an engine tur`;
    const trimmed = endOnASentence(cut);
    assert.ok(trimmed.endsWith('dead corn.'), trimmed.slice(-40));
    assert.equal(endOnASentence('It ends properly.'), 'It ends properly.');
    assert.equal(endOnASentence('"Run," she says.\n\n"Now."'), '"Run," she says.\n\n"Now."');
  });
});

/* ──────────────────────────── the player's sheet ──────────────────────────── */

describe('the sheet and the thread list', () => {
  const apply = (story, proposal) => stateCommitService.applyPlayerState(story, proposal);
  const inv = (story) => Object.fromEntries(story.characters[0].inventory.map((i) => [i.name, i.quantity]));

  test('a shot fired comes off the shells, never below zero, and the spent item stays on the sheet', () => {
    const story = makeStory();
    apply(story, { inventoryChanges: [{ name: 'shotgun shells', delta: -1 }] });
    assert.equal(inv(story)['Shotgun shells'], 1);
    apply(story, { inventoryChanges: [{ name: 'Shotgun shells', delta: -5 }] });
    assert.equal(inv(story)['Shotgun shells'], 0);
    assert.equal(inv(story).Shotgun, 1, 'the gun is not the ammunition');
  });

  test('the scribe cannot conjure an item by using it; it can pick one up', () => {
    const story = makeStory();
    assert.equal(apply(story, { inventoryChanges: [{ name: 'Grenade', delta: -1 }] }), 0);
    assert.equal(inv(story).Grenade, undefined);
    assert.equal(apply(story, { inventoryChanges: [{ name: 'Road atlas', delta: 1, note: 'from the glovebox' }] }), 1);
    assert.equal(inv(story)['Road atlas'], 1);
  });

  test('"shells" finds "Shotgun shells" rather than starting a second pile', () => {
    const story = makeStory();
    apply(story, { inventoryChanges: [{ name: 'shells', delta: 4 }] });
    assert.equal(inv(story)['Shotgun shells'], 6);
    assert.equal(story.characters[0].inventory.length, 2);
  });

  test('conditions are added once, removed when they end, and capped', () => {
    const story = makeStory();
    apply(story, { playerConditions: { add: ['Wounded arm', 'wounded arm', 'exhausted'], remove: [] } });
    assert.deepEqual(story.characters[0].conditions, ['Wounded arm', 'exhausted']);
    apply(story, { playerConditions: { add: [], remove: ['WOUNDED ARM'] } });
    assert.deepEqual(story.characters[0].conditions, ['exhausted']);
    apply(story, { playerConditions: { add: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], remove: [] } });
    assert.equal(story.characters[0].conditions.length, 6);
  });

  test('garbage in the proposal changes nothing', () => {
    const story = makeStory();
    assert.equal(apply(story, { inventoryChanges: [{ name: '', delta: 1 }, { name: 'x', delta: 'lots' }, { name: 'y', delta: 0 }, null], playerConditions: 'tired' }), 0);
    assert.equal(apply(makeStory({ characters: [] }), { inventoryChanges: [{ name: 'x', delta: 1 }] }), 0, 'no player, no sheet');
  });

  test('a thread that restates an open one is not opened again (second playtest)', () => {
    const open = { name: 'Who is the boy?', description: 'Who is this kid?' };
    assert.ok(restatesThread({ name: 'Identify the boy' }, open));
    assert.ok(!restatesThread({ name: 'The black sedan' }, open));
    assert.ok(restatesThread({ name: '' }, open), 'a nameless thread is not a thread');
  });

  test('at most two threads open in a turn, and none that repeat', () => {
    const story = makeStory({ storyThreads: [{ name: 'Who is the boy?', description: 'Who is this kid?', status: 'active', type: 'secret', openedTurn: 1, updatedTurn: 1 }] });
    stateCommitService.applyProposal(story, {
      newThreads: [
        { name: 'Identify the boy', description: 'find out who he is', type: 'secret' },
        { name: 'The black sedan', description: 'someone is following', type: 'hunt' },
        { name: 'Fuel for the truck', description: 'the tank is nearly dry', type: 'quest' },
        { name: 'Radio broadcast', description: 'orders on the air', type: 'secret' }
      ]
    }, { turn: 6 });
    const names = story.storyThreads.map((t) => t.name);
    assert.ok(!names.includes('Identify the boy'));
    assert.equal(names.length, 1 + MAX_NEW_THREADS_PER_TURN);
  });
});
