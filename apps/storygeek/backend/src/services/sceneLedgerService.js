/**
 * sceneLedgerService — where everyone and everything is, right now.
 *
 * The playtest of 2026-12-01 kept its mysteries and lost its furniture. The
 * boy was beside the player in the truck, then "hiding behind" a stranger,
 * then being asked after as if a third person held him. The truck ran out of
 * fuel in the opening, drove forward on turn 1, had its engine killed on
 * turn 2 and was "idling" on turn 6. Every one of those facts was in canon.
 * None of them was reliably in front of the narrator: facts are chosen for a
 * turn by how well they match the player's words, and "I press on" matches
 * nothing about fuel.
 *
 * So the things a scene cannot survive losing get fixed slots instead of a
 * relevance score:
 *
 *   place   exactly where the player's character is
 *   with    who is physically with them and goes where they go
 *   people  named others, and where each is or was last seen
 *   things  vehicles and key objects: working condition, and where they are
 *
 * The scribe proposes changes each turn; the rules here decide what is kept.
 * The ledger is shown to the narrator every turn, to the referee (who checks
 * the player's action against it) and back to the scribe (so a narration that
 * merely contradicts the record does not rewrite it).
 *
 * Stored at `story.gm.scene`. No model, no network.
 */
const norm = (s) => String(s || '').trim().toLowerCase();
const str = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export const MAX_WITH = 6;
export const MAX_PEOPLE = 8;
export const MAX_THINGS = 8;

/** Two names for one thing: equal, or one contains the other ("truck" / "Jim's 4x4 truck"). */
const ARTICLES = new Set(['the', 'a', 'an', 'my', 'your', 'his', 'her', 'their']);
/** Words of a name, lower-cased, leading article dropped. "Kid's" stays one word. */
const words = (s) => {
  const w = norm(s).replace(/[^a-z0-9'’\s-]/g, ' ').split(/\s+/).filter(Boolean);
  return w.length > 1 && ARTICLES.has(w[0]) ? w.slice(1) : w;
};
/**
 * Two names for one thing: the same words, or one name's words appearing in
 * order inside the other's — "the 4x4" is "Jim's 4x4 truck", "Sarah" is
 * "Sarah Miller". By whole words, so "the Kid" is not "the Kid's father".
 */
const sameName = (a, b) => {
  const x = words(a);
  const y = words(b);
  if (x.length === 0 || y.length === 0) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  for (let i = 0; i + short.length <= long.length; i += 1) {
    if (short.every((w, j) => long[i + j] === w)) return true;
  }
  return false;
};

/** The ledger, created on first use. */
export function ledgerOf(story) {
  if (!story.gm || typeof story.gm !== 'object') story.gm = { version: 1, source: 'none', bible: null, plan: null, director: null };
  if (!story.gm.scene || typeof story.gm.scene !== 'object') {
    story.gm.scene = { place: '', with: [], people: [], things: [], turn: 0 };
  }
  const s = story.gm.scene;
  s.place = typeof s.place === 'string' ? s.place : '';
  s.with = Array.isArray(s.with) ? s.with : [];
  s.people = Array.isArray(s.people) ? s.people : [];
  s.things = Array.isArray(s.things) ? s.things : [];
  return s;
}

class SceneLedgerService {
  /** True when the ledger has anything worth showing. */
  hasContent(story) {
    const s = story?.gm?.scene;
    return !!(s && (s.place || s.with?.length || s.people?.length || s.things?.length));
  }

  /** Put someone at the player's side (setup: the companions the author named). */
  addCompanion(story, name) {
    const s = ledgerOf(story);
    const clean = str(name, 60);
    if (!clean || s.with.some((n) => sameName(n, clean)) || s.with.length >= MAX_WITH) return;
    s.with.push(clean);
    s.people = s.people.filter((p) => !sameName(p.name, clean));
    story.markModified?.('gm');
  }

  /**
   * Apply the scribe's proposed ledger for one turn.
   *
   *   - `place` replaces the old one when given.
   *   - `with` adds freely and removes only on evidence. A name in the list
   *     joins the player. A companion MISSING from the list stays at the
   *     player's side unless the same proposal says where they went (a
   *     `people` entry) or they are dead. A scribe forgets to copy a name far
   *     more often than a companion walks off unremarked — and the one time
   *     it was trusted (2026-12-02), an opening scene that did not happen to
   *     mention the boy had him "left behind at the culvert", and the engine
   *     then corrected the player for looking at him.
   *   - `people` and `things` are upserts by name — a turn names only what
   *     moved or changed, and everything else stays as recorded. A person
   *     whose `where` is "gone" is taken off the list.
   *
   * @returns {number} how many slots changed
   */
  apply(story, raw, { turn = 0 } = {}) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 0;
    const s = ledgerOf(story);
    let changed = 0;
    const player = (story.characters || []).find((c) => c.isPlayer) || null;
    const isPlayer = (name) => !!player && sameName(name, player.name);
    const isDead = (name) => (story.characters || []).some((c) => c.status === 'dead' && norm(c.name) === norm(name));

    const place = str(raw.place, 160);
    if (place && place !== s.place) { s.place = place; changed += 1; }

    const people = (Array.isArray(raw.people) ? raw.people : [])
      .map((p) => ({ name: str(p?.name, 60), where: str(p?.where, 140) }))
      .filter((p) => p.name && p.where && !isPlayer(p.name));

    if (Array.isArray(raw.with)) {
      const next = [];
      for (const entry of raw.with) {
        const name = str(typeof entry === 'string' ? entry : entry?.name, 60);
        if (!name || isPlayer(name) || isDead(name)) continue;
        if (next.some((n) => sameName(n, name))) continue;
        // Keep the spelling already on record.
        next.push(s.with.find((n) => sameName(n, name)) || name);
        if (next.length >= MAX_WITH) break;
      }
      const missing = s.with.filter((n) => !next.some((m) => sameName(m, n)));
      const joined = next.filter((n) => !s.with.some((m) => sameName(m, n)));
      // Missing is not gone: only a stated destination, or death, removes.
      const left = missing.filter((n) => isDead(n) || people.some((p) => sameName(p.name, n)));
      const kept = missing.filter((n) => !left.includes(n));
      if (left.length > 0 || joined.length > 0) changed += 1;
      s.with = [...kept, ...next].slice(0, MAX_WITH);
    }

    for (const p of people) {
      // Someone the same turn says is at the player's side is not also elsewhere.
      if (s.with.some((n) => sameName(n, p.name))) continue;
      if (/^(gone|dead|removed|n\/a)\.?$/i.test(p.where)) {
        const before = s.people.length;
        s.people = s.people.filter((e) => !sameName(e.name, p.name));
        if (s.people.length !== before) changed += 1;
        continue;
      }
      const existing = s.people.find((e) => sameName(e.name, p.name));
      if (existing) {
        if (existing.where !== p.where) { existing.where = p.where; existing.turn = turn; changed += 1; }
      } else {
        s.people.push({ name: p.name, where: p.where, turn });
        changed += 1;
      }
    }
    s.people = s.people.filter((p) => !s.with.some((n) => sameName(n, p.name)));
    if (s.people.length > MAX_PEOPLE) {
      s.people = s.people.slice().sort((a, b) => (b.turn || 0) - (a.turn || 0)).slice(0, MAX_PEOPLE);
    }

    for (const t of (Array.isArray(raw.things) ? raw.things : []).slice(0, 6)) {
      const name = str(t?.name, 60);
      const state = str(t?.state, 100);
      const where = str(t?.where, 120);
      if (!name || (!state && !where)) continue;
      const existing = s.things.find((e) => sameName(e.name, name));
      if (existing) {
        if (state && state !== existing.state) { existing.state = state; existing.turn = turn; changed += 1; }
        if (where && where !== existing.where) { existing.where = where; existing.turn = turn; changed += 1; }
      } else {
        s.things.push({ name, state, where, turn });
        changed += 1;
      }
    }
    if (s.things.length > MAX_THINGS) {
      s.things = s.things.slice().sort((a, b) => (b.turn || 0) - (a.turn || 0)).slice(0, MAX_THINGS);
    }

    if (changed > 0) { s.turn = turn; story.markModified?.('gm'); }
    return changed;
  }

  /**
   * The ledger as the lines a model is shown. Empty string when there is
   * nothing recorded (a story from before the ledger, on its first turn).
   */
  render(story) {
    if (!this.hasContent(story)) return '';
    const s = story.gm.scene;
    const lines = [];
    if (s.place) lines.push(`You are: ${s.place}`);
    lines.push(`With you: ${s.with.length ? s.with.join(', ') : 'nobody'}`);
    for (const p of s.people) lines.push(`Elsewhere: ${p.name} — ${p.where}`);
    for (const t of s.things) lines.push(`Thing: ${t.name} — ${[t.state, t.where].filter(Boolean).join('; ')}`);
    return lines.join('\n');
  }

  /** Names at the player's side, for the present-characters list. */
  companions(story) {
    return Array.isArray(story?.gm?.scene?.with) ? story.gm.scene.with : [];
  }

  isCompanion(story, name) {
    return this.companions(story).some((n) => sameName(n, name));
  }
}

export default new SceneLedgerService();
