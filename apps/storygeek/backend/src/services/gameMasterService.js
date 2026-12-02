/**
 * gameMasterService — everything the engine decides about a turn BEFORE the
 * narrator writes it.
 *
 * The old order asked the narrator first: it wrote a draft, optionally asked
 * for a roll with a `ROLL:` line, the engine rolled, and a second full
 * narration call rewrote the draft around the result — two large calls a turn,
 * and a model deciding for itself whether the dice mattered. The new order:
 *
 *   1. ruling    one small structured call: can the action happen at all
 *                given where things stand, is the outcome uncertain, which of
 *                the character's traits applies, how hard is it, what is at
 *                risk. (Fail-soft: a keyword read of the action stands in.)
 *   2. check     the engine rolls d20 + trait against the difficulty.
 *   3. direct    the director turns the outcome — or two quiet turns — into
 *                this turn's GM move. No model.
 *   4. narrate   ONE narration call, told the outcome and the move.
 *
 * The narrator never decides whether someone is hurt; it is told what
 * happened and writes it. That is also what keeps a timid model from
 * softening an outcome: there is nothing left for it to decide.
 */
import aiService from './aiService.js';
import diceService from './diceService.js';
import directorService from './directorService.js';
import sceneLedgerService from './sceneLedgerService.js';

const norm = (s) => String(s || '').trim().toLowerCase();
const clip = (s, n) => {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const KINDS = ['action', 'talk', 'look', 'move', 'wait'];
const DIFFICULTIES = ['easy', 'normal', 'hard', 'desperate'];
const RULING_TIMEOUT_MS = 12000;

export const RULING_SCHEMA = Object.freeze({
  name: 'turn_ruling',
  description: 'Whether a player action needs a dice roll, and how hard it is.',
  schema: {
    type: 'object',
    required: ['kind', 'roll', 'stake'],
    properties: {
      kind: { type: 'string', enum: KINDS },
      roll: { type: 'boolean' },
      trait: { type: 'string' },
      difficulty: { type: 'string', enum: DIFFICULTIES },
      stake: { type: 'string' },
      premise: { type: 'string', enum: ['ok', 'wrong'] },
      correction: { type: 'string' }
    }
  }
});

const RULING_SYSTEM = `You are the rules referee of a tabletop role-playing game. You read ONE player action and rule on it. You do not narrate.

Reply with JSON only:
{ "premise": "ok|wrong", "correction": "if wrong: what is actually the case, in under 20 words; otherwise empty", "kind": "action|talk|look|move|wait", "roll": true|false, "trait": "the ONE listed trait that applies, or none", "difficulty": "easy|normal|hard|desperate", "stake": "what goes wrong if it fails, in under 15 words" }

Premise comes first. WHERE THINGS STAND and CARRYING are the engine's record of this moment, and a player sometimes writes an action that the record makes impossible. "premise" is "wrong" ONLY when the action, as written, relies on something the record contradicts:
- operating a thing recorded as out of fuel, dead, broken, empty, lost or somewhere else (driving or switching off a truck that is out of fuel; firing a gun that is at the bottom of a river);
- speaking to, touching, or pointing at a person recorded as somewhere else; or treating a person who is WITH the character as being held by, hidden by or standing with someone else;
- taking out, using or handing over an object the character is supposed to have on them when CARRYING does not list it (pulling a satellite phone from a jacket when CARRYING has no phone: "You have no satellite phone."). CARRYING is complete: what is not on it is not in their pockets. Things lying in the scene are different — picking those up is ok;
- being in a place the character is not.
Then "correction" says what the record says, as a plain fact ("The truck is out of fuel and its engine is already dead." / "The boy is at your side, not with her."), and "roll" is false.
Premise is "ok" when the record is silent on the matter, when the action is only risky, unlikely or foolish, and when the action is an attempt to CHANGE what the record says (refuelling or repairing the dead truck, going to find the person who left).

When to roll:
- roll = true only when the outcome is genuinely uncertain AND failing would change the situation: fighting, sneaking, forcing or fixing something under pressure, persuading someone who is unwilling, searching for something hidden, a dangerous crossing, a chase.
- roll = false for ordinary conversation, looking around, moving somewhere unopposed, using something the way it is meant to be used, resting, and anything trivially easy or plainly impossible.
- Talking to someone friendly, frightened or willing is never a roll. Only persuading, deceiving or threatening someone who does NOT want to go along is.
- When in doubt between the two, and someone or something is actively opposing the player, roll. Otherwise do not.
- Always fill "stake", even when roll is false: say what is at risk in this moment.

Difficulty: "normal" is the default and the right answer most of the time. easy = favourable and unhurried. hard = clearly outmatched, or badly hurt. desperate = nearly hopeless, and they know it. Being in danger does not by itself make something hard.
Stake: what gets WORSE on a failure — a position lost, an alarm raised, an injury, a thing broken, time gone. Proportionate to the action. Never the character's death.
Trait: choose only from the list given, or "none".`;

class GameMasterService {
  /**
   * Rule, roll and direct one turn.
   *
   * @returns {Promise<{ruling, check, beat, diceResult, diceMeta}>} `check`
   *          and `diceResult` are null when nothing was rolled. `diceResult`
   *          is the shape the play screen already draws.
   */
  async prepareTurn(story, userInput, { userToken = null, turn = 0, rng = Math.random } = {}) {
    const player = (story.characters || []).find((c) => c.isPlayer) || null;
    const traits = (player?.skills || []).map((s) => ({ name: s.name, mod: Math.max(0, Math.min(3, Number(s.level) || 0)) }));

    const ruling = await this.rule(story, userInput, { traits, userToken });

    let check = null;
    if (ruling.roll && ruling.premise !== 'wrong') {
      // The referee is asked for one trait and sometimes answers with the
      // whole list, bonuses and all ("Electrical Engineering +3, Resourceful
      // S…" — first live playtest, where an electrician rigging a pump rolled
      // with no bonus). So: whichever of the character's traits the answer
      // names first.
      const named = norm(ruling.trait);
      const trait = named
        ? traits
          .map((t) => ({ t, at: named.indexOf(norm(t.name)) }))
          .filter((m) => m.at !== -1)
          .sort((a, b) => a.at - b.at)[0]?.t || null
        : null;
      check = diceService.check({
        modifier: trait?.mod || 0,
        difficulty: ruling.difficulty,
        trait: trait?.name || null,
        rng
      });
      check.trait = trait?.name || null;
      check.context = clip(ruling.stake, 200);
    }

    const beat = directorService.direct(story, { check, ruling, turn, rng });
    // The player assumed something the record contradicts. A human game
    // master says "the truck's dead, remember?"; the narrator is told to say
    // it inside the story, ahead of whatever else this turn holds.
    if (ruling.premise === 'wrong' && ruling.correction) {
      beat.premise = ruling.correction;
      beat.text = `THE PLAYER'S ACTION ASSUMES SOMETHING THAT IS NOT SO. The fact: ${clip(ruling.correction, 200)} Do not go along with the mistake and do not explain it away. Show, inside the story and in the first sentences, what actually happens when they try: the thing does not work, the person is not where they looked, the hand closes on nothing. Then carry on with whatever part of their action is still possible. After that — ${beat.text}`;
    }

    return {
      ruling,
      check,
      beat,
      diceResult: check,
      diceMeta: check
        ? { requested: true, situation: check.trait || ruling.kind || 'check', reason: clip(ruling.stake, 120) || null, outcome: check.outcome, source: ruling.source }
        : null
    };
  }

  /**
   * The ruling. A small, fast, structured call; when no model answers, the
   * keyword read below stands in, so the dice never depend on the referee
   * being reachable.
   */
  async rule(story, userInput, { traits = [], userToken = null } = {}) {
    // `why` travels with the ruling so a playtest can tell "no referee
    // answered" (and so nothing checked the premise) from a real ruling.
    const fallback = (why = 'unavailable') => ({ ...this.ruleByKeyword(userInput), fallbackReason: why });
    try {
      if (typeof aiService.feature !== 'function') return fallback('no client');
      const result = await aiService.feature('ruling', {
        messages: [
          { role: 'system', content: RULING_SYSTEM },
          { role: 'user', content: this.buildRulingPrompt(story, userInput, traits) }
        ],
        schema: RULING_SCHEMA,
        need: 'structured:fast',
        maxTokens: 220,
        temperature: 0.1,
        quotaKey: aiService.quotaKeyFor?.(story)
      }, { userToken, timeoutMs: RULING_TIMEOUT_MS });
      if (!result?.ok || !result.data || typeof result.data !== 'object') return fallback(result?.reason || 'no data');
      return this.sanitizeRuling(result.data, 'model');
    } catch (error) {
      console.warn('Ruling unavailable (keyword read used):', error.message);
      return fallback('error');
    }
  }

  buildRulingPrompt(story, userInput, traits) {
    const last = [...(story.events || [])].reverse().find((e) => e.type !== 'dialogue');
    const carrying = ((story.characters || []).find((c) => c.isPlayer)?.inventory || [])
      .map((i) => `${i.name} x${i.quantity}`).join(', ');
    return `SCENE: ${clip(story.worldState?.currentSituation, 240) || 'unknown'} (at ${clip(story.worldState?.currentLocationName, 80) || 'an unnamed place'})
WHERE THINGS STAND:
${sceneLedgerService.render(story) || '(no record yet — premise is ok)'}
CARRYING: ${clip(carrying, 300) || '(nothing recorded)'}
JUST NOW: ${clip(last?.description, 500) || '(the story is starting)'}
THE CHARACTER'S TRAITS: ${traits.length ? traits.map((t) => `${t.name} +${t.mod}`).join(', ') : 'none listed'}

PLAYER ACTION:
${clip(userInput, 800)}

JSON:`;
  }

  sanitizeRuling(raw, source) {
    const kind = KINDS.includes(raw.kind) ? raw.kind : 'action';
    const roll = raw.roll === true || raw.roll === 'true';
    const trait = typeof raw.trait === 'string' && norm(raw.trait) !== 'none' ? raw.trait.trim().slice(0, 120) : '';
    return {
      kind,
      roll,
      trait,
      difficulty: DIFFICULTIES.includes(raw.difficulty) ? raw.difficulty : 'normal',
      stake: typeof raw.stake === 'string' ? raw.stake.trim().slice(0, 200) : '',
      // A premise is only "wrong" when the referee also said what is true:
      // a bare flag gives the narrator nothing to show.
      premise: raw.premise === 'wrong' && typeof raw.correction === 'string' && raw.correction.trim() ? 'wrong' : 'ok',
      correction: raw.premise === 'wrong' && typeof raw.correction === 'string' ? raw.correction.trim().slice(0, 200) : '',
      source
    };
  }

  /**
   * The referee's stand-in. Deliberately narrower than the list it replaced:
   * that one rolled on "find", "quiet" and "search" anywhere in a sentence, so
   * "I quietly ask if she can find her brother" was an investigation check.
   * These are verbs that open the action and name a contest.
   */
  ruleByKeyword(userInput) {
    const input = norm(userInput);
    const starts = (re) => re.test(input);
    let kind = 'action';
    let roll = false;
    if (starts(/\bi\s+(?:\w+ly\s+)?(attack|shoot|stab|swing|punch|tackle|fire at|charge|fight|ambush)\b/)) roll = true;
    else if (starts(/\bi\s+(?:\w+ly\s+)?(sneak|creep|slip past|hide from|pick the lock|pick (?:his|her|their) pocket)\b/)) roll = true;
    else if (starts(/\bi\s+(?:\w+ly\s+)?(convince|persuade|intimidate|threaten|bluff|lie to|bargain with|negotiate with)\b/)) roll = true;
    else if (starts(/\bi\s+(?:\w+ly\s+)?(force|break|smash|pry|hotwire|hack|disarm|defuse|climb|jump|leap|swim|run for|outrun|dodge)\b/)) roll = true;
    else if (starts(/\bi\s+(?:\w+ly\s+)?(say|ask|tell|reply|answer|talk|greet|whisper|shout|call out)\b/) || /^["“]/.test(input)) kind = 'talk';
    else if (starts(/\bi\s+(?:\w+ly\s+)?(look|watch|listen|examine|inspect|study|read|check)\b/)) kind = 'look';
    else if (starts(/\bi\s+(?:\w+ly\s+)?(go|walk|head|drive|ride|travel|return|follow|leave|enter)\b/)) kind = 'move';
    else if (starts(/\bi\s+(?:\w+ly\s+)?(wait|rest|sleep|camp|sit)\b/)) kind = 'wait';
    return { kind, roll, trait: '', difficulty: 'normal', stake: '', premise: 'ok', correction: '', source: 'keyword' };
  }

  /**
   * Phrases the narrator keeps reaching for.
   *
   * *The Reboot* said "twin halogen headlights cast an eerie glow" in nearly
   * every turn, and telling the model "do not repeat yourself" changed
   * nothing — it cannot see a pattern it is told about in the abstract. It can
   * avoid a phrase it is shown. So the engine finds them: any run of three to
   * five words that opened or appeared in two or more of the last few
   * narrations, longest and most frequent first.
   *
   * @param {Array<{type, description}>} events
   * @returns {string[]} up to `limit` phrases, lower-cased
   */
  bannedPhrases(events, { window = 5, limit = 8 } = {}) {
    const narrations = (events || [])
      .filter((e) => e && e.type !== 'dialogue' && typeof e.description === 'string')
      .slice(-window)
      .map((e) => e.description);
    if (narrations.length < 2) return [];

    const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'to', 'in', 'on', 'at', 'is', 'it', 'you', 'your', 'with', 'for', 'as', 'by', 'from', 'that', 'this', 'are', 'was', 'be', 'but', 'or', 'into', 'its', 'his', 'her', 'their', 'they', 'he', 'she', 'not', 'no']);
    const counts = new Map();
    for (const text of narrations) {
      const words = text.toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter(Boolean);
      const seenHere = new Set();
      for (let n = 5; n >= 3; n -= 1) {
        for (let i = 0; i + n <= words.length; i += 1) {
          const gram = words.slice(i, i + n);
          // A phrase is worth banning when it carries content, not when it is
          // "and then you are" — at least two words that are not glue.
          if (gram.filter((w) => !STOP.has(w) && w.length > 2).length < 2) continue;
          const key = gram.join(' ');
          if (seenHere.has(key)) continue;
          seenHere.add(key);
          counts.set(key, (counts.get(key) || 0) + 1);
        }
      }
    }
    const repeated = [...counts.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => (b[1] - a[1]) || (b[0].length - a[0].length));
    // Keep the longest form of an overlapping run: "eerie glow across the"
    // makes "eerie glow across" redundant.
    const kept = [];
    for (const [phrase] of repeated) {
      if (kept.some((k) => k.includes(phrase) || phrase.includes(k))) {
        const idx = kept.findIndex((k) => phrase.includes(k) && phrase.length > k.length);
        if (idx !== -1) kept[idx] = phrase;
        continue;
      }
      kept.push(phrase);
      if (kept.length >= limit) break;
    }
    return kept;
  }
}

export default new GameMasterService();
