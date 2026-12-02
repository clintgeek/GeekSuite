/**
 * stateExtractionService — turns a turn's narration into structured,
 * PROPOSED state changes. Proposals are validated by canonValidationService
 * and committed by stateCommitService; nothing here touches canon directly.
 *
 * Runs on aiGeek's `aux` feature — mechanical extraction, low temperature,
 * never pinned. It used to ask `aiService.resolveAuxModel()` which model to
 * name before every call; aiGeek picks now, and the model that answered comes
 * back in `provenance` instead of being predicted here.
 */
import aiService from './aiService.js';
import sceneLedgerService from './sceneLedgerService.js';

const EXTRACTION_INSTRUCTIONS = `You are the STATE SCRIBE for a role-playing game engine. You read one turn of game narration and record what OBJECTIVELY CHANGED in the game world. You are not a storyteller — you are a meticulous record keeper.

Respond with ONLY a JSON object (no markdown fences, no commentary) with this exact shape. Omit empty arrays. Use empty object {} if nothing changed:

{
  "newFacts": [{ "fact": "concise objective statement", "category": "character|location|event|detail", "subjects": ["EntityName"], "visibility": "public|secret", "origin": "player|narrator" }],
  "retiredFacts": [{ "factId": "fact_id_from_context", "reason": "in-story event that superseded it" }],
  "newCharacters": [{ "name": "", "description": "", "personality": "", "motivation": "", "locationName": "" }],
  "characterUpdates": [{ "name": "", "status": "alive|dead|missing|unknown", "isRevival": false, "locationName": "", "currentState": "one-line condition", "motivation": "" }],
  "newLocations": [{ "name": "", "description": "", "type": "city|forest|dungeon|castle|village|wilderness|shop|tavern|temple|other" }],
  "locationUpdates": [{ "name": "", "state": "intact|damaged|destroyed|altered", "isRebuild": false, "stateNotes": "what changed physically" }],
  "newThreads": [{ "name": "short handle", "description": "", "type": "quest|promise|debt|secret|hunt|consequence|other", "characterNames": [""] }],
  "threadUpdates": [{ "name": "existing thread name", "status": "active|resolved|abandoned", "resolution": "", "progressNote": "" }],
  "knowledgeGrants": [{ "characterName": "", "factId": "existing id OR omit", "factText": "text if fact is new this turn", "learnedVia": "witnessed|told|inference", "learnedFrom": "who told them (if told)" }],
  "relationshipUpdates": [{ "name": "", "otherName": "", "relationshipType": "friend|enemy|lover|family|mentor|student|rival|neutral", "description": "" }],
  "sceneUpdate": { "locationName": "where the player now is", "situation": "one-sentence current situation", "mood": "dark|hopeful|tense|peaceful|mysterious|chaotic|neutral", "timeOfDay": "dawn|morning|afternoon|evening|night|midnight", "weather": "stormy|clear|foggy|windy|calm|rainy", "timeAdvance": "none|hours|halfday|day|days" },
  "playerCharacter": { "name": "", "description": "" },
  "inventoryChanges": [{ "name": "item, named as it is in CARRYING if it is there", "delta": 1, "note": "why" }],
  "playerConditions": { "add": ["a lasting condition, 1-3 words"], "remove": ["one that ended"] },
  "ledger": { "place": "exactly where the player's character is at the END of this turn, under 15 words", "with": ["every person physically at the player's side at the END of this turn"], "people": [{ "name": "", "where": "where this named person now is or was last seen, under 12 words" }], "things": [{ "name": "a vehicle or key object, named as in WHERE THINGS STAND when it is listed", "state": "its working condition now", "where": "where it is now" }] }
}

RULES:
- Record only what ACTUALLY HAPPENED in this turn's narration. Never invent.
- WHAT MATTERS MOST, in this order: what someone WANTS or has PROMISED; who now trusts, owes or hates whom; anything learned that answers or deepens a mystery; what the player gained, lost or used up; who is hurt, dead or somewhere new. A turn in which a person stated a goal and you recorded the colour of their coat is a failed record.
- OPEN QUESTIONS: when the player wonders about something aloud or in their action ("who is this kid?", "where did they come from?") and no ACTIVE THREAD already covers it, record it as a newThread of type "secret". When the player states a goal ("I need to reach my family in the south"), record it as a newThread of type "quest".
- inventoryChanges: ONLY for the player character, and only what this turn's narration shows — an item picked up, given, taken, broken, lost (delta -1 or more), or a consumable used: a shot fired is -1 ammunition, a meal eaten is -1 food, fuel burned on a long drive is -1 fuel. A weapon is never reduced by being fired — only its ammunition is, and only if ammunition is listed as its own item. Use the item's existing name from CARRYING when it has one. Never add an item the narration did not put in the player's hands.
- playerConditions: lasting physical or mental states of the player character that will matter next scene ("wounded arm", "exhausted", "soaked"). Add when the narration inflicts one; remove when it is treated or passes. Not moods.
- ledger: REQUIRED EVERY TURN. It is the engine's record of where everyone and everything is at the END of this turn, and the next turn is written from it.
  - "place": where the player's character physically is now ("in the drainage ditch under the Moreau bridge"), not the region.
  - "with": start from the WITH YOU line in WHERE THINGS STAND and change it only when this turn's narration shows someone joining the player, leaving, being taken, or being left behind. A companion who was at the player's side and is not shown leaving is still there even if this turn's narration never mentions them: keep them. Never list the player.
  - "people": people who appeared, moved or left this turn, with where they now are ("walked into the brush north of the bridge"). When a companion leaves the player's side, they MUST appear here with where they went — that entry is what records the parting. Also correct any Elsewhere line this turn made out of date. Use the name already in WHERE THINGS STAND for someone listed there (do not add "Four armed men" beside "Three armed men": update the one entry). To drop someone who has left the story for good, give "where": "gone".
  - "things": vehicles, weapons, devices and key objects whose condition or position CHANGED THROUGH AN EVENT in this turn — refuelled, started, switched off, broken, dropped, handed over, left behind — and any such thing mentioned for the first time. "state" is its working condition in plain words: "out of fuel, engine dead", "engine off, half a tank", "jammed", "lost in the river". A vehicle the player walks away from stays where it was left: say where.
  - THE RECORD STANDS: if the narration or the player merely describes a person or thing differently from WHERE THINGS STAND and no event in this turn changed it (a truck recorded as out of fuel is suddenly "idling"), that is a mistake in the prose. Do NOT copy it into the ledger.
- A fact is something durable and checkable ("The north gate of Millhaven was destroyed by the ogre"), not a mood or a vibe.
- PROVENANCE: every newFact gets an "origin". "player" = the player's action established or asserted it ("I drive Jim's 4x4 up the trail" → the truck is a 4x4). "narrator" = the GM narration introduced it. When both touch it, the one that FIRST asserted the substance wins.
- EMBELLISHMENT vs FACT: vivid sensory description (colors, smells, textures, lighting, weather flourishes) is NOT a fact — do not record it. Record a descriptive detail ONLY if (a) the player directly asked about or interacted with that specific detail this turn, or (b) it is plot-relevant (a wound, a missing item, a mark that identifies someone). "The headlights cast eerie shadows" is prose, not canon. "The truck is a 4x4" is canon.
- OBJECTS THE PLAYER WORKS WITH: when the player examines, repairs, or uses a specific object, record its distinguishing physical characteristics as facts (mechanism type like analog vs digital, make, condition, notable features). These details WILL be referenced again and must not drift.
- NO RESTATING: if the substance of a fact already appears in ESTABLISHED FACTS, do not record it again — not even reworded or with extra adjectives. Only record what is genuinely NEW this turn.
- knowledgeGrants: every character who learned something this turn, and HOW. A character present in the scene "witnessed"; one who was told gets "told" + learnedFrom. If nobody learned anything, omit.
- If a character died, that is a characterUpdate with status "dead" AND usually a newFact.
- If narration contradicts an established fact from the context, do NOT retire the old fact unless an in-story event genuinely changed it. Prefer recording nothing over papering over a contradiction.
- threadUpdates only for threads listed in the context. New obligations/promises/quests are newThreads.
- sceneUpdate is required whenever the player's location or situation changed; otherwise include just the "situation" field.
- timeAdvance: how much IN-STORY time this turn's events took. Most turns are "none" (minutes). "hours" = travel or a long task; "halfday"/"day"/"days" only when the narration explicitly covers that span (camping overnight, days of travel). Never invent large time jumps.
- sceneUpdate may include "setting": a one-sentence description of the story's world and premise — ONLY when the context shows the setting is missing or "To be determined".
- playerCharacter: ONLY when this turn establishes the identity of the player's own character (name/identity revealed) and the context shows no PLAYER CHARACTER yet. Never use it for NPCs.
- Keep every string under 200 characters.`;

class StateExtractionService {
  /**
   * Extract proposed changes for one completed turn.
   * @param {object} story - the story document
   * @param {string} playerInput
   * @param {string} narration - the GM's narration for this turn
   * @param {object} turnContext - { presentCharacterNames, liveFactsBlock, activeThreadsBlock }
   * @param {string|null} userToken
   * @returns {{proposal: object|null, modelUsed: string|null}} — proposal is
   *          null if extraction failed (never throws)
   */
  async extractChanges(story, playerInput, narration, turnContext, userToken = null) {
    let modelUsed = null;
    try {
      const prompt = this.buildExtractionPrompt(story, playerInput, narration, turnContext);
      const result = await aiService.callAuxAI(prompt, {
        maxTokens: 1800,
        temperature: 0.1, // extraction wants determinism, not creativity
        conversationId: story?._id,
        quotaKey: aiService.quotaKeyFor(story)
      }, userToken);

      const provenance = result.provenance || {};
      modelUsed = provenance.provider && provenance.model
        ? `${provenance.provider}:${provenance.model}`
        : null;

      if (!result.ok) {
        // Extraction must never break the player's turn. A missed extraction
        // means one turn of changes goes unrecorded — recoverable. A failed
        // turn is not.
        console.warn('State extraction unavailable (turn continues):', result.reason);
        return { proposal: null, modelUsed };
      }

      return { proposal: this.parseProposal(result.content), modelUsed };
    } catch (error) {
      // Only a real bug reaches here now; an unavailable model is the branch
      // above.
      console.error('State extraction failed (turn continues):', error.message);
      return { proposal: null, modelUsed };
    }
  }

  buildExtractionPrompt(story, playerInput, narration, turnContext = {}) {
    const {
      presentCharacterNames = [],
      liveFactsBlock = '',
      activeThreadsBlock = ''
    } = turnContext;

    return `${EXTRACTION_INSTRUCTIONS}

=== CURRENT CANON (for reference — ids are stable) ===
CHARACTERS PRESENT IN SCENE: ${presentCharacterNames.join(', ') || 'unknown'}
PLAYER CHARACTER: ${(story.characters || []).find(c => c.isPlayer)?.name || 'the player'}
CARRYING: ${((story.characters || []).find(c => c.isPlayer)?.inventory || []).filter(i => i.quantity > 0).map(i => `${i.name} x${i.quantity}`).join(', ') || '(nothing recorded)'}
CONDITIONS: ${((story.characters || []).find(c => c.isPlayer)?.conditions || []).join(', ') || '(none)'}
CURRENT LOCATION: ${story.worldState?.currentLocationName || 'unknown'}

WHERE THINGS STAND (the engine's record BEFORE this turn):
${sceneLedgerService.render(story) || '(nothing recorded yet — record it now)'}

ESTABLISHED FACTS:
${liveFactsBlock || '(none yet)'}

ACTIVE THREADS:
${activeThreadsBlock || '(none yet)'}

KNOWN CHARACTERS: ${(story.characters || []).map(c => `${c.name}${c.status !== 'alive' ? ` (${c.status})` : ''}`).join(', ') || '(none)'}
KNOWN LOCATIONS: ${(story.locations || []).map(l => `${l.name}${l.state !== 'intact' ? ` (${l.state})` : ''}`).join(', ') || '(none)'}

=== THIS TURN ===
PLAYER ACTION:
${playerInput}

GM NARRATION:
${narration}

JSON:`;
  }

  /**
   * Lenient JSON parse — models wrap JSON in fences or add stray text.
   * Returns null rather than throwing on garbage.
   */
  parseProposal(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let text = raw.trim();

    // Strip markdown fences
    text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');

    // Isolate the outermost JSON object
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    text = text.slice(start, end + 1);

    try {
      const parsed = JSON.parse(text);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
      return this.sanitizeProposal(parsed);
    } catch {
      // One repair attempt: trailing commas are the most common failure
      try {
        const repaired = text.replace(/,\s*([}\]])/g, '$1');
        const parsed = JSON.parse(repaired);
        return this.sanitizeProposal(parsed);
      } catch {
        console.warn('State extraction returned unparseable JSON');
        return null;
      }
    }
  }

  /** Coerce shape: arrays where arrays are expected, drop unknown keys. */
  sanitizeProposal(p) {
    const arr = (v) => (Array.isArray(v) ? v : []);
    return {
      newFacts: arr(p.newFacts),
      retiredFacts: arr(p.retiredFacts),
      newCharacters: arr(p.newCharacters),
      characterUpdates: arr(p.characterUpdates),
      newLocations: arr(p.newLocations),
      locationUpdates: arr(p.locationUpdates),
      newThreads: arr(p.newThreads),
      threadUpdates: arr(p.threadUpdates),
      knowledgeGrants: arr(p.knowledgeGrants),
      relationshipUpdates: arr(p.relationshipUpdates),
      sceneUpdate: (p.sceneUpdate && typeof p.sceneUpdate === 'object' && !Array.isArray(p.sceneUpdate))
        ? p.sceneUpdate
        : null,
      playerCharacter: (p.playerCharacter && typeof p.playerCharacter === 'object' && p.playerCharacter.name)
        ? p.playerCharacter
        : null,
      inventoryChanges: arr(p.inventoryChanges),
      playerConditions: (p.playerConditions && typeof p.playerConditions === 'object' && !Array.isArray(p.playerConditions))
        ? { add: arr(p.playerConditions.add), remove: arr(p.playerConditions.remove) }
        : null,
      ledger: (p.ledger && typeof p.ledger === 'object' && !Array.isArray(p.ledger)) ? p.ledger : null
    };
  }
}

export default new StateExtractionService();
