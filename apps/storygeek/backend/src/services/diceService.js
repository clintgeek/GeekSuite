/** What a check must reach, by how hard the thing is. */
// With no bonus a normal check succeeds 45%, succeeds at a cost 30% and fails
// 25%; a +2 trait makes that 55 / 30 / 15, and a hard check with no bonus is
// 30 / 30 / 40. Two earlier sets were played live on 2026-12-01 and both were
// wrong in the telling: 12 and 15 with a band of 4 failed seven rolls in
// fourteen turns, and 10 and 13 with a band of 5 succeeded six in seven. The
// middle result is the one that makes a scene, so it gets a third of the die.
export const CHECK_DIFFICULTY = Object.freeze({ easy: 9, normal: 12, hard: 15, desperate: 18 });
/** How far under the difficulty still succeeds, at a cost. */
export const CHECK_MIXED_BAND = 6;
export const CHECK_OUTCOME_LABEL = Object.freeze({
  critical: 'Critical success',
  success: 'Success',
  mixed: 'Success at a cost',
  failure: 'Failure',
  disaster: 'Disaster'
});

class DiceService {
  constructor() {
    this.diceTypes = {
      d4: () => Math.floor(Math.random() * 4) + 1,
      d6: () => Math.floor(Math.random() * 6) + 1,
      d8: () => Math.floor(Math.random() * 8) + 1,
      d10: () => Math.floor(Math.random() * 10) + 1,
      d12: () => Math.floor(Math.random() * 12) + 1,
      d20: () => Math.floor(Math.random() * 20) + 1,
      d100: () => Math.floor(Math.random() * 100) + 1
    };

    this.interpretations = {
      d20: {
        1: "Critical failure - something goes terribly wrong",
        2: "Major failure - significant setback",
        3: "Failure - things don't go as planned",
        4: "Minor failure - slight setback",
        5: "Poor outcome - not ideal",
        6: "Below average - could be better",
        7: "Slightly below average",
        8: "Average - neutral outcome",
        9: "Slightly above average",
        10: "Above average - decent outcome",
        11: "Good outcome - favorable result",
        12: "Very good - things go well",
        13: "Excellent - great success",
        14: "Outstanding - remarkable success",
        15: "Exceptional - extraordinary result",
        16: "Amazing - incredible success",
        17: "Phenomenal - legendary outcome",
        18: "Near perfect - almost flawless",
        19: "Nearly perfect - exceptional success",
        20: "Critical success - perfect outcome"
      },

      d6: {
        1: "Terrible outcome",
        2: "Poor result",
        3: "Below average",
        4: "Average outcome",
        5: "Good result",
        6: "Excellent outcome"
      },

      d100: {
        default: (result) => {
          if (result <= 5) return "Critical failure - disaster strikes";
          if (result <= 15) return "Major failure - significant setback";
          if (result <= 30) return "Failure - things don't go as planned";
          if (result <= 50) return "Below average - not ideal";
          if (result <= 70) return "Average - neutral outcome";
          if (result <= 85) return "Above average - good result";
          if (result <= 95) return "Excellent - great success";
          return "Critical success - perfect outcome";
        }
      }
    };

    this.storyDice = {
      mood: () => {
        const moods = ['dark', 'hopeful', 'tense', 'peaceful', 'mysterious', 'chaotic', 'romantic', 'melancholic'];
        return moods[Math.floor(Math.random() * moods.length)];
      },

      weather: () => {
        const weathers = ['stormy', 'clear', 'foggy', 'windy', 'calm', 'rainy', 'snowy', 'overcast'];
        return weathers[Math.floor(Math.random() * weathers.length)];
      },

      encounter: () => {
        const encounters = ['friendly', 'hostile', 'neutral', 'mysterious', 'helpful', 'dangerous', 'peaceful', 'chaotic'];
        return encounters[Math.floor(Math.random() * encounters.length)];
      },

      discovery: () => {
        const discoveries = ['treasure', 'danger', 'clue', 'ally', 'enemy', 'mystery', 'opportunity', 'trap'];
        return discoveries[Math.floor(Math.random() * discoveries.length)];
      },

      outcome: () => {
        const outcomes = ['success', 'failure', 'partial_success', 'unexpected_twist', 'costly_victory', 'lucky_escape'];
        return outcomes[Math.floor(Math.random() * outcomes.length)];
      }
    };
  }

  roll(diceType) {
    if (!this.diceTypes[diceType]) {
      throw new Error(`Unknown dice type: ${diceType}`);
    }

    const result = this.diceTypes[diceType]();
    const interpretation = this.interpretResult(diceType, result);

    return {
      diceType: diceType,
      result: result,
      interpretation: interpretation,
      timestamp: new Date()
    };
  }

  rollWithAdvantage(diceType = 'd20') {
    const roll1 = this.roll(diceType);
    const roll2 = this.roll(diceType);
    const betterRoll = roll1.result > roll2.result ? roll1 : roll2;
    return { ...betterRoll, advantage: true, rolls: [roll1.result, roll2.result] };
  }

  rollWithDisadvantage(diceType = 'd20') {
    const roll1 = this.roll(diceType);
    const roll2 = this.roll(diceType);
    const worseRoll = roll1.result < roll2.result ? roll1 : roll2;
    return { ...worseRoll, disadvantage: true, rolls: [roll1.result, roll2.result] };
  }

  rollMultiple(diceType, count) {
    const rolls = [];
    let total = 0;
    for (let i = 0; i < count; i++) {
      const roll = this.roll(diceType);
      rolls.push(roll);
      total += roll.result;
    }
    return { diceType, count, rolls, total, average: total / count, timestamp: new Date() };
  }

  interpretResult(diceType, result) {
    if (this.interpretations[diceType]) {
      return this.interpretations[diceType][result] ||
             this.interpretations[diceType].default?.(result) ||
             `Result: ${result}`;
    }
    const maxValue = parseInt(diceType.substring(1));
    const percentage = (result / maxValue) * 100;
    if (percentage <= 10) return "Critical failure";
    if (percentage <= 25) return "Major failure";
    if (percentage <= 40) return "Failure";
    if (percentage <= 60) return "Average";
    if (percentage <= 75) return "Success";
    if (percentage <= 90) return "Great success";
    return "Critical success";
  }

  rollStoryDice(type) {
    if (!this.storyDice[type]) {
      throw new Error(`Unknown story dice type: ${type}`);
    }
    const result = this.storyDice[type]();
    return { diceType: `story_${type}`, result, interpretation: `Story ${type}: ${result}`, timestamp: new Date() };
  }

  /**
   * A skill check: d20 + modifier against a difficulty, decided by the engine
   * BEFORE the narrator is called (2026-12-01).
   *
   * Three ordinary outcomes instead of two, because "you fail, nothing
   * happens" is where a scene goes to die: a near miss succeeds at a cost,
   * and a clean failure hands the game master a move.
   *
   *   natural 20        critical   — succeeds, with something extra
   *   total >= DC       success
   *   total >= DC - 4   mixed      — succeeds, at a cost
   *   otherwise         failure    — fails, and something gets worse
   *   natural 1         disaster   — fails badly, whatever the modifier
   *
   * @param {object} opts
   * @param {number} [opts.modifier]   the trait's bonus (0..3)
   * @param {string} [opts.difficulty] easy | normal | hard | desperate
   * @param {string} [opts.trait]      the trait's name, for the read-out
   * @param {Function} [opts.rng]      () => 0..1, injectable for tests
   */
  check({ modifier = 0, difficulty = 'normal', trait = null, rng = Math.random } = {}) {
    const dc = CHECK_DIFFICULTY[difficulty] ?? CHECK_DIFFICULTY.normal;
    const mod = Math.max(0, Math.min(3, Math.round(Number(modifier) || 0)));
    const natural = Math.floor(rng() * 20) + 1;
    const total = natural + mod;
    let outcome;
    if (natural === 20) outcome = 'critical';
    else if (natural === 1) outcome = 'disaster';
    else if (total >= dc) outcome = 'success';
    else if (total >= dc - CHECK_MIXED_BAND) outcome = 'mixed';
    else outcome = 'failure';
    const sum = mod > 0 ? `${natural} + ${mod}${trait ? ` ${trait}` : ''} = ${total}` : `${natural}`;
    return {
      diceType: 'd20',
      result: natural,
      modifier: mod,
      total,
      dc,
      difficulty: CHECK_DIFFICULTY[difficulty] ? difficulty : 'normal',
      outcome,
      interpretation: `${CHECK_OUTCOME_LABEL[outcome]} (${sum} against ${dc})`,
      timestamp: new Date()
    };
  }

  rollForSituation(situation) {
    const situations = {
      combat: {
        diceType: 'd20',
        interpretations: {
          1: "Critical miss - you stumble and fall",
          20: "Critical hit - devastating blow",
          default: (result) => result <= 10 ? "Miss" : "Hit"
        }
      },
      persuasion: {
        diceType: 'd20',
        interpretations: {
          1: "Critical failure - they become hostile",
          20: "Critical success - they're completely convinced",
          default: (result) => result <= 8 ? "Failure" : result <= 15 ? "Partial success" : "Success"
        }
      },
      stealth: {
        diceType: 'd20',
        interpretations: {
          1: "Critical failure - you make a loud noise",
          20: "Critical success - you're completely undetected",
          default: (result) => result <= 10 ? "Detected" : "Hidden"
        }
      },
      investigation: {
        diceType: 'd20',
        interpretations: {
          1: "Critical failure - you find false information",
          20: "Critical success - you discover a crucial clue",
          default: (result) => result <= 8 ? "No clues found" : result <= 15 ? "Minor clue" : "Important discovery"
        }
      },
      survival: {
        diceType: 'd20',
        interpretations: {
          1: "Critical failure - you get lost",
          20: "Critical success - you find the perfect path",
          default: (result) => result <= 10 ? "Struggle" : "Manage"
        }
      }
    };

    const config = situations[situation];
    if (!config) throw new Error(`Unknown situation: ${situation}`);

    const roll = this.roll(config.diceType);
    const interpretation = config.interpretations[roll.result] ||
                         config.interpretations.default?.(roll.result) ||
                         roll.interpretation;
    return { ...roll, situation, interpretation };
  }

  generateStoryElement(type) {
    const elements = {
      character: {
        names: ['Aria', 'Thorne', 'Lysander', 'Seraphina', 'Kael', 'Isolde', 'Raven', 'Zephyr'],
        traits: ['brave', 'cunning', 'wise', 'mysterious', 'loyal', 'ambitious', 'kind', 'fierce'],
        backgrounds: ['noble', 'commoner', 'outcast', 'scholar', 'warrior', 'merchant', 'wanderer', 'royalty']
      },
      location: {
        names: ['Shadowmere', 'Crystal Peak', 'Whisperwood', 'Ironforge', 'Silverbrook', 'Stormhaven'],
        types: ['city', 'forest', 'mountain', 'castle', 'village', 'ruins', 'temple', 'cave'],
        atmospheres: ['mysterious', 'peaceful', 'dangerous', 'magical', 'ancient', 'bustling', 'desolate']
      },
      item: {
        names: ['Crystal Blade', 'Shadow Cloak', 'Phoenix Feather', 'Moonstone Ring', 'Thunder Hammer'],
        types: ['weapon', 'armor', 'artifact', 'tool', 'jewelry', 'potion', 'scroll', 'talisman'],
        properties: ['enchanted', 'ancient', 'cursed', 'blessed', 'mysterious', 'powerful', 'rare']
      }
    };

    const element = elements[type];
    if (!element) throw new Error(`Unknown element type: ${type}`);

    const name = element.names[Math.floor(Math.random() * element.names.length)];
    const trait = element.traits ? element.traits[Math.floor(Math.random() * element.traits.length)] : null;
    const background = element.backgrounds ? element.backgrounds[Math.floor(Math.random() * element.backgrounds.length)] : null;
    return { name, trait, background, type };
  }

  getAvailableDiceTypes() { return Object.keys(this.diceTypes); }
  getAvailableStoryDiceTypes() { return Object.keys(this.storyDice); }
  getAvailableSituations() { return ['combat', 'persuasion', 'stealth', 'investigation', 'survival']; }
}

export default new DiceService();
