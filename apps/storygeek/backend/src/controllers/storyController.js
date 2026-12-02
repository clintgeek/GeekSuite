import Story from '../models/Story.js';
import aiService from '../services/aiService.js';
import contextService from '../services/contextService.js';
import stateExtractionService from '../services/stateExtractionService.js';
import stateCommitService from '../services/stateCommitService.js';
import checkpointService from '../services/checkpointService.js';
import canonQueryService from '../services/canonQueryService.js';
import turnLockService from '../services/turnLockService.js';
import storyTrashService from '../services/storyTrashService.js';
import sceneLedgerService from '../services/sceneLedgerService.js';
import authorService, { COMPANION } from '../services/authorService.js';
import gameMasterService from '../services/gameMasterService.js';
import directorService, { directorState } from '../services/directorService.js';

const getAuthenticatedUserId = (req) => {
  if (!req.user || !req.user._id) return null;
  return req.user._id.toString();
};

const isStoryOwner = (story, userId) => {
  if (!story || !userId) return false;
  return story.userId?.toString() === userId;
};

/**
 * `true` when this error is aiGeek saying "no model could serve that".
 *
 * Duck-typed on `.code` rather than `instanceof AIUnavailableError`, because a
 * named import from `aiService.js` would break every test that replaces that
 * module with a `{ default: … }` double (diagnosticRoutesAuth,
 * storiesValidation). The code is the contract.
 */
const isAIUnavailable = (error) => error?.code === 'AI_UNAVAILABLE';

/**
 * The player-facing answer to an unavailable narrator: **200**, with aiGeek's
 * own words and the reason it gave.
 *
 * Not a 500, and not "Failed to generate story response" — that string
 * swallowed every cause this controller ever had, so a rate limit, a retired
 * model and a missing key all read identically to the player and to whoever
 * was reading the logs. Nothing was persisted on this path (the story is only
 * saved at the end of a successful turn), so the player's words are still
 * theirs to send again.
 */
const sendAIUnavailable = (res, error) => res.status(200).json({
  type: 'ai_unavailable',
  reason: error.reason || 'unavailable',
  message: error.message
});

/** The same answer as a `{ status, body }` result, for runTurn. */
const aiUnavailableResult = (error) => ({
  status: 200,
  body: { type: 'ai_unavailable', reason: error.reason || 'unavailable', message: error.message }
});

/** A runTurn result with a 200. */
const ok = (body) => ({ status: 200, body });

/**
 * **409** — another turn is being written for this story. `yours` is true
 * when the turn running is this same clientId (the original of a resend), so
 * the client knows to wait for its own turn rather than offer the words back.
 */
const sendTurnInProgress = (res, lock, clientId) => {
  const live = turnLockService.describeLock(lock);
  return res.status(409).json({
    success: false,
    error: {
      message: 'A turn is already being written for this tale. It will appear here when it is finished.',
      code: 'TURN_IN_PROGRESS'
    },
    turnInProgress: {
      yours: Boolean(clientId && live?.clientId && live.clientId === clientId),
      startedAt: live?.startedAt || null,
      expiresAt: live?.expiresAt || null
    }
  });
};

/**
 * Does this input write to the story (and so need the lock and a receipt)?
 * Mirrors runTurn's dispatch: the four writing commands, the setup opening,
 * and a story turn — but not a canon question, which is answered from the
 * record and changes nothing.
 */
export const turnWrites = (userInput, story) => {
  const text = String(userInput || '');
  if (text.startsWith('/')) {
    const command = text.toLowerCase().trim();
    if (command.startsWith('/checkpoint') || command.startsWith('/back') || command.startsWith('/end')) return true;
    if (command === '/reset-scene') return true;
    // Everything else under `/` (/recall, /canon, /char, /info,
    // /list-checkpoints, /timeout, an unknown command) only reads.
    return false;
  }
  if (story?.status === 'setup') return true;
  return !canonQueryService.isCanonQuery(text);
};

/** getStory's projection: no checkpoint snapshots, no turn receipts. */
const STORY_READ_PROJECTION = Object.freeze({
  'checkpoints.events': 0,
  'checkpoints.worldState': 0,
  'checkpoints.characters': 0,
  'checkpoints.locations': 0,
  'checkpoints.storyThreads': 0,
  'checkpoints.storyState': 0,
  'checkpoints.storySummaries': 0,
  'checkpoints.diceResults': 0,
  'checkpoints.stats': 0,
  turnReceipts: 0
});

/** getTurnStatus only needs the owner, the lock and the receipts. */
const STORY_STATUS_PROJECTION = Object.freeze({ userId: 1, turnLock: 1, turnReceipts: 1 });

/**
 * The story as the play screen gets it: checkpoints as bookmarks (id, name,
 * turn), no receipts, and the lock as `turnInProgress` — never its token.
 */
const storyForClient = (story) => {
  const plain = typeof story?.toJSON === 'function' ? story.toJSON() : { ...story };
  const { turnLock, turnReceipts: _receipts, ...rest } = plain;
  rest.checkpoints = (Array.isArray(plain.checkpoints) ? plain.checkpoints : []).map((cp) => ({
    id: cp.id, description: cp.description, timestamp: cp.timestamp, turnNumber: cp.turnNumber
  }));
  rest.turnInProgress = turnLockService.describeLock(turnLock);
  return rest;
};

const requireAuth = (req, res) => {
  const userId = getAuthenticatedUserId(req);
  if (!userId) {
    res.status(401).json({ error: 'User authentication required' });
    return null;
  }
  return userId;
};

class StoryController {
  async startStory(req, res) {
    try {
      const { prompt, title, genre, description } = req.body;
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;

      if (!prompt) return res.status(400).json({ error: 'Story prompt is required' });

      const questionsPrompt = `
        Based on this story prompt: "${prompt}"
        Genre: ${genre || 'Fantasy'}
        Title: ${title || 'Untitled Story'}
        Ask 2-3 specific clarifying questions that will help create a more detailed and engaging opening scene.
        Focus on:
        - Character details (if not specified)
        - Setting specifics (time period, location details)
        - Tone and atmosphere
        - Initial conflict or situation
        Format your response as a simple list of questions, one per line.
        Keep questions concise and specific.
      `;

      const authHeader = req.headers['authorization'];
      const userToken = authHeader && authHeader.split(' ')[1];

      let questionsResponse;
      try {
        questionsResponse = await aiService.generateStoryResponse(
          // No story document yet, so no conversation id: the setup questions
          // are the one GM call with nothing to be sticky about.
          { title: title || 'Untitled', genre: genre || 'Fantasy' },
          questionsPrompt, null, userToken,
          { provider: req.body.provider, model: req.body.model }
        );
      } catch (error) {
        // Nothing has been written yet — no story, no events. Say why and let
        // them try again rather than creating a half-story.
        if (isAIUnavailable(error)) return sendAIUnavailable(res, error);
        throw error;
      }

      const story = new Story({
        userId: authenticatedUserId,
        title: title || 'Untitled Story',
        genre: genre || 'Fantasy',
        description: description || '',
        worldState: { setting: 'To be determined', currentSituation: 'Story setup in progress', mood: 'neutral', weather: 'clear', timeOfDay: 'morning' },
        // Tone and technology are the author pass's to set once the player has
        // answered (authorService.applyToStory). 'modern' is only the least
        // wrong placeholder: the old 'medieval' reached the narrator on a
        // post-apocalyptic road story for all seventeen of its turns.
        aiContext: { lastPrompt: prompt, worldRules: '', storyTone: genre || 'adventure', magicSystem: '', technologyLevel: 'modern' },
        status: 'setup',
        stats: { totalInteractions: 0, totalDiceRolls: 0, lastActive: new Date() },
        events: [{ type: 'narrative', description: `Story Setup: ${prompt}\n\nClarifying Questions:\n${questionsResponse.content}`, characters: [], locations: [], diceResults: [], playerChoices: [], timestamp: new Date() }]
      });

      await story.save();
      res.json({ storyId: story._id, aiResponse: questionsResponse.content, setupQuestions: questionsResponse.content, status: 'setup', needsClarification: true });
    } catch (error) {
      console.error('Error starting story:', error);
      // The cause, not a fixed string. A 500 here is now only ever a real
      // fault (a failed save, a bug), and the message says which.
      res.status(500).json({ error: 'Failed to start story', message: error.message });
    }
  }

  /**
   * POST /:storyId/continue — one turn.
   *
   * A turn that WRITES (a story turn, the setup opening, /reset-scene,
   * /checkpoint, /back, /end) runs under the story's turn lock and is
   * idempotent on the client's `clientId` (services/turnLockService.js):
   *
   *   - a clientId whose turn already landed gets that turn's response back
   *     (`replayed: true`) — no AI call, no second event;
   *   - while another turn holds the lock the answer is **409**
   *     `TURN_IN_PROGRESS`, with `turnInProgress.yours` true when the turn
   *     running is this same clientId (the original of a resend);
   *   - the lock is released BEFORE the response is sent, so the player's
   *     next action never races its own release.
   *
   * Read-only inputs (/recall, /char, /info, /list-checkpoints, /timeout, an
   * unknown command, an auto-detected canon question) take no lock: asking
   * what you know never waits on, or blocks, a turn.
   */
  async continueStory(req, res) {
    const { storyId } = req.params;
    let lock = null;
    let result;
    try {
      const { userInput } = req.body;
      const clientId = req.body.clientId || null;
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      let story = await Story.findById(storyId);
      if (!story) return res.status(404).json({ error: 'Story not found' });
      if (!isStoryOwner(story, authenticatedUserId)) return res.status(403).json({ error: 'Not authorized to continue this story' });

      if (turnWrites(userInput, story)) {
        const receipt = turnLockService.findReceipt(story, clientId);
        if (receipt) return res.json(turnLockService.replayBody(receipt));

        lock = await turnLockService.acquire(Story, { storyId, userId: authenticatedUserId, clientId });
        if (!lock) {
          // Either another turn holds the story, or the turn this clientId
          // is a resend of finished between our read and the lock attempt,
          // or the story went to Recently deleted. Re-read to say which.
          const current = await Story.findById(storyId);
          if (!current || !isStoryOwner(current, authenticatedUserId)) return res.status(404).json({ error: 'Story not found' });
          const late = turnLockService.findReceipt(current, clientId);
          if (late) return res.json(turnLockService.replayBody(late));
          return sendTurnInProgress(res, current.turnLock, clientId);
        }
        story = lock.story;
      }

      // Not `this.runTurn`: routes mount these methods unbound.
      result = await storyController.runTurn(req, story, { userInput, clientId });
    } catch (error) {
      console.error('Error continuing story:', error);
      // Belt and braces: the three AI call sites catch this themselves, and
      // this is the net for anything they miss.
      result = isAIUnavailable(error)
        ? aiUnavailableResult(error)
        : { status: 500, body: { error: 'Failed to continue story', message: error.message } };
    } finally {
      if (lock) await turnLockService.release(Story, { storyId, token: lock.token });
    }
    return res.status(result.status || 200).json(result.body);
  }

  /**
   * The turn itself. Returns `{ status?, body }` instead of answering, so
   * continueStory can release the lock before the client hears back. Every
   * path that saves records a receipt for `clientId` first, in the same save.
   */
  async runTurn(req, story, { userInput, clientId }) {
    const receiptAndSave = async (body, turnNumber = story.worldState?.turnNumber || 0) => {
      turnLockService.recordReceipt(story, clientId, { turnNumber, response: body });
      await story.save();
    };
    {
      // Handle special commands
      if (userInput.startsWith('/')) {
        const command = userInput.toLowerCase().trim();

        if (command.startsWith('/checkpoint')) {
          const checkpoint = checkpointService.makeCheckpoint(
            story, userInput.replace('/checkpoint', '').trim() || 'Checkpoint'
          );
          if (!story.checkpoints) story.checkpoints = [];
          story.checkpoints.push(checkpoint);
          const created = { type: 'checkpoint_created', checkpoint: { id: checkpoint.id, description: checkpoint.description, timestamp: checkpoint.timestamp, turnNumber: checkpoint.turnNumber }, message: `Checkpoint "${checkpoint.description}" created.` };
          await receiptAndSave(created);
          return ok(created);
        }

        if (command.startsWith('/back')) {
          const checkpointId = userInput.replace('/back', '').trim();
          if (!story.checkpoints || story.checkpoints.length === 0) return ok({ type: 'error', message: 'No checkpoints available. Use /checkpoint to create one.' });
          const targetCheckpoint = checkpointService.findCheckpoint(story, checkpointId);
          if (!targetCheckpoint) return ok({ type: 'error', message: 'Checkpoint not found. Available checkpoints: ' + story.checkpoints.map(cp => `${cp.description} (${cp.id})`).join(', ') });

          // Deterministic post-restore audit — surface any inconsistency
          // instead of letting it silently poison the campaign.
          const violations = checkpointService.restoreCheckpoint(story, targetCheckpoint);
          if (violations.length > 0) console.warn('Post-restore consistency violations:', violations);
          const restored = {
            type: 'checkpoint_restored',
            checkpoint: { id: targetCheckpoint.id, description: targetCheckpoint.description, timestamp: targetCheckpoint.timestamp, turnNumber: targetCheckpoint.turnNumber },
            consistencyWarnings: violations,
            message: `Restored to checkpoint "${targetCheckpoint.description}".`
          };
          await receiptAndSave(restored);
          return ok(restored);
        }

        if (command.startsWith('/list-checkpoints')) {
          if (!story.checkpoints || story.checkpoints.length === 0) return ok({ type: 'error', message: 'No checkpoints available. Use /checkpoint to create one.' });
          return ok({ type: 'checkpoint_list', checkpoints: story.checkpoints.map(cp => ({ id: cp.id, description: cp.description, timestamp: cp.timestamp, eventCount: cp.events.length })) });
        }

        if (command.startsWith('/char')) {
          // Canonical characters live on the story document now (the old
          // regex-extracted Character collection is no longer authoritative).
          const characterName = command.replace('/char', '').trim();
          const canonChars = (story.characters || []).filter(c => c.isActive !== false);
          if (!characterName) {
            return ok({
              type: 'character_list',
              characters: canonChars.map(c => ({
                name: c.name, description: c.description, personality: c.personality,
                status: c.status, locationName: c.locationName, isPlayer: c.isPlayer
              }))
            });
          }
          const character = canonChars.find(c => c.name.toLowerCase().includes(characterName.toLowerCase()));
          if (!character) return ok({ type: 'error', message: `Character "${characterName}" not found.` });
          return ok({ type: 'character_info', character });
        }

        if (command.startsWith('/info')) {
          const searchTerm = command.replace('/info', '').trim();
          if (!searchTerm) return ok({ type: 'error', message: 'Please specify what to search for: /info [location/item name]' });
          const location = story.locations.find(loc => loc.name.toLowerCase().includes(searchTerm.toLowerCase()));
          if (location) return ok({ type: 'location_info', location });
          return ok({ type: 'error', message: `No information found for "${searchTerm}".` });
        }

        if (command.startsWith('/recall') || command.startsWith('/canon')) {
          // Canon query: answered from the RECORD, zero-turn — no event, no
          // dice, no turn increment. Asking what you know doesn't advance
          // the world.
          const authHeader2 = req.headers['authorization'];
          const userToken2 = authHeader2 && authHeader2.split(' ')[1];
          const payload = await canonQueryService.answerCanonQuery(story, userInput, userToken2);
          return ok(payload);
        }

        if (command.startsWith('/timeout')) return ok({ type: 'timeout', message: 'Time-out called. This is a meta-discussion that won\'t affect the story. What would you like to discuss?' });

        if (command.startsWith('/end')) {
          story.status = 'completed';
          story.stats.lastActive = new Date();
          const ended = { type: 'story_ended', message: 'Story has been marked as completed.' };
          await receiptAndSave(ended);
          return ok(ended);
        }

        if (command === '/reset-scene') {
          story.worldState.currentSituation = 'The situation has shifted. You find yourself in a new moment, the previous tension having dissipated.';
          const authHeader = req.headers['authorization'];
          const userToken = authHeader && authHeader.split(' ')[1];
          let aiResponse;
          try {
            aiResponse = await aiService.generateStoryResponse(story, 'Continue the story from this new situation', null, userToken, { provider: req.body.provider, model: req.body.model });
          } catch (error) {
            if (isAIUnavailable(error)) return aiUnavailableResult(error);
            throw error;
          }
          story.events.push({ type: 'narrative', description: aiResponse.content, timestamp: new Date(), diceResults: [] });
          story.stats.totalInteractions++;
          story.stats.lastActive = new Date();
          const reset = { type: 'scene_reset', message: 'Scene has been reset. The situation has changed.', aiResponse: aiResponse.content, notice: aiResponse.notice || null };
          // The receipt keeps the reply, not the whole story document.
          await receiptAndSave(reset);
          return ok({ ...reset, story });
        }

        return ok({ type: 'error', message: 'Unknown command. Available commands: /recall, /char, /info, /checkpoint, /back, /timeout, /end' });
      }

      // Handle setup phase
      if (story.status === 'setup') {
        try {
          const isFirstResponse = story.events.length === 1;
          if (isFirstResponse) {
            const authHeader = req.headers['authorization'];
            const userToken = authHeader && authHeader.split(' ')[1];

            // The author pass: the story bible, the character sheet and the
            // hidden plan, written once from the player's own words. Fail-soft
            // — a story no model would plan starts on a plan made of those
            // words, and the director works from that.
            const brief = { prompt: story.aiContext.lastPrompt, answers: userInput, title: story.title, genre: story.genre };
            const written = await authorService.writePlan(brief, story, userToken);
            authorService.applyToStory(story, written, brief);

            const bible = story.gm?.bible || {};
            const pc = (story.characters || []).find((c) => c.isPlayer) || null;
            const firstSituation = story.gm?.plan?.situations?.[0] || '';
            // The one other person in the opening is the author's, not the
            // narrator's to invent: they come with a want and a voice, and they
            // go into canon now so every later turn sees the same person.
            const opener = (story.gm?.plan?.cast || []).find((c) => !COMPANION.test(`${c.role} ${c.name}`)) || null;
            if (opener) {
              const d = directorState(story);
              d.introduced.push(opener.name);
              directorService.addCastToCanon(story, opener, 1);
            }
            // Whoever the player said they are travelling with is in the
            // opening, by name. Told only about the stranger, the narrator
            // wrote the stranger into the passenger seat and the boy out of
            // the story (2026-12-02).
            const companions = sceneLedgerService.companions(story);
            const openingUser = `=== STORY ===
Title: ${story.title} (${story.genre})
Premise: ${bible.premise || story.aiContext.lastPrompt}
Setting: ${bible.setting || 'as the player described'}

=== WHAT THE PLAYER ASKED FOR ===
${story.aiContext.lastPrompt}

=== WHAT THEY ADDED ===
${userInput}
${companions.length ? `\n=== WITH YOU (at the player's side as the story opens — they are in this scene) ===\n${companions.join(', ')}\n` : ''}${pc ? `\n=== PLAYER CHARACTER ("you") ===\n${pc.name}: ${pc.description}${pc.motivation ? `\nWants: ${pc.motivation}` : ''}${pc.inventory?.length ? `\nCarrying: ${pc.inventory.map((i) => `${i.name}${i.quantity > 1 ? ` x${i.quantity}` : ''}`).join(', ')}` : ''}\n` : ''}
=== THIS TURN (decided by the engine — narrate exactly this) ===
This is the OPENING SCENE. Put the player's character in a specific place at a specific moment, in the middle of something already happening${firstSituation ? ` — draw on this: ${firstSituation}` : ''}. Use what the player told you; contradict none of it. ${companions.length ? `${companions.join(' and ')} ${companions.length > 1 ? 'are' : 'is'} with the player, as the player described, and must be seen in this scene — beside them, not somewhere else. ` : ''}${opener ? `${companions.length ? 'Someone new' : 'One other person'} is in the scene: ${opener.name} (${opener.role}). They want: ${opener.want}. They talk like this: ${opener.voice || 'plainly'}. Use their name in the narration. They speak, and they press for it.` : 'Introduce at most one other person, and give them a name and something they want.'} For the opening only, you may run to 220 words. End on a concrete situation that demands the player's first decision.

Narrate.`;
            let aiResponse;
            try {
              aiResponse = await aiService.generateStoryResponse(
                story, userInput, null, userToken,
                { provider: req.body.provider, model: req.body.model, maxTokens: 700 },
                { system: contextService.buildSystem(story), user: openingUser }
              );
            } catch (aiError) {
              // The story stays in `setup` with its questions intact, so the
              // player answers again rather than losing the story. Nothing was
              // saved: the plan written above is discarded with this request.
              if (isAIUnavailable(aiError)) return aiUnavailableResult(aiError);
              throw aiError;
            }
            story.status = 'active';
            story.worldState.currentSituation = 'Story has begun';
            story.worldState.turnNumber = 1;
            story.events.push({ type: 'narrative', description: aiResponse.content, turn: 1, timestamp: new Date(), characters: [], locations: [], diceResults: [], playerChoices: [] });
            story.stats.totalInteractions++;
            story.stats.lastActive = new Date();

            // Seed canon from the opening scene: player character, starting
            // location, initial NPCs and facts all come from this extraction.
            try {
              const { proposal } = await stateExtractionService.extractChanges(
                story, userInput, aiResponse.content,
                { presentCharacterNames: [], liveFactsBlock: '', activeThreadsBlock: '' },
                userToken
              );
              if (proposal) {
                // Opening-scene facts are world seeding, not player/narrator turns.
                stateCommitService.applyProposal(story, proposal, { presentCharacterNames: [], turn: 1, sourceOverride: 'setup' });
              }
            } catch (seedError) {
              console.error('Opening-scene canon seeding failed (story continues):', seedError.message);
            }

            const opened = { aiResponse: aiResponse.content, status: 'active', storyStarted: true, notice: aiResponse.notice || null };
            await receiptAndSave(opened, 1);
            return ok(opened);
          } else {
            return ok({ type: 'error', message: 'Setup phase error. Please try creating a new story.' });
          }
        } catch (error) {
          console.error('Error in setup phase:', error);
          if (isAIUnavailable(error)) return aiUnavailableResult(error);
          return { status: 500, body: { error: 'Failed to process setup', message: error.message } };
        }
      }

      // ── Regular story continuation ─────────────────────────────────
      // Pipeline: canon → context package → GM narration (+ engine dice)
      //           → state extraction → validation → commit.
      const authHeader = req.headers['authorization'];
      const userToken = authHeader && authHeader.split(' ')[1];

      // Canon queries ("what do we know about Jim's truck?") are questions to
      // the ENGINE, not actions in the fiction. Route them to deterministic
      // retrieval — never the creative GM, which answers from canon PLUS its
      // own invention and then launders the invention into "known" next turn.
      if (canonQueryService.isCanonQuery(userInput)) {
        const payload = await canonQueryService.answerCanonQuery(story, userInput, userToken);
        return ok(payload);
      }

      const turn = (story.worldState.turnNumber || 0) + 1;
      story.worldState.turnNumber = turn;

      // Canon alerts from the previous turn's conflicts, if any (then cleared).
      const canonAlerts = story.storyState?.canonAlerts || [];

      // The engine decides first (gameMasterService): is the outcome
      // uncertain, what did the dice say, and what does the game master do
      // about it. The narrator is then called ONCE, told all three. Fail-soft
      // throughout: with no referee model the keyword read rules, and the
      // director needs no model at all.
      let prepared = { ruling: null, check: null, beat: null, diceResult: null, diceMeta: null };
      try {
        prepared = await gameMasterService.prepareTurn(story, userInput, { userToken, turn });
      } catch (gmError) {
        console.error('Turn preparation failed (narrating without a ruling):', gmError.message);
      }

      // Built BEFORE the player's line joins the record, so the last event is
      // still the previous narration — see buildTurnContext.
      const context = await contextService.buildTurnContext(story, userInput, {
        canonAlerts,
        userToken,
        beat: prepared.beat,
        check: prepared.check,
        bannedPhrases: gameMasterService.bannedPhrases(story.events)
      });
      const { prompt, turnContext } = context;

      story.events.push({ type: 'dialogue', description: `Player: ${userInput}`, turn, timestamp: new Date(), diceResults: [] });

      let aiResponse;
      try {
        aiResponse = await aiService.generateStoryResponse(
          story, userInput, prepared.check, userToken,
          { provider: req.body.provider, model: req.body.model },
          // A context that carries no system/user split (a test double, an
          // older build) is passed through as the single prompt it is.
          context.system && context.user ? { system: context.system, user: context.user } : prompt
        );
      } catch (error) {
        // The player's event, the turn increment and the director's move were
        // made on the in-memory document but `story.save()` has not run, so
        // nothing is persisted — returning here leaves the record exactly as
        // it was, clocks included.
        if (isAIUnavailable(error)) return aiUnavailableResult(error);
        throw error;
      }
      // The engine's check is this turn's roll. (A legacy single-prompt call
      // may still return one of its own; the engine's wins.)
      if (prepared.check) {
        aiResponse.diceResult = prepared.diceResult;
        aiResponse.diceMeta = prepared.diceMeta;
      }

      if (aiResponse.diceResult) {
        story.diceResults.push(aiResponse.diceResult);
        story.stats.totalDiceRolls++;
      }

      story.events.push({ type: 'narrative', description: aiResponse.content, turn, timestamp: new Date(), diceResults: aiResponse.diceResult ? [aiResponse.diceResult] : [] });
      story.stats.totalInteractions++;
      story.stats.lastActive = new Date();

      // Extract → validate → commit. Failure here never breaks the turn;
      // it just means one turn of state changes goes unrecorded.
      let commitReport = { applied: 0, rejected: [], conflicts: [] };
      let proposal = null;
      let extractionModel = null;
      try {
        ({ proposal, modelUsed: extractionModel } = await stateExtractionService.extractChanges(
          story, userInput, aiResponse.content, turnContext, userToken
        ));
        if (proposal) {
          commitReport = stateCommitService.applyProposal(story, proposal, {
            presentCharacterNames: turnContext.presentCharacterNames,
            turn
          });
          if (commitReport.rejected.length > 0) {
            console.warn(`Turn ${turn}: ${commitReport.rejected.length} state changes rejected:`,
              commitReport.rejected.map(r => `${r.rule}: ${r.reason}`).filter(r => !r.includes('already known')));
          }
        }
      } catch (extractError) {
        console.error('State pipeline failed (turn preserved):', extractError.message);
      }

      // Conflicts feed next turn's CANON ALERTS so the GM course-corrects.
      if (story.storyState) {
        story.storyState.canonAlerts = commitReport.conflicts.slice(0, 5).map(c => ({
          existing: { id: c.existing?.id, fact: c.existing?.fact },
          proposed: { fact: c.proposed?.fact }
        }));
        story.markModified('storyState.canonAlerts');
      }

      const payload = {
        aiResponse: aiResponse.content,
        diceResult: aiResponse.diceResult || null,
        diceMeta: aiResponse.diceMeta || null,
        turnNumber: turn,
        stateChanges: { applied: commitReport.applied, conflicts: commitReport.conflicts.length },
        // Set when the player's chosen model could not be honoured and aiGeek
        // used the automatic pick instead (`provenance.hints` carried
        // `pin_unavailable`). One line of notice; the turn went ahead.
        notice: aiResponse.notice || null
      };
      // The receipt and the turn are one save: a turn cannot land without
      // the record that stops its resend from playing it again.
      await receiptAndSave(payload, turn);

      // Full per-turn diagnostics for playtests: which model actually served
      // the turn, and proposed vs. accepted vs. rejected state changes — so a
      // drift incident can be attributed to the GM, the extractor, the
      // validator, the context builder, or canon itself.
      if (req.body.debug === true) {
        const proposedCount = proposal
          ? Object.values(proposal).reduce((n, v) => n + (Array.isArray(v) ? v.length : (v ? 1 : 0)), 0)
          : 0;
        payload.debug = {
          turn,
          gmModel: aiResponse.modelUsed || null,
          extractionModel,
          extractionFailed: !proposal,
          proposed: proposedCount,
          accepted: commitReport.applied,
          rejected: commitReport.rejected.map(r => ({ rule: r.rule, reason: String(r.reason || '').slice(0, 140) })),
          conflicts: commitReport.conflicts.map(c => ({
            existing: String(c.existing?.fact || '').slice(0, 100),
            proposed: String(c.proposed?.fact || '').slice(0, 100)
          })),
          canonAlertsShown: canonAlerts.length,
          activeThreads: (story.storyThreads || []).filter(t => t.status === 'active').length,
          liveFacts: (story.storyState?.establishedFacts || []).filter(f => !f.isRetired).length,
          factSources: (story.storyState?.establishedFacts || []).filter(f => !f.isRetired)
            .reduce((acc, f) => { const k = f.source || 'other'; acc[k] = (acc[k] || 0) + 1; return acc; }, {}),
          presentNPCs: turnContext.presentCharacterNames,
          contextChars: prompt.length,
          // The game master's side. Debug only — it names the plan's fronts.
          ruling: prepared.ruling,
          beat: prepared.beat ? { kind: prepared.beat.kind, move: prepared.beat.move, premise: prepared.beat.premise || null } : null,
          scene: story.gm?.scene || null,
          director: directorService.describe(story),
          planSource: story.gm?.source || null
        };
      }

      return ok(payload);
    }
  }

  needsDiceRoll = (userInput) => {
    const diceKeywords = ['attack', 'fight', 'combat', 'battle', 'hit', 'strike', 'persuade', 'convince', 'negotiate', 'bargain', 'bribe', 'stealth', 'sneak', 'hide', 'conceal', 'investigate', 'search', 'examine', 'inspect', 'survive', 'navigate', 'find', 'locate', 'repair', 'fix', 'craft', 'build', 'climb', 'jump', 'run', 'escape', 'lockpick', 'hack', 'disable', 'heal', 'treat', 'cure', 'cast', 'spell', 'magic', 'shoot', 'aim', 'fire'];
    const input = userInput.toLowerCase();
    return diceKeywords.some(keyword => input.includes(keyword));
  }

  determineSituation = (userInput) => {
    const input = userInput.toLowerCase();
    if (input.includes('attack') || input.includes('fight') || input.includes('combat')) return 'combat';
    if (input.includes('persuade') || input.includes('convince') || input.includes('negotiate')) return 'social';
    if (input.includes('stealth') || input.includes('sneak') || input.includes('hide')) return 'stealth';
    if (input.includes('investigate') || input.includes('search') || input.includes('examine')) return 'investigation';
    if (input.includes('repair') || input.includes('fix') || input.includes('craft')) return 'technical';
    if (input.includes('heal') || input.includes('treat') || input.includes('cure')) return 'medical';
    if (input.includes('cast') || input.includes('spell') || input.includes('magic')) return 'magical';
    return 'general';
  }

  extractCurrentSituation(aiResponse) {
    const firstSentence = aiResponse.split('.')[0];
    return firstSentence.length > 100 ? firstSentence.substring(0, 100) + '...' : firstSentence;
  }

  async testEndpoint(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;

      // Was hardcoded to one long-dead story id; a missing document then blew
      // up inside buildTurnContext and answered with a stack trace. Now it
      // runs against the caller's own newest story, and says so when they
      // have none instead of pretending the pipeline is broken.
      const testStory = await Story.findOne({ userId: authenticatedUserId }).sort({ updatedAt: -1 });
      if (!testStory) {
        return res.status(404).json({ status: 'No story to test against', storyFound: false });
      }

      const { prompt } = await contextService.buildTurnContext(testStory, 'test');
      const authHeader = req.headers['authorization'];
      const userToken = authHeader && authHeader.split(' ')[1];
      const aiResponse = await aiService.generateStoryResponse(testStory, 'test', null, userToken, {}, prompt);
      res.json({
        status: 'All tests passed',
        storyFound: true,
        contextLength: prompt.length,
        aiResponseLength: aiResponse.content.length,
        modelUsed: aiResponse.modelUsed || null
      });
    } catch (error) {
      console.error('Test endpoint error:', error);
      // A diagnostic that cannot tell "the model declined" from "the pipeline
      // is broken" is not much of a diagnostic.
      if (isAIUnavailable(error)) {
        return res.status(200).json({
          status: 'AI unavailable',
          storyFound: true,
          reason: error.reason,
          message: error.message
        });
      }
      res.status(500).json({ error: 'Test failed', message: error.message });
    }
  }

  async getUserStories(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const requestedUserId = req.params.userId;
      if (requestedUserId && requestedUserId !== authenticatedUserId) return res.status(403).json({ error: 'Cannot access other users\' stories' });
      const stories = await Story.find({ userId: authenticatedUserId }).select('title genre status stats worldState createdAt updatedAt').sort({ updatedAt: -1 });
      res.json(stories);
    } catch (error) {
      console.error('Error getting user stories:', error);
      res.status(500).json({ error: 'Failed to get stories' });
    }
  }

  async getStory(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      // The checkpoints' snapshots (each a full copy of the transcript and
      // canon) are left in the database: the play screen never reads them,
      // and they made every post-turn refresh ship N copies of the tale.
      const story = await Story.findById(req.params.storyId, STORY_READ_PROJECTION);
      if (!story) return res.status(404).json({ error: 'Story not found' });
      if (!isStoryOwner(story, authenticatedUserId)) return res.status(403).json({ error: 'Not authorized to view this story' });
      res.json(storyForClient(story));
    } catch (error) {
      console.error('Error getting story:', error);
      res.status(500).json({ error: 'Failed to get story' });
    }
  }

  async updateStoryStatus(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const story = await Story.findById(req.params.storyId);
      if (!story) return res.status(404).json({ error: 'Story not found' });
      if (!isStoryOwner(story, authenticatedUserId)) return res.status(403).json({ error: 'Not authorized to update this story' });
      story.status = req.body.status;
      await story.save();
      res.json({ message: 'Story status updated', status: req.body.status });
    } catch (error) {
      console.error('Error updating story status:', error);
      res.status(500).json({ error: 'Failed to update story status' });
    }
  }

  /**
   * DELETE /:storyId — moves the story to Recently deleted (S-D5). It can be
   * restored for 30 days; then the lazy purge removes it. The hard delete is
   * `deleteStoryForever`, and only for a story already in the trash.
   */
  async deleteStory(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const story = await Story.findById(req.params.storyId);
      if (!story) return res.status(404).json({ error: 'Story not found' });
      if (!isStoryOwner(story, authenticatedUserId)) return res.status(403).json({ error: 'Not authorized to delete this story' });
      const now = Date.now();
      const outcome = await storyTrashService.softDeleteStory(Story, { storyId: req.params.storyId, userId: authenticatedUserId, now });
      if (outcome === 'missing') return res.status(404).json({ error: 'Story not found' });
      // Lazy purge: every delete sweeps out what has passed its 30 days.
      await storyTrashService.purgeExpiredStories(Story, now);
      res.json({
        message: 'Story moved to Recently deleted',
        storyId: req.params.storyId,
        deletedAt: new Date(now),
        purgeAt: storyTrashService.purgeAtFor(now),
        retentionDays: storyTrashService.STORY_TRASH_RETENTION_DAYS
      });
    } catch (error) {
      console.error('Error deleting story:', error);
      res.status(500).json({ error: 'Failed to delete story' });
    }
  }

  /** GET /deleted — this player's Recently deleted, after sweeping out the expired. */
  async getDeletedStories(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      await storyTrashService.purgeExpiredStories(Story);
      const stories = await storyTrashService.listDeletedStories(Story, { userId: authenticatedUserId });
      res.json({ stories, retentionDays: storyTrashService.STORY_TRASH_RETENTION_DAYS });
    } catch (error) {
      console.error('Error listing deleted stories:', error);
      res.status(500).json({ error: 'Failed to list recently deleted stories' });
    }
  }

  /** POST /:storyId/restore — back out of Recently deleted. Only the owner's own. */
  async restoreStory(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const outcome = await storyTrashService.restoreStory(Story, { storyId: req.params.storyId, userId: authenticatedUserId });
      if (outcome !== 'restored') return res.status(404).json({ error: 'Story not found in Recently deleted' });
      res.json({ message: 'Story restored', storyId: req.params.storyId });
    } catch (error) {
      console.error('Error restoring story:', error);
      res.status(500).json({ error: 'Failed to restore story' });
    }
  }

  /** DELETE /:storyId/forever — the permanent delete, for a story already in the trash. */
  async deleteStoryForever(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const purged = await storyTrashService.purgeStory(Story, { storyId: req.params.storyId, userId: authenticatedUserId });
      if (!purged) return res.status(404).json({ error: 'Story not found in Recently deleted' });
      res.json({ message: 'Story deleted forever', storyId: req.params.storyId });
    } catch (error) {
      console.error('Error deleting story forever:', error);
      res.status(500).json({ error: 'Failed to delete story' });
    }
  }

  /**
   * GET /:storyId/turns/:clientId — did the turn with this clientId land?
   *
   *   status 'done'        → it was saved; `response` is what it answered.
   *   status 'in_progress' → it is being written right now.
   *   status 'unknown'     → no record of it and nothing running for it:
   *                          sending it again (same clientId) is safe.
   *
   * `turnInProgress` describes any live turn on the story (another device's
   * included), so the client can wait it out.
   */
  async getTurnStatus(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const { storyId, clientId } = req.params;
      const story = await Story.findById(storyId, STORY_STATUS_PROJECTION);
      if (!story) return res.status(404).json({ error: 'Story not found' });
      if (!isStoryOwner(story, authenticatedUserId)) return res.status(403).json({ error: 'Not authorized to view this story' });
      const receipt = turnLockService.findReceipt(story, clientId);
      const live = turnLockService.describeLock(story.turnLock);
      let status = 'unknown';
      if (receipt) status = 'done';
      else if (live && live.clientId === clientId) status = 'in_progress';
      res.json({
        clientId,
        status,
        turnNumber: receipt?.turnNumber ?? null,
        response: receipt ? turnLockService.replayBody(receipt) : null,
        turnInProgress: live
      });
    } catch (error) {
      console.error('Error reading turn status:', error);
      res.status(500).json({ error: 'Failed to read turn status' });
    }
  }

  async getStorySummary(req, res) {
    try {
      const authenticatedUserId = requireAuth(req, res);
      if (!authenticatedUserId) return;
      const story = await Story.findById(req.params.storyId);
      if (!story) return res.status(404).json({ error: 'Story not found' });
      if (!isStoryOwner(story, authenticatedUserId)) return res.status(403).json({ error: 'Not authorized to view this story' });
      const summaries = story.storySummaries || [];
      const allSummaries = summaries.map(s => s.summary).filter(Boolean).join('\n\n');
      const allKeywords = { characters: [], locations: [], items: [], concepts: [], events: [] };
      const allImportantDetails = [];
      for (const summary of summaries) {
        for (const [category, keywords] of Object.entries(summary.keywords || {})) {
          if (!Array.isArray(keywords)) continue;
          // A category the shape above doesn't know about used to spread
          // `undefined` and throw the whole request into the 500 branch.
          allKeywords[category] = [...new Set([...(allKeywords[category] || []), ...keywords])];
        }
        allImportantDetails.push(...(summary.importantDetails || []));
      }
      const relevanceOrder = { high: 3, medium: 2, low: 1 };
      const rank = (d) => relevanceOrder[d?.relevance] ?? 0;
      allImportantDetails.sort((a, b) => rank(b) - rank(a));
      res.json({
        title: story.title, genre: story.genre,
        currentSituation: story.worldState.currentSituation,
        totalInteractions: story.stats.totalInteractions,
        summary: allSummaries || 'No summaries available yet.',
        keywords: allKeywords, importantDetails: allImportantDetails,
        lastUpdated: story.updatedAt
      });
    } catch (error) {
      console.error('Error getting story summary:', error);
      res.status(500).json({ error: 'Failed to get story summary' });
    }
  }
}

const storyController = new StoryController();

export default storyController;
