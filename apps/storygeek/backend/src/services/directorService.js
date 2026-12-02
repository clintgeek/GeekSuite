/**
 * directorService — what the game master DOES this turn. Deterministic: no
 * model is asked.
 *
 * The narrator model is good at sentences and bad at initiative. Left alone it
 * describes what the player just did and hands the turn back; that is how
 * *The Reboot* spent seventeen turns at a gas station (DOCS/REVIEW_2026-12.md
 * §5a). A human game master does not wait to be asked. They make a move.
 *
 * So the engine makes the move and the narrator is told to write it:
 *
 *   - A roll that fails is never "nothing happens". The director picks a hard
 *     move — a front advances, the player is put in a spot, something is used
 *     up — and a near miss succeeds at a cost.
 *   - When the table has gone quiet (no move for a couple of turns), the
 *     director makes a soft one from the author's plan: someone from the cast
 *     walks in wanting something, a front shows its next step, a clue to one
 *     of the truths turns up, a thread the player dropped comes back.
 *   - Fronts have clocks. Each tick is something visible in the fiction, and a
 *     full clock is the thing that happens because nobody stopped it.
 *
 * This is the "fronts" and "GM moves" machinery of Powered-by-the-Apocalypse
 * games, with the oracle of a GM emulator choosing between candidates. None of
 * it decides what the player's character does.
 *
 * State lives in `story.gm.director` and is hidden from the player with the
 * rest of `story.gm` (see models/Story.js).
 */

/** Turns without a GM move before the director makes one unasked. */
export const QUIET_LIMIT = 2;
/** A dropped thread is worth bringing back after this many turns. */
export const DORMANT_TURNS = 6;
/**
 * Turns between one front step and the next, across all fronts. A front is a
 * campaign-length threat: with two fronts of four steps this puts the first
 * doom past turn thirty. Without it the first live playtest had its villains
 * halfway to "final liquidation" by turn four, because every failed roll
 * advanced them.
 */
export const FRONT_COOLDOWN_TURNS = 4;
/** Chance a clean success at searching or studying turns up the next clue. */
export const CLUE_ON_SUCCESS_CHANCE = 0.6;
/** Chance per quiet-but-not-yet-due turn that the director moves anyway. */
export const RESTLESS_CHANCE = 0.25;

const norm = (s) => String(s || '').trim().toLowerCase();
const clip = (s, n) => {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const pick = (list, rng) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];

/** The director's running state, created on first use. */
export function directorState(story) {
  if (!story.gm || typeof story.gm !== 'object') story.gm = { version: 1, source: 'none', bible: null, plan: null, director: null };
  if (!story.gm.director || typeof story.gm.director !== 'object') {
    story.gm.director = { quietTurns: 0, lastMove: null, clocks: {}, done: [], clues: {}, introduced: [], situationsUsed: [], log: [] };
  }
  const d = story.gm.director;
  d.clocks = d.clocks || {};
  d.done = d.done || [];
  d.clues = d.clues || {};
  d.introduced = d.introduced || [];
  d.situationsUsed = d.situationsUsed || [];
  d.revealed = d.revealed || [];
  d.log = d.log || [];
  return d;
}

const planOf = (story) => {
  const p = story.gm?.plan || {};
  return {
    truths: Array.isArray(p.truths) ? p.truths : [],
    fronts: Array.isArray(p.fronts) ? p.fronts : [],
    cast: Array.isArray(p.cast) ? p.cast : [],
    situations: Array.isArray(p.situations) ? p.situations : []
  };
};

const liveFronts = (story, d) => planOf(story).fronts.filter((f) => !d.done.includes(f.name));

/** Fronts that may take a step this turn: live, and the cooldown has passed. */
const readyFronts = (story, d, turn) => (
  d.lastFrontTurn != null && turn - d.lastFrontTurn < FRONT_COOLDOWN_TURNS
    ? []
    : liveFronts(story, d).slice().sort((a, b) => (d.clocks[a.name] || 0) - (d.clocks[b.name] || 0))
);

/** Cast members the story has not met yet (by the canon's character list). */
function unmetCast(story, d) {
  const known = new Set((story.characters || []).map((c) => norm(c.name)));
  return planOf(story).cast.filter((c) => !d.introduced.includes(c.name) && !known.has(norm(c.name)));
}

/** Truths that still have a clue the player has not been given. */
function openClues(story, d) {
  return planOf(story).truths
    .map((t) => ({ truth: t, index: d.clues[t.id] || 0 }))
    .filter(({ truth, index }) => index < truth.clues.length);
}

function dormantThreads(story, turn) {
  return (story.storyThreads || [])
    .filter((t) => t.status === 'active' && turn - (t.updatedTurn || t.openedTurn || 0) >= DORMANT_TURNS)
    .sort((a, b) => (a.updatedTurn || a.openedTurn || 0) - (b.updatedTurn || b.openedTurn || 0));
}

/** Truths whose every clue has been given and whose answer has not come out. */
function ripeTruths(story, d) {
  return planOf(story).truths.filter((t) => (
    t.answer && t.clues.length > 0 && (d.clues[t.id] || 0) >= t.clues.length && !(d.revealed || []).includes(t.id)
  ));
}

class DirectorService {
  /**
   * Decide this turn's move and apply its bookkeeping to `story.gm.director`.
   *
   * @param {object} story
   * @param {object} opts
   * @param {object|null} opts.check   the engine's skill check, if one was rolled
   * @param {object|null} opts.ruling  the adjudication (`stake`, `kind`)
   * @param {number} opts.turn
   * @param {Function} [opts.rng]
   * @returns {{kind: string, text: string, move: string|null}} `text` is the
   *          instruction the narrator is given; `move` names what was done
   */
  direct(story, { check = null, ruling = null, turn = 0, rng = Math.random } = {}) {
    const d = directorState(story);
    const beat = check
      ? this.afterCheck(story, d, { check, ruling, turn, rng })
      : this.withoutCheck(story, d, { ruling, turn, rng });

    d.quietTurns = beat.move ? 0 : d.quietTurns + 1;
    if (beat.move) d.lastMove = beat.move;
    d.log.push({ turn, kind: beat.kind, move: beat.move, text: clip(beat.text, 300) });
    if (d.log.length > 12) d.log.splice(0, d.log.length - 12);
    story.markModified?.('gm');
    return beat;
  }

  /* ───────────────────────────── after a roll ───────────────────────────── */

  afterCheck(story, d, { check, ruling, turn, rng }) {
    const stake = ruling?.stake ? ` What was at risk: ${clip(ruling.stake, 160)}.` : '';
    switch (check.outcome) {
      case 'critical': {
        const bonus = this.clueFor(story, d) || this.revealFor(story, d) || this.quietMove(story, d, { turn, rng, force: false });
        return {
          kind: 'critical',
          move: bonus?.move || null,
          text: `OUTCOME — CRITICAL SUCCESS. The player's attempt works better than they hoped. Show it working, then give them an extra advantage they did not ask for: ${bonus ? bonus.text : 'an opening, a discovery, or an enemy caught off guard.'}`
        };
      }
      case 'success': {
        // A success earns something. Searching or studying turns up the next
        // clue more often than not; and if the table has been quiet, the world
        // still moves once the player's win has landed.
        const searching = ruling?.kind === 'look';
        const found = searching && rng() < CLUE_ON_SUCCESS_CHANCE ? (this.clueFor(story, d) || this.revealFor(story, d)) : null;
        const after = found ? null : this.quietMove(story, d, { turn, rng, force: false });
        const extra = found
          ? ` And in doing it they find something: ${found.text}`
          : after ? ` Then, once that has landed: ${after.text}` : ' Do not add a cost.';
        return {
          kind: 'success',
          move: found?.move || after?.move || null,
          text: `OUTCOME — SUCCESS. The player's attempt works, cleanly. Show it working and what it changes.${extra}`
        };
      }
      case 'mixed': {
        const cost = this.softCost(story, d, { turn, rng });
        return {
          kind: 'mixed',
          move: cost.move,
          text: `OUTCOME — SUCCESS AT A COST. The player's attempt works, but: ${cost.text}${stake} Show the success first, then the cost landing. Both are real.`
        };
      }
      case 'disaster': {
        const hard = this.hardMove(story, d, { turn, rng, worst: true });
        return {
          kind: 'disaster',
          move: hard.move,
          text: `OUTCOME — DISASTER. The player's attempt fails badly.${stake} And on top of that: ${hard.text} Show the failure plainly and the consequence arriving. Do not soften either.`
        };
      }
      default: {
        const hard = this.hardMove(story, d, { turn, rng });
        return {
          kind: 'failure',
          move: hard.move,
          text: `OUTCOME — FAILURE. The player's attempt does not work.${stake} Because of it: ${hard.text} Show the failure plainly, then the consequence. The situation is now worse and different, never merely unchanged.`
        };
      }
    }
  }

  /** The cost of a near miss: real, but never the worst thing available. */
  softCost(story, d, { rng }) {
    const options = [
      { move: 'cost:attention', text: 'it draws attention — someone or something nearby now knows.' },
      { move: 'cost:time', text: 'it takes far longer than it should, and the delay matters.' },
      { move: 'cost:resource', text: 'it uses up or damages something the player was relying on (name it from their inventory if you can).' },
      { move: 'cost:harm', text: 'it hurts — the player takes a minor injury or strain that will slow them.' }
    ];
    return pick(options.filter((o) => o.move !== d.lastMove).length ? options.filter((o) => o.move !== d.lastMove) : options, rng);
  }

  /** What a failure costs. Prefers the plan; falls back to the generic moves. */
  hardMove(story, d, { turn, rng, worst = false }) {
    const options = [
      { move: 'hard:spot', text: 'the player is put in a spot — exposed, cornered or caught, with a hard choice in front of them right now.' },
      { move: 'hard:loss', text: 'the player loses something they were relying on: an item breaks or is taken, an escape route closes, or an ally is separated from them.' },
      { move: 'hard:harm', text: 'the player is hurt — an injury they can still act through, but one that will cost them in the next scene.' }
    ];
    // A front takes its next step because of the failure — when one is ready
    // (see FRONT_COOLDOWN_TURNS). A disaster always takes it if it can.
    const fronts = readyFronts(story, d, turn);
    if (fronts.length > 0 && (worst || rng() < 0.6)) {
      return this.tickFront(story, d, fronts[0], turn);
    }
    // Someone from the cast arriving at the worst moment is a consequence too.
    const unmet = unmetCast(story, d);
    if (unmet.length > 0 && rng() < 0.4) return this.introduce(story, d, unmet[0], turn, 'They arrive at the worst possible moment, and they see the player\'s failure.');
    const fresh = options.filter((o) => o.move !== d.lastMove);
    return pick(fresh.length ? fresh : options, rng);
  }

  /* ─────────────────────────── when nobody rolled ────────────────────────── */

  withoutCheck(story, d, { turn, rng }) {
    const soft = this.quietMove(story, d, { turn, rng, force: false });
    // A turn of pure talk or looking is the player's to have — once. Twice in
    // a row with nothing moving and the world moves instead.
    if (!soft) {
      return {
        kind: 'follow',
        move: null,
        text: `NO GM MOVE THIS TURN. Answer the player's action fully and concretely: what they find, what is said back, what it changes. If they talk to someone, that person answers in their own voice and wants something. End on a specific detail of the scene that invites the next action.`
      };
    }
    return {
      kind: 'gm_move',
      move: soft.move,
      text: `GM MOVE — make this happen during this narration, after the player's action has been answered: ${soft.text} It arrives; it is not hinted at. End with it on the table and the player needing to respond.`
    };
  }

  /**
   * A soft move if the table is due one: always after QUIET_LIMIT turns with
   * no move, sometimes a turn early. Null when the turn should be left alone.
   */
  quietMove(story, d, { turn, rng, force = false }) {
    const due = d.quietTurns >= QUIET_LIMIT;
    const restless = !due && d.quietTurns >= 1 && rng() < RESTLESS_CHANCE;
    if (!force && !due && !restless) return null;
    return this.softMove(story, d, { turn, rng });
  }

  /** The next ungiven clue to the truth the player knows least about, or null. */
  clueFor(story, d) {
    const clues = openClues(story, d);
    if (clues.length === 0) return null;
    const { truth, index } = clues.slice().sort((a, b) => a.index - b.index)[0];
    d.clues[truth.id] = index + 1;
    return {
      move: `clue:${truth.id}:${index + 1}`,
      text: `a clue, in the open where the player cannot miss it: ${clip(truth.clues[index], 220)} Show the thing itself. Do not explain what it means.`
    };
  }

  /**
   * An answer, in the author's words. The narrator is never shown an answer
   * before this — and until it had this, one that was pressed for an answer
   * made its own (2026-12-01: a nine-year-old handed over a badge reading
   * "Core Systems Architect, Level 5", against a plan that made him the lead
   * engineer's son). An answer comes out once every clue to it has, and then
   * it is stated to the narrator word for word and kept in front of it.
   */
  revealFor(story, d) {
    const ripe = ripeTruths(story, d);
    if (ripe.length === 0) return null;
    const truth = ripe[0];
    d.revealed.push(truth.id);
    return {
      move: `reveal:${truth.id}`,
      text: `an answer comes out, beyond doubt, through something the player sees, finds or is told in this scene. The question was: "${clip(truth.question, 160)}" The answer is exactly this — state it plainly, add nothing to it and change nothing in it: ${clip(truth.answer, 300)}`
    };
  }

  /** Bring a cast member into the scene and into canon. */
  introduce(story, d, who, turn, how = 'They speak first and they press for what they want.') {
    d.introduced.push(who.name);
    this.addCastToCanon(story, who, turn);
    return {
      move: `introduce:${who.name}`,
      text: `${who.name} enters the scene (${clip(who.role, 120)}). They want: ${clip(who.want, 160)}. They talk like this: ${clip(who.voice, 100) || 'plainly'}. ${how}`
    };
  }

  /**
   * A move made unasked. Candidates come from the plan first; a story with no
   * plan (one from before 2026-12, or whose author pass failed) still gets the
   * generic ones, so it is never left with a game master that only reacts.
   */
  softMove(story, d, { turn, rng }) {
    const candidates = [];

    const unmet = unmetCast(story, d);
    if (unmet.length > 0) candidates.push({ kind: 'introduce', weight: 3, apply: () => this.introduce(story, d, unmet[0], turn) });

    const fronts = readyFronts(story, d, turn);
    if (fronts.length > 0) candidates.push({ kind: 'front', weight: 3, apply: () => this.tickFront(story, d, fronts[0], turn) });

    const clues = openClues(story, d);
    if (clues.length > 0) candidates.push({ kind: 'clue', weight: 2, apply: () => this.clueFor(story, d) });
    if (ripeTruths(story, d).length > 0) candidates.push({ kind: 'reveal', weight: 3, apply: () => this.revealFor(story, d) });

    const dormant = dormantThreads(story, turn);
    if (dormant.length > 0) {
      const thread = dormant[0];
      candidates.push({
        kind: 'thread',
        weight: 2,
        apply: () => {
          thread.updatedTurn = turn;
          return {
            move: `thread:${thread.name}`,
            text: `the unresolved matter of "${clip(thread.name, 80)}" (${clip(thread.description, 160)}) pushes back into the scene — something happens that makes it urgent again.`
          };
        }
      });
    }

    const situations = planOf(story).situations
      .map((text, i) => ({ text, i }))
      .filter((s) => !d.situationsUsed.includes(s.i));
    if (situations.length > 0) {
      const s = situations[0];
      candidates.push({
        kind: 'situation',
        weight: 1,
        apply: () => {
          d.situationsUsed.push(s.i);
          return { move: `situation:${s.i}`, text: `the story turns toward this situation, and its first sign reaches the player now: ${clip(s.text, 240)}` };
        }
      });
    }

    // Always available, plan or no plan.
    candidates.push(
      { kind: 'soft', weight: 1, apply: () => ({ move: 'soft:arrival', text: 'someone arrives who wants something from the player — give them a name, a reason to be here and the first line.' }) },
      { kind: 'soft', weight: 1, apply: () => ({ move: 'soft:complication', text: 'something the player was counting on stops being true: a thing breaks, runs low, or a way is blocked. It needs dealing with now.' }) },
      { kind: 'soft', weight: 1, apply: () => ({ move: 'soft:danger', text: 'a danger that was distant becomes close. Show its first unmistakable sign: a sound, a light, a shape, a voice.' }) }
    );

    // Not the same kind of move twice running.
    const kindOf = (move) => String(move || '').split(':')[0];
    const lastKind = kindOf(d.lastMove);
    const total = candidates.reduce((n, c) => n + c.weight, 0);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      let roll = rng() * total;
      let chosen = candidates[candidates.length - 1];
      for (const c of candidates) {
        roll -= c.weight;
        if (roll < 0) { chosen = c; break; }
      }
      // The kind is on the candidate, so a re-roll happens before any state
      // is touched.
      if (chosen.kind !== lastKind || attempt === 5 || candidates.length === 1) return chosen.apply();
    }
    return candidates[0].apply();
  }

  /**
   * Advance a front's clock and return the step that just happened. A full
   * clock retires the front: its doom has occurred and becomes a thread the
   * player now has to live with.
   */
  tickFront(story, d, front, turn, by = 1) {
    const size = front.steps.length;
    const before = d.clocks[front.name] || 0;
    const after = Math.min(size, before + by);
    d.clocks[front.name] = after;
    d.lastFrontTurn = turn;
    const step = front.steps[after - 1];
    if (after >= size) {
      d.done.push(front.name);
      if (!Array.isArray(story.storyThreads)) story.storyThreads = [];
      story.storyThreads.push({
        name: clip(`${front.name}: it happened`, 60),
        description: clip(front.doom || step, 300),
        type: 'consequence',
        status: 'active',
        characterNames: [],
        openedTurn: turn,
        updatedTurn: turn
      });
      return {
        move: `front:${front.name}:doom`,
        text: `${front.name} gets what it was after. This happens now and cannot be undone this turn: ${clip(front.doom || step, 240)}`
      };
    }
    return {
      move: `front:${front.name}:${after}`,
      // The step, not the agenda: what the front is ultimately after is one of
      // the story's secrets, and a narrator told it will say it out loud.
      text: `${front.name} makes a move, and the player sees or hears the evidence of it — show the sign, not an explanation: ${clip(step, 240)}`
    };
  }

  /**
   * A cast member the director brings in becomes a canonical character at
   * once, with the want and voice the author gave them — so they are in the
   * narrator's CHARACTERS PRESENT block this turn and every turn after,
   * instead of being reinvented by whichever model narrates next.
   */
  addCastToCanon(story, who, turn) {
    if (!Array.isArray(story.characters)) story.characters = [];
    if (story.characters.some((c) => norm(c.name) === norm(who.name))) return;
    story.characters.push({
      name: who.name,
      description: who.role || 'A person in this story.',
      personality: who.voice ? `Speaks ${who.voice}` : '',
      motivation: who.want || '',
      status: 'alive',
      isPlayer: false,
      locationName: story.worldState?.currentLocationName || '',
      firstAppearedTurn: turn,
      lastSeenTurn: turn,
      knowledge: [],
      relationships: []
    });
  }

  /** A debug view of the plan's state, for `debug: true` turns and playtests. */
  describe(story) {
    const d = story.gm?.director;
    if (!d) return null;
    return {
      quietTurns: d.quietTurns,
      lastMove: d.lastMove,
      clocks: liveFronts(story, d).map((f) => `${f.name} ${d.clocks[f.name] || 0}/${f.steps.length}`),
      done: d.done,
      cluesGiven: Object.values(d.clues).reduce((n, v) => n + v, 0),
      revealed: d.revealed || [],
      introduced: d.introduced
    };
  }
}

export default new DirectorService();
