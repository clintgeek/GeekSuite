/**
 * contextService — builds the deliberate, compact context package the
 * narrator model sees each turn. This is the anti-drift engine: the model receives
 * a curated view of canon, not a raw history dump.
 *
 * Selection principles:
 *  - Canonical state (facts, threads, knowledge) beats raw history.
 *  - Present-scene information beats global information.
 *  - Open loops (threads) are few and precious — always included.
 *  - NPC knowledge is filtered per character: the model is told what each
 *    present NPC knows AND is instructed not to exceed it.
 *  - Token budget is enforced by trimming lowest-value sections first.
 */
import Story from '../models/Story.js';
import summaryService from './summaryService.js';
import sceneLedgerService from './sceneLedgerService.js';

const norm = (s) => (s || '').trim().toLowerCase();
/** Two location names for one place: equal, or one contains the other. */
const sameLocation = (a, b) => {
  const x = norm(a).replace(/^the\s+/, '');
  const y = norm(b).replace(/^the\s+/, '');
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
};
/** Does the text name this character — in full, or by any name of theirs? */
const NAME_NOISE = new Set(['the', 'old', 'young', 'mr', 'mrs', 'ms', 'dr', 'sir', 'lady', 'lord', 'captain', 'colonel', 'of', 'von', 'van', 'de']);
const mentionsName = (text, name) => {
  const full = norm(name);
  if (!full) return false;
  if (text.includes(full)) return true;
  return full.split(/\s+/)
    .filter(part => part.length >= 3 && !NAME_NOISE.has(part))
    .some(part => new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(text));
};
const clip = (s, n) => {
  const str = String(s || '');
  return str.length > n ? `${str.slice(0, n - 1)}…` : str;
};

// ~4 chars/token. Budget keeps the prompt deliberate — the answer to long
// stories is better selection, not a bigger dump.
const MAX_CONTEXT_CHARS = 16000;
// The previous narration, whole. Turns are ~180 words; this is headroom for
// a long one and for stories narrated before turns were short.
const LAST_NARRATION_CHARS = 1800;
const DORMANT_THREAD_TURNS = 12;

/**
 * The narrator's contract — the system turn of every narration call.
 *
 * It replaced a 7,300-character rule sheet on 2026-12-01. That sheet asked one
 * model to be referee, director, continuity editor and prose stylist at once,
 * and what came back was 1,600 characters of atmosphere a turn. The engine
 * does three of those jobs now (gameMasterService, directorService, canon
 * validation); what is left for the model is to write, briefly, what it is
 * told happened. Rules are ordered by what must survive when a weak model
 * honours only the first few.
 */
export const NARRATOR_RULES = `You narrate a tabletop role-playing game for one adult player. This is a fictional story in the genre named below; violence, cruelty, crime and death belong in stories and are shown plainly. You never moralize, warn, or step outside the story.

The engine runs the game and you write what it decided. Most important first:

1. THE OUTCOME IS GIVEN. The section THIS TURN states what happens: the result of the player's action and any game-master move. Narrate exactly that. Never change it, soften it, skip it or leave it in doubt. The engine rolls all dice; you never invent dice results, and you never mention rolls, numbers or rules. The player's character is never killed, knocked out or taken out of the story unless THIS TURN says so in those words: harm is an injury they carry and can still act through.

2. PLAYER AGENCY. The player's character is "you": second person, present tense. NEVER make choices on behalf of the player: write the action they stated and what comes of it, never what "you" say, think, feel or do next. When the player states a decision, it happens this turn — do not weigh it up or ask again. Stop where the player would have to choose.

3. CANON. ESTABLISHED FACTS, each character's status and each location's state are physical reality. Never contradict them: the dead stay dead, the destroyed stay destroyed, an object keeps the details it was given. WHERE THINGS STAND is the engine's record of this moment: where you are, who is at your side, where everyone else is, and what condition each thing is in. A person is where it says and nowhere else; a thing does what its condition allows and nothing more (a vehicle that is out of fuel does not move, idle or start). Only an event you narrate this turn changes it. If the player's action assumes something untrue, do not go along with it: show what is really there. TIMELINE (STORY CLOCK): the clock shows how much time has actually passed, and nothing in the world may be older or further along than it allows. If the player points out an inconsistency and they are right, correct it plainly in the story and move on — NEVER invent supernatural explanations for your own mistake.

4. PEOPLE. A character's KNOWS list is everything notable they know; they never reveal or act on anything outside it unless it was just said in front of them. Everyone WANTS something: when a character speaks they speak in their own voice, pursue their want, and do not simply answer questions. Not every stranger is secretly important, and do not escalate every scene — let the game-master move in THIS TURN set the stakes. MYSTERIES lists the story's open questions and what has come out about each so far: you do not know their answers, so never state one, and never invent evidence that settles one — no badge, document, name, title, confession or recognition that THIS TURN did not hand you. A character who is asked deflects, bargains, lies, repeats what has already come out, or tells only what their HIDING line allows. A new clue or an answer arrives only when THIS TURN delivers it.

5. LENGTH AND VOICE. 120 to 180 words, in two or three short paragraphs. Concrete, physical, specific; one strong image beats three. Write in the VOICE given below. Never re-describe what RECENT STORY already described — the weather, the light, a companion's condition — unless it has changed. Never use a phrase listed under DO NOT REUSE.

6. FORM. Output the narration only: no notes, no headings, no lists, no menu of options, no "What do you do?". End on the new situation — something concrete, in front of the player, that demands a response.`;

/** Kept under its old name for the callers and tests that import it. */
export const GM_SYSTEM_RULES = NARRATOR_RULES;

class ContextService {
  /**
   * Build the narrator's package for one turn.
   *
   * Returns `{ system, user, prompt, turnContext }`. `system` is the contract
   * plus the story's voice — the part that is the same every turn. `user` is
   * the scene. `prompt` is the two joined, for the diagnostics and tests that
   * read one string. `turnContext` feeds the scribe after the model responds.
   *
   * Call this BEFORE the player's line is pushed onto `story.events`: the last
   * event is then the previous narration, and it is the one shown in full.
   * (Until 2026-12-01 the controller pushed first, so the high-fidelity slot
   * held "Player: …" and the narration it was meant to protect was clipped to
   * 300 characters — and the player's line reached the model twice.)
   *
   * @param {object} opts
   * @param {object|null} opts.beat   the director's instruction for this turn
   * @param {object|null} opts.check  the engine's skill check, if one was rolled
   */
  async buildTurnContext(story, userInput, { beat = null, check = null, diceResult = null, canonAlerts = [], userToken = null, bannedPhrases = [] } = {}) {
    // Maybe roll up a new summary first (uses aux model; failure tolerated).
    await this.maybeSummarize(story, userToken);

    const turn = story.worldState?.turnNumber || 0;
    const bible = story.gm?.bible || null;
    const player = (story.characters || []).find(c => c.isPlayer) || null;
    const currentLocation = this.getCurrentLocation(story);
    const presentCharacters = this.getPresentCharacters(story, userInput, currentLocation);
    const liveFacts = (story.storyState?.establishedFacts || []).filter(f => !f.isRetired);
    const relevantFacts = this.selectRelevantFacts(liveFacts, {
      userInput, presentCharacters, currentLocation
    });
    const threads = (story.storyThreads || []).filter(t => t.status === 'active');
    const rolled = check || diceResult;

    const sections = [];

    // -- Story header: what this story IS, every turn --
    const premise = bible?.premise ? `\nPremise: ${clip(bible.premise, 420)}` : '';
    const rules = bible?.rules?.length ? `\nWorld rules: ${clip(bible.rules.join(' '), 420)}` : '';
    sections.push({
      priority: 0,
      text: `=== STORY ===
Title: ${story.title} (${story.genre})${premise}
Setting: ${clip(story.worldState?.setting, 300)}
Tone: ${story.aiContext?.storyTone || 'adventure'} | Tech level: ${story.aiContext?.technologyLevel || 'modern'}${story.aiContext?.magicSystem ? ` | Magic: ${clip(story.aiContext.magicSystem, 150)}` : ''}${rules}
Turn: ${turn}`
    });

    // -- Current scene --
    const locLine = currentLocation
      ? `${currentLocation.name} [${currentLocation.state || 'intact'}]${currentLocation.stateNotes ? ` — ${clip(currentLocation.stateNotes, 150)}` : ''}\n${clip(currentLocation.description, 250)}${currentLocation.atmosphere ? `\nAtmosphere: ${clip(currentLocation.atmosphere, 120)}` : ''}`
      : (story.worldState?.currentLocationName || 'Not yet established');
    const hoursElapsed = story.worldState?.hoursElapsed || 0;
    const storyDay = Math.floor(hoursElapsed / 24) + 1;
    sections.push({
      priority: 0,
      text: `=== CURRENT SCENE ===
Location: ${locLine}
Situation: ${clip(story.worldState?.currentSituation, 350)}
STORY CLOCK: Day ${storyDay} (~${Math.round(hoursElapsed)} hours since the story began) — ${story.worldState?.timeOfDay || 'day'} | Weather: ${story.worldState?.weather || 'clear'} | Mood: ${story.worldState?.mood || 'neutral'}`
    });

    // -- Player: a sheet, not a paragraph --
    if (player) {
      const inv = (player.inventory || []).filter(i => i.quantity > 0)
        .map(i => `${i.name}${i.quantity > 1 ? ` x${i.quantity}` : ''}${i.isEquipped ? ' (equipped)' : ''}`)
        .join(', ');
      const traits = (player.skills || []).map(s => `${s.name} +${s.level}`).join(', ');
      const conditions = (player.conditions || []).filter(Boolean).join(', ');
      sections.push({
        priority: 0,
        text: `=== PLAYER CHARACTER ("you") ===
${player.name}: ${clip(player.description, 250)}${player.motivation ? `\nWants: ${clip(player.motivation, 160)}` : ''}
State: ${clip(player.currentState, 200) || 'normal'}${conditions ? `\nConditions: ${clip(conditions, 200)}` : ''}${inv ? `\nCarrying (the engine counts these — nothing else is to hand): ${clip(inv, 400)}` : ''}${traits ? `\nGood at: ${clip(traits, 200)}` : ''}`
      });
    }

    // -- Present characters w/ knowledge boundaries --
    const npcBlocks = presentCharacters
      .filter(c => !c.isPlayer)
      .map(c => this.renderCharacterBlock(c, liveFacts, player, story));
    if (npcBlocks.length > 0) {
      sections.push({
        priority: 1,
        text: `=== CHARACTERS PRESENT IN SCENE ===
(Their KNOWS list is exhaustive. Each speaks in their own voice and pursues what they want.)
${npcBlocks.join('\n\n')}`
      });
    }

    // -- The story's open questions. Questions only: the answers live in the
    // hidden plan and reach the narrator one clue at a time, through THIS TURN.
    // A narrator that is shown an answer says it; one that is shown nothing
    // invents its own (second playtest: "he carries the biometric key to the
    // vault codes inside his head", against a plan that said otherwise).
    const cluesGiven = story.gm?.director?.clues || {};
    const revealed = story.gm?.director?.revealed || [];
    const mysteries = (story.gm?.plan?.truths || []).filter(t => t.question).map(t => {
      if (revealed.includes(t.id)) return `- ${clip(t.question, 200)}\n    ANSWERED (established — never contradict): ${clip(t.answer, 260)}`;
      const out = (t.clues || []).slice(0, cluesGiven[t.id] || 0);
      return `- ${clip(t.question, 200)}\n    Come out so far: ${out.length ? out.map(c => clip(c, 160)).join(' | ') : 'nothing yet'}`;
    });
    if (mysteries.length > 0) {
      sections.push({
        priority: 1,
        text: `=== MYSTERIES (you do not know the open answers; never state or invent one) ===
${mysteries.join('\n')}`
      });
    }

    // -- Active threads (always all — they are few and precious) --
    if (threads.length > 0) {
      const threadLines = threads.map(t => {
        const age = turn - (t.updatedTurn || t.openedTurn || 0);
        const dormant = age >= DORMANT_THREAD_TURNS ? ' [DORMANT — consider resurfacing naturally]' : '';
        return `- [${t.type}] ${t.name}: ${clip(t.description, 220)}${t.characterNames?.length ? ` (involves: ${t.characterNames.join(', ')})` : ''}${dormant}`;
      });
      sections.push({
        priority: 1,
        text: `=== ACTIVE THREADS (unresolved — never forget these) ===
${threadLines.join('\n')}`
      });
    }

    // -- Canon alerts (contradictions caught last turn) --
    if (canonAlerts.length > 0) {
      sections.push({
        priority: 1,
        text: `=== CANON ALERTS ===
Your previous narration may have drifted from established canon. Established facts win. Course-correct naturally, without drawing attention:
${canonAlerts.map(a => `- Canon: "${a.existing?.fact}" — do not contradict this.`).join('\n')}`
      });
    }

    // -- Relevant established facts (with provenance: who, which turn) --
    if (relevantFacts.length > 0) {
      const provTag = (f) => {
        if (f.source === 'player') return `[you, T${f.turn ?? '?'}]`;
        if (f.source === 'narrator') return `[narrator, T${f.turn ?? '?'}]`;
        if (f.source === 'setup') return '[opening]';
        return `[T${f.turn ?? '?'}]`;
      };
      sections.push({
        priority: 2,
        text: `=== ESTABLISHED FACTS (canon — never contradict) ===
${relevantFacts.map(f => `- (${f.id}) ${provTag(f)} ${f.fact}${f.visibility === 'secret' ? ' [SECRET — known only to characters whose KNOWS list includes it]' : ''}`).join('\n')}`
      });
    }

    // -- Earlier story (summaries) --
    const summaries = (story.storySummaries || []).slice(-2);
    if (summaries.length > 0) {
      sections.push({
        priority: 4,
        text: `=== EARLIER IN THE STORY ===
${summaries.map(s => clip(s.summary, 800)).join('\n---\n')}`
      });
    }

    // -- Recent story. The LAST narration is shown whole: in-scene continuity
    // depends on the model seeing what it just said (a 350-char clip once
    // truncated "analog-faced pumps" away and the pumps turned digital next
    // turn). Turns are short now, so whole is affordable. Older lines stay
    // compact. The player's new line is NOT here — it is PLAYER ACTION below.
    const recentEvents = (story.events || []).slice(-5);
    if (recentEvents.length > 0) {
      let lastNarration = -1;
      recentEvents.forEach((e, i) => { if (e.type !== 'dialogue') lastNarration = i; });
      sections.push({
        priority: 3,
        text: `=== RECENT STORY (oldest first — already told; do not re-describe it) ===
${recentEvents.map((e, i) => `- ${clip(e.description, i === lastNarration ? LAST_NARRATION_CHARS : 300)}`).join('\n')}`
      });
    }

    // -- Phrases the narration keeps reaching for (computed, not guessed) --
    if (bannedPhrases.length > 0) {
      sections.push({
        priority: 1,
        text: `=== DO NOT REUSE (phrases already worn out in this story) ===
${bannedPhrases.map(p => `- "${p}"`).join('\n')}`
      });
    }

    // -- Where things stand: fixed slots, every turn, next to the action it
    // has to be read against. Not chosen by relevance — see sceneLedgerService.
    const ledger = sceneLedgerService.render(story);
    if (ledger) {
      sections.push({
        priority: 0,
        text: `=== WHERE THINGS STAND (the engine's record of this moment — physical fact) ===
${ledger}`
      });
    }

    // -- Player input --
    sections.push({
      priority: 0,
      text: `=== PLAYER ACTION ===
${clip(userInput, 2000)}`
    });

    // -- This turn: the engine's decision, last so it is freshest --
    const diceLine = rolled
      ? `\nThe engine rolled for this action: ${rolled.interpretation || `d20 = ${rolled.result}`}. Never mention the roll.`
      : '';
    sections.push({
      priority: 0,
      text: `=== THIS TURN (decided by the engine — narrate exactly this) ===
${beat?.text || 'Answer the player\'s action fully and concretely, then end on something in the scene that invites the next action.'}${diceLine}`
    });

    const system = this.buildSystem(story);
    const user = `${this.assembleWithinBudget(sections, MAX_CONTEXT_CHARS - system.length)}\n\nNarrate.`;

    return {
      system,
      user,
      prompt: `${system}\n\n${user}`,
      turnContext: {
        presentCharacterNames: presentCharacters.map(c => c.name),
        liveFactsBlock: liveFacts.slice(-60).map(f => `(${f.id}) ${f.fact}`).join('\n'),
        activeThreadsBlock: threads.map(t => `${t.name} [${t.type}]: ${clip(t.description, 150)}`).join('\n')
      }
    };
  }

  /**
   * The system turn: the contract, then how THIS story sounds. A sample does
   * what an adjective cannot — "terse, physical" means something different to
   * every model, and eighty words of the thing itself mean one thing. It is
   * also what holds the voice when aiGeek has to move a story to another model.
   */
  buildSystem(story) {
    const bible = story.gm?.bible || null;
    const voice = [];
    if (bible?.tone) voice.push(`Tone: ${clip(bible.tone, 80)}.`);
    if (bible?.voiceNotes) voice.push(clip(bible.voiceNotes, 240));
    if (bible?.voiceSample) voice.push(`A sample of the voice (match its rhythm and plainness; never reuse its sentences):\n${clip(bible.voiceSample, 900)}`);
    return voice.length > 0
      ? `${NARRATOR_RULES}\n\nVOICE\n${voice.join('\n')}`
      : NARRATOR_RULES;
  }

  /** One NPC block: identity, motivation, relationship to player, knowledge. */
  renderCharacterBlock(c, liveFacts, player, story = null) {
    const factById = new Map(liveFacts.map(f => [f.id, f]));
    const knownFacts = (c.knowledge || [])
      .map(k => factById.get(k.factId))
      .filter(Boolean)
      .slice(-12) // most recent knowledge is most scene-relevant
      .map(f => `    • ${clip(f.fact, 160)}`);

    const relToPlayer = player
      ? (c.relationships || []).find(r => norm(r.characterName) === norm(player.name))
      : null;

    const lines = [
      `${c.name} [${c.status || 'alive'}]: ${clip(c.description, 200)}`,
      c.personality ? `  Personality: ${clip(c.personality, 180)}` : null,
      c.motivation ? `  Motivation: ${clip(c.motivation, 180)}` : null,
      relToPlayer ? `  Relationship to player: ${relToPlayer.relationshipType}${relToPlayer.description ? ` — ${clip(relToPlayer.description, 150)}` : ''}` : null,
      c.currentState ? `  Current state: ${clip(c.currentState, 150)}` : null,
      // What the author gave this person to hide. It is in the hidden plan,
      // never on the character the player's screen is sent, and it reaches
      // the narrator so that what they let slip is the same thing every time.
      this.hidingLine(c, story),
      knownFacts.length > 0 ? `  KNOWS:\n${knownFacts.join('\n')}` : `  KNOWS: nothing notable beyond common knowledge and their own backstory`
    ];
    return lines.filter(Boolean).join('\n');
  }

  hidingLine(c, story) {
    const cast = (story?.gm?.plan?.cast || []).find(m => norm(m.name) === norm(c.name));
    if (!cast?.secret) return null;
    return `  HIDING (never volunteered; pressure or trust gets a piece of it, not all): ${clip(cast.secret, 180)}`;
  }

  /** Characters in the current scene: co-located + mentioned + player. */
  getPresentCharacters(story, userInput, currentLocation) {
    const chars = (story.characters || []).filter(c => c.isActive !== false);
    const input = norm(userInput);
    const present = new Map();

    for (const c of chars) {
      if (c.isPlayer) { present.set(norm(c.name), c); continue; }
      // Dead characters aren't "present" — but a mentioned dead character is
      // included so the model knows they're dead rather than reinventing them.
      // "the gas station forecourt" is at "Gas Station", and "Marta" is
      // Marta Voss. Exact equality on both lost NPCs standing in the scene
      // (REVIEW_2026-12 §3): the scribe and the player do not spell things
      // the way the first mention did.
      const coLocated = currentLocation && c.locationName &&
        sameLocation(c.locationName, currentLocation.name) && c.status !== 'dead';
      const mentioned = mentionsName(input, c.name);
      // Whoever the ledger has at the player's side is in the scene whatever
      // their location string says — the companion who was "behind" a
      // stranger on turn 2 had simply never been listed as present.
      const atSide = c.status !== 'dead' && sceneLedgerService.isCompanion(story, c.name);
      if (coLocated || mentioned || atSide) present.set(norm(c.name), c);
    }

    // Early-story fallback: no location tracking yet → recently seen chars.
    if (present.size <= 1 && chars.length > 0) {
      const recent = [...chars]
        .filter(c => !c.isPlayer && c.status !== 'dead')
        .sort((a, b) => (b.lastSeenTurn || 0) - (a.lastSeenTurn || 0))
        .slice(0, 4);
      for (const c of recent) present.set(norm(c.name), c);
    }

    return [...present.values()].slice(0, 8);
  }

  getCurrentLocation(story) {
    const name = story.worldState?.currentLocationName;
    if (!name) return null;
    return (story.locations || []).find(l => norm(l.name) === norm(name)) || null;
  }

  /**
   * Facts worth sending this turn: about present characters, the current
   * location, or entities the player just mentioned. High-recency wins ties.
   */
  selectRelevantFacts(liveFacts, { userInput, presentCharacters, currentLocation }, cap = 15) {
    const input = norm(userInput);
    const presentNames = new Set(presentCharacters.map(c => norm(c.name)));
    if (currentLocation) presentNames.add(norm(currentLocation.name));

    const scored = liveFacts.map(f => {
      let score = 0;
      const subjects = (f.subjects || []).map(norm);
      if (subjects.some(s => presentNames.has(s))) score += 3;
      if (subjects.some(s => s && input.includes(s))) score += 4;
      if (norm(f.fact).split(/\s+/).some(w => w.length > 4 && input.includes(w))) score += 1;
      if (f.category === 'event') score += 1; // events are the drift-prone ones
      return { fact: f, score };
    });

    const selected = scored
      .filter(s => s.score > 0)
      .sort((a, b) => b.score - a.score || (b.fact.turn || 0) - (a.fact.turn || 0))
      .slice(0, cap)
      .map(s => s.fact);

    // If nothing scored (e.g. terse input), send the most recent facts —
    // an empty canon section invites drift.
    if (selected.length === 0) return liveFacts.slice(-8);
    return selected;
  }

  /** Drop lowest-priority sections until the package fits the budget. */
  assembleWithinBudget(sections, budget) {
    const assemble = (list) => list.map(s => s.text).join('\n\n');
    let current = [...sections];
    while (assemble(current).length > budget) {
      // Trim from the lowest priority tier that still has content.
      const lowest = Math.max(...current.map(s => s.priority));
      if (lowest === 0) break; // never drop priority-0 sections
      const idx = current.findIndex(s => s.priority === lowest);
      current.splice(idx, 1);
    }
    return assemble(current);
  }

  async maybeSummarize(story, userToken = null) {
    try {
      if (summaryService.shouldGenerateSummary(story)) {
        const summary = await summaryService.generateSummary(story, userToken);
        if (summary) {
          story.storySummaries.push(summary);
          summaryService.cleanupOldSummaries(story);
        }
      }
    } catch (error) {
      console.warn('Summary generation skipped:', error.message);
    }
  }

  // ── Legacy query helpers (used by /info, /char and summary routes) ──

  async queryStoryDetails(storyId, query) {
    const story = await Story.findById(storyId);
    if (!story) return null;
    const queryLower = query.toLowerCase();
    return {
      characters: story.characters.filter(char => char.name.toLowerCase().includes(queryLower) || char.description.toLowerCase().includes(queryLower)),
      locations: story.locations.filter(loc => loc.name.toLowerCase().includes(queryLower) || loc.description.toLowerCase().includes(queryLower)),
      events: story.events.filter(event => event.description.toLowerCase().includes(queryLower))
    };
  }

  async getCharacterInfo(storyId, characterName) {
    const story = await Story.findById(storyId);
    if (!story) return null;
    const character = story.characters.find(char => char.name.toLowerCase() === characterName.toLowerCase());
    if (!character) return null;
    return {
      name: character.name, description: character.description, personality: character.personality,
      appearance: character.appearance, background: character.background, currentState: character.currentState,
      status: character.status, motivation: character.motivation, locationName: character.locationName,
      relationships: character.relationships, inventory: character.inventory, skills: character.skills, isActive: character.isActive
    };
  }

  estimateTokenCount(context) { return Math.ceil(context.length / 4); }
}

export default new ContextService();
