import React, { useMemo } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { Box, Button, Chip, CircularProgress, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { RestaurantMenu as MealIcon, Check as CheckIcon, Star as StarIcon } from '@mui/icons-material';
import { useRecentLogs } from '../../hooks/useRecentLogs.js';
import { rankAgainChips, yesterdaysMeal } from '../../utils/againChips.js';
import { daysBefore } from '../../utils/experience.js';
import { mealWord } from '../../utils/plainWords.js';
import { useToday } from '../../hooks/useToday.js';
import { sheetMealOnDay } from './composerText.js';
import { withAmount, displayName } from './entries.js';
import { portionWords } from '../Meals/MealPortion.jsx';
import { useHouseholdMeals } from './useHouseholdMeals.js';
import { useFavoriteFoods } from './useFavoriteFoods.js';
import { TWO_LINES } from './clamp.js';

/**
 * One-tap logging (SIMPLE_AND_FULL_PLAN.md item 2), shown in the add box
 * before anything is typed:
 *
 *   - "Same as yesterday's lunch" — every food from yesterday's lunch, at the
 *     servings it was logged with, in one tap. This is what Copy Meal was for
 *     nine times out of ten; Copy Meal itself stays, for any other day.
 *   - the "Again" chips — the foods and saved meals this person logs most in this
 *     meal (utils/againChips.js), each re-logged at its last servings.
 *
 *   - "Same as Chef's dinner" (L7) — for each household member who shares
 *     their food log and logged this meal on this day. One tap copies it
 *     through the gateway's household copy path; hidden when nothing matches.
 *
 * All of them go through the box's own logger, so the toast, the Undo and the
 * session ribbon are the same as a tapped search result's. `onPick(items, key)`
 * names which one was tapped, so it can say "Adding…" while the rest wait.
 *
 * AN AGAIN CHIP COUNTS LIKE A ROW (L14). Most of her habitual foods are chips
 * now, and a chip could only say "one more entry". Once tapped it says
 * "Egg · Added" with a check (then "2 added"), and "Make it 2" sits beside it;
 * `added[key]` is what the box has written for it this sitting. A chip that
 * re-logs more than one serving says so: "Toast ×2".
 *
 * FAVORITES ARE HERE TOO. The star is set in Edit entry, and a starred food
 * that hadn't been eaten twice in four weeks was nowhere on this sheet. An
 * Again chip that is a favorite carries a small star; the favorites that are
 * not already Again chips follow them in the same row, one serving a tap.
 *
 * A LONG NAME IS CUT, NEVER ITS AMOUNT. A chip is one line: the name ends in
 * an ellipsis (whole in `title` and the chip's label) and "×2" or "Added"
 * stays. A food chip takes half the row at most, so a few long catalog names
 * don't push everything else off a phone; a meal (with "Some of it") or an added
 * chip (with "Make it 2") may have the whole row.
 *
 * SOMEBODY ELSE'S SAVED MEAL (shared in the household) says whose it is after
 * the name, "Taco night · Chef", and aloud, "from Chef".
 *
 * ONE LIST. There were three: "Had recently", "Favorites", and a folded "Your
 * foods" that was favorites, recents and custom foods over again. This is the
 * short one; "See all" is Saved foods, which is the long one.
 */
// Again chips and favorites together.
const CHIPS_LIMIT = 10;
const YESTERDAY_KEY = 'quick:yesterday';
const householdKey = (userId) => `quick:household:${userId}`;

/**
 * "Same as yesterday's lunch" names the actual day, counted from the day on
 * screen (REVIEW_2026-10 Phase 1.5): backfilling Wednesday's dinner, the
 * button copies Tuesday's and says "Same as Tuesday's dinner" — in the same
 * weekday style as the sheet's title (L22). `heading` goes above everything,
 * and only when there is something under it.
 */
export default function QuickPicks({
  date,
  mealType,
  onPick,
  onMore,
  // (key, item): how much of a saved meal that was just added
  onPortion,
  // (key, item): log only part of a saved meal that isn't added yet
  onPart,
  added = {},
  busy = false,
  pendingKey = null,
  heading = 'Or tap one you’ve had',
}) {
  const theme = useTheme();
  const today = useToday();
  const { logs, meals, loading } = useRecentLogs(date);
  const household = useHouseholdMeals(date, mealType);
  const favorites = useFavoriteFoods();

  const chips = useMemo(() => rankAgainChips({ logs, savedMeals: meals, mealType }), [logs, meals, mealType]);
  const yesterday = useMemo(
    () => yesterdaysMeal({ logs, mealType, yesterday: daysBefore(date, 1) }),
    [logs, mealType, date]
  );

  const favoriteIds = useMemo(() => new Set(favorites.map((f) => String(f.id || f._id))), [favorites]);
  // Favorites that are not already an Again chip, as chips of the same shape.
  const favoriteChips = useMemo(() => {
    const shown = new Set(chips.map((c) => c.key));
    return favorites
      .map((food) => ({ kind: 'food', key: `id:${food.id || food._id}`, label: food.name, item: { ...food, servings: 1 } }))
      .filter((chip) => !shown.has(chip.key))
      .slice(0, Math.max(0, CHIPS_LIMIT - chips.length));
  }, [favorites, chips]);

  if (loading || (chips.length === 0 && yesterday.length === 0 && household.length === 0 && favoriteChips.length === 0)) return null;
  // "one you’ve had" is not true of a meal somebody else just saved.
  const title = chips.some((chip) => chip.kind === 'meal' && chip.count < 2) ? 'Or tap one of these' : heading;
  const meal = mealWord(mealType);
  const previous = daysBefore(date, 1);
  const sameAs = `Same as ${sheetMealOnDay(meal, previous, today, date)}`;
  // "Same as …" rows: a tinted blue block (you can press it), compact
  // enough to leave room for the day's meals.
  const bigButton = {
    justifyContent: 'flex-start',
    minHeight: 52,
    py: 0.5,
    px: 1.5,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: '12px',
    color: 'text.primary',
    bgcolor: (t) => t.palette.tonal?.bg || 'transparent',
    textAlign: 'left',
    fontSize: '1rem',
    fontWeight: 700,
    '@media (hover: hover)': { '&:hover': { borderWidth: 1, borderColor: 'transparent', bgcolor: theme.palette.tonal?.hover || theme.palette.action.hover } },
  };
  // Done (UX review 2026-11, B3): after one tap the card says "Added" with a
  // check and keeps its food list; the box ignores a second tap.
  const wholeDone = (key) => {
    const a = added?.[key];
    // A copy with foods still to add (some failed) is not done: a tap retries them.
    return Boolean(a && a.mealType === mealType && a.date === date && !a.failed?.length);
  };
  const listOf = (names) => `${names.slice(0, 3).map(displayName).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;

  const allOf = (names) => names.map(displayName).join(', ');

  const renderChip = (chip, row) => {
    const key = `quick:${chip.key}`;
    const isMeal = chip.kind === 'meal';
    const starred = !isMeal && favoriteIds.has(chip.key.replace(/^id:/, ''));
    // Drawn in title case when the catalog shouted it, and "½ serving"
    // rather than "×0.5" (review 2026-11-27). The stored food is untouched.
    const label = displayName(chip.label);
    const name = isMeal ? label : withAmount(label, chip.item?.servings);
    const from = isMeal ? chip.item?.shared_by : null;
    const spoken = from ? `${label}, from ${from}` : label;
    const done = added?.[key];
    const count = Math.round((Number(done?.servings) || 1) * 100) / 100;
    const doneWords = isMeal ? ['Added', portionWords(count)].filter(Boolean).join(', ') : count > 1 ? `${count} added` : 'Added';
    const next = Math.round(count + 1);
    const chipWords = (text, after, whose) => (
      <Box component="span" sx={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
        <Box component="span" title={label} sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {text}
        </Box>
        {after && <Box component="span" sx={{ flexShrink: 0, whiteSpace: 'pre' }}>{after}</Box>}
        {whose && <Box component="span" sx={{ flexShrink: 0, maxWidth: '12ch', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'pre', fontWeight: 400, color: 'text.secondary' }}>{` · ${whose}`}</Box>}
      </Box>
    );
    return (
      // 4px: half of the 8px gap, so two capped chips share a row.
      <Box key={chip.key} sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, maxWidth: isMeal || done ? '100%' : 'calc(50% - 4px)' }}>
        <Chip
          icon={pendingKey === key
            ? <CircularProgress size={16} color="inherit" aria-hidden />
            : isMeal ? <MealIcon /> : starred ? <StarIcon data-testid="chip-star" /> : undefined}
          label={pendingKey === key ? 'Adding…' : done ? chipWords(label, (
            <>
              {` · ${doneWords}`}
              <CheckIcon aria-hidden sx={{ fontSize: 18, ml: 0.25, verticalAlign: '-0.2em', color: 'primary.main' }} />
            </>
          )) : chipWords(label, name.slice(label.length), from)}
          disabled={busy}
          onClick={() => onPick?.([chip.item], key)}
          aria-label={done && isMeal ? `Choose how much ${spoken}` : done ? `Add another ${label} to ${meal}` : from ? `Log ${spoken}` : row === 'favorite' ? `Add ${name} to ${meal}` : `Add ${name} to ${meal} again`}
          // An action pill: the theme's warm outline, not the
          // 1.26:1 divider (visual review B5).
          variant="outlined"
          sx={{
            height: 44,
            borderRadius: 999,
            fontSize: '0.875rem',
            bgcolor: theme.palette.background.paper,
            borderWidth: 1.5,
            borderColor: (t) => t.palette.outline || t.palette.divider,
            color: 'text.primary',
            maxWidth: '100%',
            minWidth: 0,
            '& .MuiChip-label': { px: 1.25, fontSize: '0.875rem', fontWeight: 700 },
            // The chip's own icon margins (5px, then -6px) assume its 12px label
            // padding; with this chip's 5px the fork ran into the first letter.
            '& .MuiChip-icon': { color: starred ? 'warning.main' : 'text.primary', fontSize: 18, ml: '10px', mr: 0 },
            '@media (hover: hover)': { '&:hover': { bgcolor: theme.palette.action.hover } },
          }}
        />
        {!done && isMeal && onPart && (
          <Button
            variant="outlined"
            disabled={busy}
            onClick={() => onPart(key, chip.item)}
            aria-label={`Log some of ${spoken}`}
            sx={{ minHeight: 44, minWidth: 44, borderWidth: 1.5, borderRadius: 999, fontWeight: 700, fontSize: '0.875rem', px: 1.5, flexShrink: 0, whiteSpace: 'nowrap', '@media (hover: hover)': { '&:hover': { borderWidth: 1.5 } } }}
          >
            Some of it
          </Button>
        )}
        {done && isMeal && onPortion && (
          <Button
            variant="outlined"
            disabled={busy}
            onClick={() => onPortion(key, chip.item)}
            aria-label={`Change the amount of ${spoken}`}
            sx={{ minHeight: 44, borderWidth: 2, fontWeight: 700, fontSize: '0.875rem', px: 1.5, flexShrink: 0, '@media (hover: hover)': { '&:hover': { borderWidth: 2 } } }}
          >
            Amount
          </Button>
        )}
        {done && !isMeal && onMore && (
          <Button
            variant="outlined"
            disabled={busy}
            onClick={() => onMore(key, next, chip.item)}
            aria-label={`Make it ${next} ${label}`}
            sx={{ minHeight: 44, borderWidth: 2, fontWeight: 700, fontSize: '0.875rem', px: 1.5, whiteSpace: 'nowrap', flexShrink: 0, '@media (hover: hover)': { '&:hover': { borderWidth: 2 } } }}
          >
            Make it {next}
          </Button>
        )}
      </Box>
    );
  };

  return (
    <Box data-testid="quick-picks" sx={{ mb: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2 }}>
        <Typography component="h3" sx={{ fontSize: '0.9375rem', fontWeight: 700, color: 'text.secondary' }}>
          {title}
        </Typography>
        <Button component={RouterLink} to="/saved-foods?tab=foods" aria-label="See all your saved foods" sx={{ minHeight: 44, flexShrink: 0, fontWeight: 700 }}>
          See all
        </Button>
      </Box>
      {yesterday.length > 0 && (
        <Button
          variant="outlined"
          size="large"
          startIcon={pendingKey === YESTERDAY_KEY
            ? <CircularProgress size={18} color="inherit" aria-hidden />
            : wholeDone(YESTERDAY_KEY) ? <CheckIcon sx={{ color: 'primary.main' }} /> : undefined}
          disabled={busy}
          onClick={() => onPick?.(yesterday, YESTERDAY_KEY)}
          aria-label={wholeDone(YESTERDAY_KEY) ? `${sameAs} · Added` : undefined}
          data-testid="same-as-yesterday"
          data-added={wholeDone(YESTERDAY_KEY) ? 'true' : undefined}
          sx={bigButton}
        >
          <Box component="span" sx={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
            <span>{pendingKey === YESTERDAY_KEY ? 'Adding…' : wholeDone(YESTERDAY_KEY) ? `${sameAs} · Added` : sameAs}</span>
            <Box component="span" title={allOf(yesterday.map((f) => f.name))} sx={{ fontSize: '0.875rem', fontWeight: 400, color: 'text.secondary', ...TWO_LINES }}>
              {listOf(yesterday.map((f) => f.name))}
            </Box>
          </Box>
        </Button>
      )}

      {household.map((member) => {
        const key = householdKey(member.userId);
        const done = wholeDone(key);
        const label = `Same as ${member.name}’s ${meal}`;
        return (
          <Button
            key={key}
            variant="outlined"
            size="large"
            startIcon={pendingKey === key
              ? <CircularProgress size={18} color="inherit" aria-hidden />
              : done ? <CheckIcon sx={{ color: 'primary.main' }} /> : undefined}
            disabled={busy}
            aria-label={done ? `${label} · Added` : label}
            data-testid="same-as-household"
            data-added={done ? 'true' : undefined}
            onClick={() => onPick?.([{
              type: 'household-meal',
              name: `${member.name}’s ${meal}`,
              fromUserId: member.userId,
              fromDate: date,
              fromMealType: mealType,
              servings: 1,
              nutrition: { calories_per_serving: member.calories },
            }], key)}
            sx={bigButton}
          >
            <Box component="span" sx={{ display: 'flex', flexDirection: 'column', lineHeight: 1.25 }}>
              <span>{pendingKey === key ? 'Adding…' : done ? `${label} · Added` : label}</span>
              <Box component="span" title={allOf(member.foods)} sx={{ fontSize: '0.875rem', fontWeight: 400, color: 'text.secondary', ...TWO_LINES }}>
                {listOf(member.foods)}
              </Box>
            </Box>
          </Button>
        );
      })}

      {(chips.length > 0 || favoriteChips.length > 0) && (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }} data-testid="again-chips">
          {chips.map((chip) => renderChip(chip, 'again'))}
          {favoriteChips.map((chip) => renderChip(chip, 'favorite'))}
        </Box>
      )}
    </Box>
  );
}
