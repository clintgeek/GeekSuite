/**
 * authorService — the story bible and the hidden plan, written once at setup.
 *
 * Why this exists (DOCS/REVIEW_2026-12.md §5a): the one story played on the
 * continuity engine, *The Reboot*, died of boredom at turn 17. Seventeen turns
 * were a drive and a gas station; the game master echoed each action back
 * with fog and asked "What do you do?". The engine remembered what was true
 * and had no idea what the story was — no premise it was holding to, no one
 * who wanted anything, no answer behind any of its mysteries, so nothing it
 * could plant a clue toward.
 *
 * A human game master prepares before the table sits down. This is that
 * preparation, in one call, off the turn:
 *
 *   bible   what the story is and how it sounds — premise, tone, a sample of
 *           the voice, the world's few rules. The narrator reads it every turn.
 *   pc      the player's character as a sheet: traits the dice use, gear the
 *           engine counts, a goal.
 *   plan    HIDDEN. The truths behind the mysteries with a ladder of clues
 *           each, the fronts (people and forces with an agenda and a clock),
 *           a cast who each want something, and situations — not a plot. The
 *           player decides what happens; the plan decides what the world was
 *           doing anyway.
 *
 * Fail-soft, like every aux call here: if no model can write a plan the story
 * starts with a small one built from the player's own words, and the director
 * works from that.
 */
import aiService from './aiService.js';
import sceneLedgerService from './sceneLedgerService.js';

/** A cast member who starts the story at the player's side. */
export const COMPANION = /\b(companion|passenger|travell?ing with|sidekick|ward|the (?:boy|girl|kid|child))\b/i;
const TECH_LEVELS = ['primitive', 'medieval', 'renaissance', 'industrial', 'modern', 'futuristic'];
const NOTHING = /^\s*(?:n\/?a|none|nothing|unknown|-+)\.?\s*$/i;
const AUTHOR_TIMEOUT_MS = 60000;
/** A plan is planning, not narration: it may wait for a better model. */
const AUTHOR_NEED = 'prose+structured:deep';

const str = (v, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v) => (Array.isArray(v) ? v : []);
const clampInt = (v, lo, hi, fallback) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

export const AUTHOR_SCHEMA = Object.freeze({
  name: 'story_plan',
  description: 'A story bible, a player character sheet and a hidden game-master plan.',
  schema: {
    type: 'object',
    required: ['bible', 'pc', 'plan'],
    properties: {
      bible: {
        type: 'object',
        required: ['premise', 'tone', 'voiceSample', 'setting', 'techLevel'],
        properties: {
          premise: { type: 'string' },
          tone: { type: 'string' },
          voiceNotes: { type: 'string' },
          voiceSample: { type: 'string' },
          setting: { type: 'string' },
          techLevel: { type: 'string', enum: TECH_LEVELS },
          rules: { type: 'array', items: { type: 'string' } }
        }
      },
      pc: {
        type: 'object',
        required: ['name', 'description', 'traits'],
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          goal: { type: 'string' },
          traits: { type: 'array', items: { type: 'object', required: ['name', 'mod'], properties: { name: { type: 'string' }, mod: { type: 'integer' } } } },
          gear: { type: 'array', items: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, qty: { type: 'integer' } } } }
        }
      },
      plan: {
        type: 'object',
        required: ['truths', 'fronts', 'cast', 'situations'],
        properties: {
          truths: { type: 'array', items: { type: 'object', required: ['question', 'answer', 'clues'], properties: { question: { type: 'string' }, answer: { type: 'string' }, clues: { type: 'array', items: { type: 'string' } } } } },
          fronts: { type: 'array', items: { type: 'object', required: ['name', 'agenda', 'steps'], properties: { name: { type: 'string' }, agenda: { type: 'string' }, steps: { type: 'array', items: { type: 'string' } }, doom: { type: 'string' } } } },
          cast: { type: 'array', items: { type: 'object', required: ['name', 'role', 'want', 'voice'], properties: { name: { type: 'string' }, role: { type: 'string' }, want: { type: 'string' }, voice: { type: 'string' }, secret: { type: 'string' } } } },
          situations: { type: 'array', items: { type: 'string' } },
          hooks: { type: 'array', items: { type: 'string' } }
        }
      }
    }
  }
});

const AUTHOR_SYSTEM = `You are the author preparing a tabletop role-playing campaign for one adult player, the way a good game master prepares before the first session. You write a plan, not a story: the player decides what happens.

Write for the genre the player asked for, whatever it is — conspiracies, ghosts, aliens, submarines, a quiet village with something wrong in it. Dark material is fine; this is fiction.

Reply with one JSON object and nothing else:

{
  "bible": {
    "premise": "two sentences: the situation and what makes it interesting",
    "tone": "three to six words",
    "voiceNotes": "one sentence on how the narration should sound",
    "voiceSample": "60 to 90 words of narration in exactly that voice: second person, present tense, concrete physical detail, no purple prose. A moment from this story that is NOT the opening.",
    "setting": "one or two sentences: where and when",
    "techLevel": "primitive|medieval|renaissance|industrial|modern|futuristic",
    "rules": ["up to three short facts about how this world works that the narration must never break"]
  },
  "pc": {
    "name": "the player's character, from what they told you; invent a fitting name only if they gave none",
    "description": "one sentence",
    "goal": "what they want right now",
    "traits": [{ "name": "one or two words, something they are good at", "mod": 1 to 3 }],
    "gear": [{ "name": "an item that matters", "qty": 1 }]
  },
  "plan": {
    "truths": [{ "question": "a mystery the player will wonder about", "answer": "the real answer — specific, surprising, and fair", "clues": ["three clues, from faint to nearly conclusive, each a thing that can be FOUND or SEEN or SAID"] }],
    "fronts": [{ "name": "a person, group or force", "agenda": "what it is trying to do, whether or not the player is watching", "steps": ["four to six things it does, in order, each visible in the fiction; the last one is what happens if nobody stops it"], "doom": "that last step, in one sentence" }],
    "cast": [{ "name": "", "role": "who they are", "want": "what they want from the player or the situation, right now", "voice": "how they talk, in a few words", "secret": "something they are hiding, or empty" }],
    "situations": ["five or six charged situations the player could walk into — each a place, a problem and someone in it. Not a sequence."],
    "hooks": ["every open question or goal already in what the player wrote — each restated in under ten words ("Who is the kid?", "Reach my family near Springfield"), never a sentence copied from their text"]
  }
}

Requirements:
- 3 or 4 traits with mods from 1 to 3, taken from who the character is, and DIFFERENT in kind: their trade, something physical, and something about how they deal with people or danger. (An electrician is not three kinds of repair.) 2 to 6 gear items. Anything that runs out is its OWN item with a qty: a gun is one item and its ammunition is another ("Shotgun" x1, "Shotgun shells" x8), and the same for fuel, food and water.
- 2 or 3 truths. The answers must connect to each other and to the fronts.
- 2 or 3 fronts. At least one is a person or group with a face.
- 4 to 6 cast members who each WANT something. No two alike. Give them names.
- If the player named a companion or anyone else, they are in the cast, with "companion" in their role, and one truth is about them.
- Keep every string short. No string over 300 characters except voiceSample.`;

class AuthorService {
  /**
   * Write the bible, sheet and plan for a new story.
   *
   * @param {object} input  `{ prompt, answers, title, genre }` — the player's
   *        own words: the opening prompt and their answers to the setup questions
   * @param {object} story  for the conversation id and the cap bucket
   * @param {string|null} userToken
   * @returns {Promise<{bible, pc, plan, source: 'model'|'fallback', modelUsed: string|null}>}
   *          never throws
   */
  async writePlan(input, story = null, userToken = null) {
    const fallback = () => ({ ...this.fallbackPlan(input), source: 'fallback', modelUsed: null });
    try {
      const result = await aiService.feature('author', {
        messages: [
          { role: 'system', content: AUTHOR_SYSTEM },
          { role: 'user', content: this.buildBrief(input) }
        ],
        schema: AUTHOR_SCHEMA,
        need: AUTHOR_NEED,
        maxTokens: 3000,
        temperature: 0.8,
        cache: false,
        quotaKey: aiService.quotaKeyFor(story)
      }, { userToken, timeoutMs: AUTHOR_TIMEOUT_MS });

      if (!result.ok) {
        console.warn('Author pass unavailable (story starts on the fallback plan):', result.reason);
        return fallback();
      }
      const raw = typeof result.data === 'string' ? this.parseLoose(result.data) : result.data;
      const clean = this.sanitize(raw, input);
      if (!clean) {
        console.warn('Author pass returned nothing usable (story starts on the fallback plan)');
        return fallback();
      }
      const provenance = result.provenance || {};
      return {
        ...clean,
        source: 'model',
        modelUsed: provenance.provider && provenance.model ? `${provenance.provider}:${provenance.model}` : null
      };
    } catch (error) {
      console.error('Author pass failed (story starts on the fallback plan):', error.message);
      return fallback();
    }
  }

  buildBrief({ prompt = '', answers = '', title = '', genre = '' } = {}) {
    return `TITLE: ${str(title, 120) || 'Untitled'}
GENRE: ${str(genre, 60) || 'not stated'}

WHAT THE PLAYER ASKED FOR:
${str(prompt, 3000)}

WHAT THEY ADDED WHEN ASKED:
${str(answers, 3000) || '(nothing)'}

JSON:`;
  }

  /** A model asked for JSON sometimes answers with JSON in a fence. */
  parseLoose(text) {
    const raw = String(text || '').replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
    const start = raw.indexOf('{');
    const end = raw.lastIndexOf('}');
    if (start === -1 || end <= start) return null;
    try {
      return JSON.parse(raw.slice(start, end + 1));
    } catch {
      try {
        return JSON.parse(raw.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1'));
      } catch {
        return null;
      }
    }
  }

  /**
   * Coerce whatever came back into the shape the director reads, dropping
   * what is malformed. Returns null when there is not enough to be a plan —
   * a premise and at least one thing that can happen.
   */
  sanitize(raw, input = {}) {
    const briefText = `${input?.prompt || ''} ${input?.answers || ''}`.toLowerCase();
    if (!raw || typeof raw !== 'object') return null;
    const b = raw.bible || {};
    const p = raw.pc || {};
    const pl = raw.plan || {};

    const bible = {
      premise: str(b.premise, 500),
      tone: str(b.tone, 80),
      voiceNotes: str(b.voiceNotes, 240),
      voiceSample: str(b.voiceSample, 900),
      setting: str(b.setting, 400),
      techLevel: TECH_LEVELS.includes(b.techLevel) ? b.techLevel : 'modern',
      rules: list(b.rules).map((r) => str(r, 200)).filter(Boolean).slice(0, 3)
    };

    const traits = list(p.traits)
      .map((t) => ({ name: str(t?.name, 40), mod: clampInt(t?.mod, 1, 3, 1) }))
      .filter((t) => t.name)
      .slice(0, 4);
    const pc = {
      name: str(p.name, 60),
      description: str(p.description, 300),
      goal: str(p.goal, 200),
      traits,
      gear: list(p.gear)
        .map((g) => ({ name: str(g?.name, 60), qty: clampInt(g?.qty, 1, 999, 1) }))
        .filter((g) => g.name)
        .slice(0, 6)
    };

    const truths = list(pl.truths)
      .map((t, i) => ({
        id: `truth_${i + 1}`,
        question: str(t?.question, 200),
        answer: str(t?.answer, 300),
        clues: list(t?.clues).map((c) => str(c, 240)).filter(Boolean).slice(0, 4)
      }))
      .filter((t) => t.question && t.answer)
      .slice(0, 3);

    const fronts = list(pl.fronts)
      .map((f) => {
        const steps = list(f?.steps).map((s) => str(s, 240)).filter(Boolean).slice(0, 6);
        return { name: str(f?.name, 80), agenda: str(f?.agenda, 240), steps, doom: str(f?.doom, 240) || steps[steps.length - 1] || '' };
      })
      .filter((f) => f.name && f.steps.length >= 2)
      .slice(0, 3);

    const seen = new Set();
    const cast = list(pl.cast)
      .map((c) => ({ name: str(c?.name, 60), role: str(c?.role, 160), want: str(c?.want, 200), voice: str(c?.voice, 120), secret: str(c?.secret, 200) }))
      .filter((c) => {
        const key = c.name.toLowerCase();
        // "Jim (deceased neighbour) wants N/A" is not a cast member: the cast is
        // people who can walk into a scene wanting something.
        if (!c.name || !c.want || NOTHING.test(c.want) || seen.has(key) || key === pc.name.toLowerCase()) return false;
        seen.add(key);
        return true;
      })
      .slice(0, 6);

    const plan = {
      truths,
      fronts,
      cast,
      situations: list(pl.situations).map((s) => str(s, 260)).filter(Boolean).slice(0, 6),
      // A hook is a question or a goal in a few words. One model handed
      // back the player's brief a sentence at a time ("Six weeks ago the
      // Callaway reactor went up and took the g…" became a quest), so: a long
      // line lifted from the brief is not a hook.
      hooks: list(pl.hooks).map((h) => str(h, 200)).filter(Boolean)
        .filter((h) => !(h.length > 50 && briefText.includes(h.toLowerCase().slice(0, 40))))
        .slice(0, 6)
    };

    if (!bible.premise) bible.premise = str(input.prompt, 500);
    const somethingCanHappen = plan.fronts.length + plan.cast.length + plan.situations.length > 0;
    if (!bible.premise || !somethingCanHappen) return null;
    return { bible, pc, plan };
  }

  /**
   * The plan for a story no model would plan: the player's own words as the
   * premise, no hidden truths, nothing invented. The director's generic moves
   * (a stranger with a want, a complication, a dormant thread) still run.
   */
  fallbackPlan({ prompt = '', genre = '' } = {}) {
    return {
      bible: {
        premise: str(prompt, 500),
        tone: str(genre, 60) || 'adventure',
        voiceNotes: '',
        voiceSample: '',
        setting: '',
        techLevel: 'modern',
        rules: []
      },
      pc: { name: '', description: '', goal: '', traits: [], gear: [] },
      plan: { truths: [], fronts: [], cast: [], situations: [], hooks: [] }
    };
  }

  /**
   * Put a freshly written plan onto a story document: the hidden `gm` state,
   * the public header fields, the player character's sheet and the opening
   * threads. Deterministic; nothing here calls a model.
   */
  applyToStory(story, written, { prompt = '', answers = '' } = {}) {
    const { bible, pc, plan } = written;
    story.gm = {
      version: 1,
      source: written.source || 'fallback',
      authorModel: written.modelUsed || null,
      brief: { prompt: str(prompt, 4000), answers: str(answers, 4000) },
      bible,
      plan,
      director: null
    };
    story.markModified?.('gm');

    if (!story.worldState) story.worldState = {};
    if (bible.setting) story.worldState.setting = bible.setting;
    if (!story.aiContext) story.aiContext = {};
    if (bible.tone) story.aiContext.storyTone = bible.tone;
    story.aiContext.technologyLevel = bible.techLevel;
    if (bible.rules.length) story.aiContext.worldRules = bible.rules.join(' ');

    if (pc.name) {
      if (!Array.isArray(story.characters)) story.characters = [];
      const existing = story.characters.find((c) => c.isPlayer);
      const sheet = {
        name: pc.name,
        description: pc.description || 'The player character.',
        motivation: pc.goal,
        isPlayer: true,
        status: 'alive',
        skills: pc.traits.map((t) => ({ name: t.name, level: t.mod })),
        inventory: pc.gear.map((g) => ({ name: g.name, quantity: g.qty })),
        conditions: [],
        firstAppearedTurn: 1,
        lastSeenTurn: 1
      };
      if (existing) Object.assign(existing, sheet);
      else story.characters.push(sheet);
    }

    // Someone the player is already travelling with is in the story from the
    // first line, so they are in canon from the first line — with the want and
    // voice the author gave them. Otherwise the director, seeing a cast member
    // nobody has "met", brings them in as an arrival (second playtest: "The
    // Boy enters the scene", from the back seat he had been in all along).
    for (const member of plan.cast) {
      if (!COMPANION.test(`${member.role} ${member.name}`)) continue;
      sceneLedgerService.addCompanion(story, member.name);
      if (story.characters.some((c) => c.name.toLowerCase() === member.name.toLowerCase())) continue;
      story.characters.push({
        name: member.name,
        description: member.role || 'Travelling with the player.',
        personality: member.voice ? `Speaks ${member.voice}` : '',
        motivation: member.want || '',
        status: 'alive',
        isPlayer: false,
        firstAppearedTurn: 1,
        lastSeenTurn: 1,
        knowledge: [],
        relationships: []
      });
    }

    // The player's own open questions are threads from turn one — the hooks
    // *The Reboot* dropped ("who is this kid?", "family south of here").
    if (!Array.isArray(story.storyThreads)) story.storyThreads = [];
    for (const hook of plan.hooks) {
      const name = hook.length > 60 ? `${hook.slice(0, 57)}…` : hook;
      if (story.storyThreads.some((t) => t.name.toLowerCase() === name.toLowerCase())) continue;
      story.storyThreads.push({
        name,
        description: hook,
        type: /\?\s*$/.test(hook) ? 'secret' : 'quest',
        status: 'active',
        characterNames: [],
        openedTurn: 1,
        updatedTurn: 1
      });
    }
    return story;
  }
}

export default new AuthorService();
