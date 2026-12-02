/**
 * playtest — play a scripted story through the REAL turn pipeline, with real
 * inference, and no database.
 *
 * The story is a Mongoose document that is never saved (`save` is a no-op), so
 * this needs only aiGeek: the author pass, the ruling, the dice, the director,
 * the narrator and the scribe all run exactly as they do behind the route.
 * It writes a transcript with the game master's side visible — the plan, each
 * turn's ruling and move, the clocks — which is what `debug: true` shows and a
 * player never sees.
 *
 * Costs real (free-tier) calls: about three per turn. Not part of `npm test`.
 *
 *   node --env-file=../.env.production scripts/playtest.js
 *   node --env-file=../.env.production scripts/playtest.js --script scripts/playtests/reboot.json --out /tmp/reboot.md
 *   ... --turns 6        stop early
 *   ... --pace 12        seconds between turns (default 12; 0 to run flat out)
 *   ... --auto 14        a model plays the player for 14 turns instead of the
 *                        script's lines (it can react to what happens; a script cannot)
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(name); return i === -1 ? null : (process.argv[i + 1] ?? ''); };

if (!process.env.AI_GEEK_API_KEY) { console.error('AI_GEEK_API_KEY is missing'); process.exit(1); }

const scriptPath = arg('--script') || path.join(here, 'playtests', 'reboot.json');
const script = JSON.parse(fs.readFileSync(scriptPath, 'utf8'));
const autoTurns = Number(arg('--auto')) || 0;
// A person takes half a minute over a turn. A script does not, and four
// calls a turn back to back is what rate-limits a free tier — which then
// measures aiGeek's fallback instead of the story. Pace like a person.
const paceMs = (arg('--pace') !== null ? Number(arg('--pace')) : 12) * 1000;
const maxTurns = autoTurns || Number(arg('--turns')) || script.turns.length;
const OUT = arg('--out') || path.resolve(`playtest-${path.basename(scriptPath, '.json')}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.md`);

const { default: Story } = await import('../src/models/Story.js');
const { default: storyController } = await import('../src/controllers/storyController.js');
const { default: aiService } = await import('../src/services/aiService.js');

/** A model in the player's chair: one or two sentences, first person, no results. */
async function autoPlayer(storyDoc, lastNarration, turnIndex) {
  const pcDoc = storyDoc.characters.find((c) => c.isPlayer);
  // What a person at the table has: the last few exchanges, not just the last
  // paragraph. The first robot saw one narration at a time and lost track of
  // who was holding the boy by turn 2 — half of that run's continuity errors
  // were the player's, not the narrator's.
  const recent = storyDoc.events.slice(-7, -1).map((e) => (e.type === 'dialogue' ? e.description.replace(/^Player:/, 'YOU DID:') : `THEN: ${e.description}`)).join('\n\n');
  const result = await aiService.feature('playtest', {
    messages: [
      { role: 'system', content: `You are a PLAYER in a tabletop role-playing game, playing ${pcDoc?.name || 'the main character'}. You are not the narrator. Read what just happened and say what your character does next: one or two sentences, first person ("I ..."), or a line of speech in quotes. Never describe what happens as a result. Play boldly and specifically: pursue your goal, press people with questions, take risks, and follow up on anything strange. Do not repeat an action you already tried. Keep track of where you are, who is with you and what works: act only on what the story has actually established.\nYour goal: ${pcDoc?.motivation || script.answers}` },
      { role: 'user', content: `${recent ? `EARLIER:\n${recent}\n\n` : ''}WHAT JUST HAPPENED:\n${lastNarration}\n\nYour action (turn ${turnIndex + 1}):` }
    ],
    need: 'prose:fast',
    maxTokens: 90,
    temperature: 0.9,
    cache: false,
    quotaKey: 'playtest'
  }, { timeoutMs: 20000 });
  const text = result.ok ? String(result.data || '').trim().split('\n').filter(Boolean)[0] : '';
  return text || 'I press on, carefully, and look for the next thing I can use.';
}


const story = new Story({
  userId: 'playtest',
  title: script.title,
  genre: script.genre,
  worldState: { setting: 'To be determined', currentSituation: 'Story setup in progress' },
  aiContext: { lastPrompt: script.prompt, storyTone: script.genre, technologyLevel: 'modern' },
  status: 'setup',
  stats: { totalInteractions: 0, totalDiceRolls: 0, lastActive: new Date() },
  events: [{ type: 'narrative', description: `Story Setup: ${script.prompt}`, timestamp: new Date() }]
});
story.save = async function save() { return this; };

const req = { headers: {}, body: { debug: true } };
const words = (t) => String(t || '').trim().split(/\s+/).filter(Boolean).length;
const md = [`# Playtest — ${script.title}`, '', `*${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · script ${path.basename(scriptPath)}*`, ''];
md.push('## The brief', '', '> ' + script.prompt.replace(/\n/g, '\n> '), '', '**Answers:** ' + script.answers, '');

const t0 = Date.now();
const opened = await storyController.runTurn(req, story, { userInput: script.answers, clientId: 'pt-open' });
if (!opened.body?.aiResponse) {
  console.error('Opening failed:', JSON.stringify(opened.body).slice(0, 400));
  process.exit(2);
}
const gm = story.gm || {};
console.log(`opening: ${words(opened.body.aiResponse)}w in ${((Date.now() - t0) / 1000).toFixed(1)}s · plan ${gm.source} (${gm.authorModel || 'no model'})`);

md.push('## Behind the screen (hidden from the player)', '');
md.push(`*Plan: ${gm.source}${gm.authorModel ? `, written by ${gm.authorModel}` : ''}*`, '');
if (gm.bible) {
  md.push(`**Premise.** ${gm.bible.premise}`, '', `**Tone.** ${gm.bible.tone} — ${gm.bible.voiceNotes}`, '', `**Voice sample.** ${gm.bible.voiceSample}`, '');
}
const pc = story.characters.find((c) => c.isPlayer);
if (pc) md.push(`**${pc.name}.** ${pc.description} Wants: ${pc.motivation}. Traits: ${pc.skills.map((s) => `${s.name} +${s.level}`).join(', ') || 'none'}. Gear: ${pc.inventory.map((i) => `${i.name} x${i.quantity}`).join(', ') || 'none'}.`, '');
for (const t of gm.plan?.truths || []) md.push(`- **Truth:** ${t.question} → ${t.answer}`, ...t.clues.map((c, i) => `  - clue ${i + 1}: ${c}`));
for (const f of gm.plan?.fronts || []) md.push(`- **Front:** ${f.name} — ${f.agenda}`, ...f.steps.map((s, i) => `  - ${i + 1}. ${s}`));
for (const c of gm.plan?.cast || []) md.push(`- **Cast:** ${c.name} (${c.role}) wants ${c.want}. Voice: ${c.voice}.${c.secret ? ` Secret: ${c.secret}` : ''}`);
for (const s of gm.plan?.situations || []) md.push(`- **Situation:** ${s}`);
md.push('', '## The story', '', '### Opening', '', opened.body.aiResponse, '');

const stats = { words: [], seconds: [], rolls: 0, moves: 0, models: new Set() };
let lastNarration = opened.body.aiResponse;
for (let i = 0; i < (autoTurns || Math.min(maxTurns, script.turns.length)); i += 1) {
  if (i > 0 && paceMs > 0) await new Promise((r) => setTimeout(r, paceMs));
  // "FALSE-TRUCK: I drive on" — the tag is for the transcript's reader; the
  // engine is sent only the action.
  const scripted = autoTurns ? null : /^([A-Z]+-[A-Z]+):\s*(.*)$/s.exec(script.turns[i]);
  const tag = scripted ? scripted[1] : null;
  const input = autoTurns ? await autoPlayer(story, lastNarration, i) : (scripted ? scripted[2] : script.turns[i]);
  const started = Date.now();
  const res = await storyController.runTurn(req, story, { userInput: input, clientId: `pt-${i}` });
  const body = res.body || {};
  const secs = (Date.now() - started) / 1000;
  if (!body.aiResponse) {
    console.log(`turn ${i + 1}: no narration — ${JSON.stringify(body).slice(0, 200)}`);
    md.push(`### Turn ${i + 1}`, '', `> ${input}`, '', `*No narration: ${body.reason || body.type || 'error'} — ${body.message || ''}*`, '');
    if (body.reason === 'cap') break;
    continue;
  }
  lastNarration = body.aiResponse;
  const dbg = body.debug || {};
  const w = words(body.aiResponse);
  stats.words.push(w); stats.seconds.push(secs);
  if (body.diceResult) stats.rolls += 1;
  if (dbg.beat?.move) stats.moves += 1;
  if (dbg.gmModel) stats.models.add(dbg.gmModel);
  const dice = body.diceResult ? ` · 🎲 ${body.diceResult.interpretation}` : '';
  console.log(`turn ${String(i + 1).padStart(2)}: ${String(w).padStart(3)}w ${secs.toFixed(1)}s · ${dbg.ruling?.source || '?'}:${dbg.ruling?.kind || '?'}${dice} · ${dbg.beat?.kind || '?'}${dbg.beat?.move ? ` [${dbg.beat.move}]` : ''} · +${body.stateChanges?.applied ?? 0} canon · ${dbg.gmModel || ''}`);
  md.push(`### Turn ${i + 1}${tag ? ` — ${tag}` : ''}`, '', `> ${input}`, '');
  md.push(`*${[
    dbg.ruling?.premise === 'wrong' ? `PREMISE WRONG: ${dbg.ruling.correction}` : null,
    `ruling ${dbg.ruling?.source}${dbg.ruling?.fallbackReason ? ` (referee ${dbg.ruling.fallbackReason} — premise unchecked)` : ''}: ${dbg.ruling?.kind}${dbg.ruling?.roll ? `, roll (${dbg.ruling.trait || 'no trait'}, ${dbg.ruling.difficulty}; at stake: ${dbg.ruling.stake || '—'})` : ', no roll'}`,
    body.diceResult ? `dice: ${body.diceResult.interpretation}` : null,
    `director: ${dbg.beat?.kind}${dbg.beat?.move ? ` → ${dbg.beat.move}` : ''}`,
    dbg.director?.clocks?.length ? `clocks: ${dbg.director.clocks.join('; ')}` : null,
    `${w} words, ${secs.toFixed(1)}s, ${dbg.gmModel || 'unknown model'}`,
    `canon +${dbg.accepted ?? 0}${dbg.rejected?.length ? ` (${dbg.rejected.length} rejected)` : ''}`
  ].filter(Boolean).join(' · ')}*`, '', body.aiResponse, '');
  const sc = dbg.scene;
  if (sc) md.push(`<sub>ledger — at: ${sc.place || '?'} · with: ${sc.with?.join(', ') || 'nobody'}${sc.people?.length ? ` · elsewhere: ${sc.people.map((p) => `${p.name} (${p.where})`).join('; ')}` : ''}${sc.things?.length ? ` · things: ${sc.things.map((t) => `${t.name} [${[t.state, t.where].filter(Boolean).join('; ')}]`).join('; ')}` : ''}</sub>`, '');
}

const player = story.characters.find((c) => c.isPlayer);
const avg = (a) => (a.length ? Math.round(a.reduce((n, v) => n + v, 0) / a.length) : 0);
md.push('## Where it ended', '');
md.push(`- Turns played: ${stats.words.length} · average ${avg(stats.words)} words, ${(stats.seconds.reduce((n, v) => n + v, 0) / Math.max(1, stats.seconds.length)).toFixed(1)}s a turn`);
md.push(`- Rolls: ${stats.rolls} · GM moves: ${stats.moves} · narrator models: ${[...stats.models].join(', ') || 'unknown'}`);
md.push(`- Characters: ${story.characters.map((c) => `${c.name}${c.isPlayer ? ' (PC)' : ''}${c.status !== 'alive' ? ` [${c.status}]` : ''}`).join(', ')}`);
md.push(`- Carrying: ${(player?.inventory || []).map((i) => `${i.name} x${i.quantity}`).join(', ') || 'nothing'} · Conditions: ${(player?.conditions || []).join(', ') || 'none'}`);
md.push(`- Threads: ${story.storyThreads.map((t) => `${t.name} [${t.type}, ${t.status}]`).join('; ') || 'none'}`);
md.push(`- Facts: ${(story.storyState?.establishedFacts || []).filter((f) => !f.isRetired).length} live`);
md.push('', '### Facts recorded', '', ...(story.storyState?.establishedFacts || []).filter((f) => !f.isRetired).map((f) => `- [${f.source}, T${f.turn}] ${f.fact}`));
fs.writeFileSync(OUT, md.join('\n'));
console.log(`\n${stats.words.length} turns · avg ${avg(stats.words)}w · ${stats.rolls} rolls · ${stats.moves} GM moves · models: ${[...stats.models].join(', ')}`);
console.log(`Wrote ${OUT}`);
process.exit(0);
