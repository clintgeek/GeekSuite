import React, { useMemo, useState } from 'react';
import { Box, Button, ButtonBase, CircularProgress, Collapse, TextField, Typography } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { Check as CheckIcon, ExpandMore as ExpandIcon } from '@mui/icons-material';
import { useInRouterContext, useNavigate } from 'react-router-dom';
import { useToast } from '@geeksuite/ui';
import { settingsService } from '../../services/settingsService.js';
import { userService } from '../../services/userService.js';
import { errorMessage } from '../../utils/errorMessage.js';
import { buildCaloriePlan, nutritionGoalPayload, parseHeightToInches } from './calorieCalc.js';
import { MetabolismCard } from './planProvenance.jsx';
import HeightField from './HeightField.jsx';
import { LabelPanel, Page, Rule } from '../primitives';

/**
 * Simple's quick target (IA-1, L8; Chef 2026-10-17): one screen in place of
 * the four-step BMR/TDEE/keto wizard.
 *
 * It asks only what it doesn't know — weight, height, age and sex come from
 * the profile and the weigh-ins — plus "How fast?". The answer is one
 * sentence, worked out by the wizard's own code (calorieCalc.js: Standard
 * plan, sedentary, the safety floor) and saved as the same `nutrition_goal`.
 * The BMR/TDEE card sits behind "How this was worked out".
 */
const SPEEDS = [
  { rate: 0.5, title: 'Slowly', body: '½ lb a week' },
  { rate: 1, title: 'Steady', body: '1 lb a week' },
  { rate: 1.5, title: 'Faster', body: '1½ lb a week' },
];

const cal = (n) => Math.round(Number(n)).toLocaleString('en-US');
/** 0.5 → "½", 1.5 → "1½", 1.3 → "1.3". */
const lbWords = (rate) => {
  const r = Math.round(Number(rate) * 10) / 10;
  if (r === 0.5) return '½';
  if (Number.isInteger(r)) return String(r);
  if (r % 1 === 0.5) return `${Math.floor(r)}½`;
  return String(r);
};

const plausibleAge = (v) => Number(v) >= 13 && Number(v) <= 110;
const plausibleWeight = (v) => Number(v) >= 60 && Number(v) <= 700;

/** Back where she came from after a save; Home when there is nowhere. */
export function DoneButton({ variant = 'outlined', sx }) {
  const navigate = useNavigate();
  const canGoBack = typeof window !== 'undefined' && Number(window.history.state?.idx) > 0;
  return (
    <Button variant={variant} size="large" fullWidth sx={{ minHeight: 48, ...sx }} onClick={() => (canGoBack ? navigate(-1) : navigate('/dashboard'))}>
      Done
    </Button>
  );
}

export function BigChoice({ selected, onClick, title, body, testId }) {
  const theme = useTheme();
  return (
    <ButtonBase
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      data-testid={testId}
      sx={{
        justifyContent: 'flex-start',
        textAlign: 'left',
        gap: 3,
        // 1px more padding when unselected so the 2px chosen edge doesn't shift layout.
        px: selected ? 3 : 'calc(12px + 1px)',
        py: selected ? 2 : 'calc(8px + 1px)',
        minHeight: 64,
        width: '100%',
        borderRadius: '12px',
        // A hairline option; the chosen one takes a 2px blue edge.
        border: selected ? `2px solid ${theme.palette.primary.main}` : `1px solid ${theme.palette.divider}`,
        bgcolor: 'background.paper',
        '&:focus-visible': { outline: `3px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
      }}
    >
      <Box
        aria-hidden
        sx={{
          width: 24, height: 24, borderRadius: '50%', flexShrink: 0, display: 'grid', placeItems: 'center',
          bgcolor: selected ? 'primary.main' : 'transparent',
          color: 'primary.contrastText',
          border: selected ? 'none' : `2px solid ${theme.palette.text.secondary}`,
        }}
      >
        {selected && <CheckIcon sx={{ fontSize: 18 }} />}
      </Box>
      <Box>
        <Typography sx={{ fontSize: '1.0625rem', fontWeight: 600, lineHeight: 1.3, color: 'text.primary' }}>{title}</Typography>
        {body && <Typography sx={{ fontSize: '0.9375rem', color: 'text.secondary' }}>{body}</Typography>}
      </Box>
    </ButtonBase>
  );
}

export default function QuickTarget({
  loading = false,
  initialProfile = {},
  weightBasis = null,
  maintain = false,
  targetWeight = null,
  currentTarget = null,
  usableLeanMassLb = null,
  scanBmr = null,
  scanLoadFailed = false,
  stored = null,
  onSaved,
}) {
  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress aria-label="Loading your details" />
      </Box>
    );
  }
  return (
    <QuickTargetForm
      initialProfile={initialProfile}
      weightBasis={weightBasis}
      maintain={maintain}
      targetWeight={targetWeight}
      currentTarget={currentTarget}
      usableLeanMassLb={usableLeanMassLb}
      scanBmr={scanBmr}
      scanLoadFailed={scanLoadFailed}
      stored={stored}
      onSaved={onSaved}
    />
  );
}

function QuickTargetForm({ initialProfile, weightBasis, maintain, targetWeight, currentTarget, usableLeanMassLb, scanBmr, scanLoadFailed, stored, onSaved }) {
  const { notify } = useToast();
  const inRouter = useInRouterContext();

  // What was known when the screen opened decides what is asked. A field she
  // fills in stays on screen while she types.
  const [known] = useState(() => ({
    weight: plausibleWeight(initialProfile.weight),
    height: parseHeightToInches(initialProfile.height) !== null,
    age: plausibleAge(initialProfile.age),
    gender: Boolean(initialProfile.gender),
  }));
  const [editing, setEditing] = useState(false);
  const [weight, setWeight] = useState(initialProfile.weight ? String(Math.round(Number(initialProfile.weight) * 10) / 10) : '');
  const [height, setHeight] = useState(initialProfile.height || '');
  const [age, setAge] = useState(initialProfile.age ? String(initialProfile.age) : '');
  const [gender, setGender] = useState(initialProfile.gender || '');
  const [rate, setRate] = useState(1);
  // The goal weight (UX review 2026-11, B1). Weight's "Set your goal" and
  // "Change goal" land here in Simple, and this form never asked for one: she
  // saved a calorie target and came back to "No weight goal yet". It is saved
  // with the plan (nutrition_goal.target_weight), which the Weight page reads.
  // A goal she has already reached (at or above today's weight) isn't offered.
  const [aim, setAim] = useState(() => {
    const t = Number(targetWeight);
    if (!(t > 0)) return '';
    if (plausibleWeight(initialProfile.weight) && t >= Number(initialProfile.weight)) return '';
    return String(Math.round(t * 10) / 10);
  });
  // The goal it opened with, so emptying the box can mean "no goal" (below).
  const [prefilledAim] = useState(aim);
  const [showWorking, setShowWorking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  // Any change after a save is a new answer, not the saved one.
  const touch = (set) => (value) => { setSaved(false); set(value); };

  const ask = (field) => editing || !known[field];
  const allKnown = known.weight && known.height && known.age && known.gender;

  const aimTyped = String(aim).trim() !== '';
  const aimOk = !aimTyped || (plausibleWeight(aim) && (!plausibleWeight(weight) || Number(aim) < Number(weight)));
  const aimTarget = !maintain && aimTyped && aimOk ? aim : '';
  const ready = aimOk && plausibleWeight(weight) && parseHeightToInches(height) !== null && plausibleAge(age) && Boolean(gender);
  const plan = useMemo(() => {
    if (!ready) return null;
    const next = buildCaloriePlan({
      profile: { age, weight, height, gender, activityLevel: 'sedentary' },
      goal: {
        targetWeight: aimTarget,
        weightChangeRate: maintain ? 0 : rate,
        planType: 'standard',
      },
      usableLeanMassLb,
      scanBmr,
    });
    return next.heightError || !(next.dailyCalories > 0) ? null : next;
  }, [ready, age, weight, height, gender, maintain, aimTarget, rate, usableLeanMassLb, scanBmr]);

  const weightNote = weightBasis === 'average' ? 'your 7-day average' : weightBasis === 'latest' ? 'your last weigh-in' : null;

  const save = async () => {
    if (!plan || saving) return;
    setSaving(true);
    try {
      const goal = nutritionGoalPayload(plan, { mode: 'standard', stored });
      // Emptying a goal she had clears it (review 2026-11-20). The settings
      // write merges, so a plan with no target left the old one standing and
      // the Weight page kept showing it; null is what the merge writes.
      const cleared = !maintain && prefilledAim !== '' && !aimTyped;
      await settingsService.updateSettings({
        nutrition_goal: cleared
          ? { ...goal, target_weight: null, goal_weight_lbs: null, timeline_weeks: null, estimated_end_date: null }
          : goal,
      });
    } catch (err) {
      notify(errorMessage(err, 'Couldn’t save your target. Try again.'), { tone: 'error' });
      setSaving(false);
      return;
    }
    // What she had to type is kept, so she isn't asked again. Only the fields
    // that were missing, and never a reason to fail the save she asked for.
    const profileUpdates = {};
    if (!known.age && plausibleAge(age)) profileUpdates.age = Number(age);
    if (!known.height && parseHeightToInches(height) !== null) profileUpdates.height = height;
    if (!known.gender && gender) profileUpdates.gender = gender;
    if (Object.keys(profileUpdates).length > 0) {
      try { await userService.updateProfile(profileUpdates); } catch { /* the target is what she asked for */ }
    }
    setSaving(false);
    setSaved(true);
    notify(`Your target is now ${cal(plan.dailyCalories)} calories a day`, { tone: 'success' });
    onSaved?.();
  };

  const outcome = (() => {
    if (!plan) return null;
    if (maintain || plan.weightChangeRate === 0) return 'That should keep your weight about where it is.';
    const lose = `That should lose about ${lbWords(plan.weightChangeRate)} lb a week.`;
    if (!Number.isFinite(plan.targetWeight) || !(plan.timeline > 0)) return lose;
    const weeks = plan.timeline === 1 ? '1 week' : `${plan.timeline} weeks`;
    return `${lose} About ${weeks} to ${Math.round(plan.targetWeight * 10) / 10} lb.`;
  })();

  return (
    <Page narrow data-testid="quick-target">
      <LabelPanel level={1} title="Set your daily target" titleComponent="h1">
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
      <Box>
        <Typography sx={{ color: 'text.secondary', fontSize: '1.0625rem' }}>
          {maintain ? 'I’ll work out how much to eat to stay about where you are.' : 'Pick a speed and I’ll work out how much to eat each day.'}
        </Typography>
        {currentTarget && (
          <Typography sx={{ color: 'text.secondary', fontSize: '1rem', mt: 0.5 }} data-testid="quick-current-target">
            {`Your target now is ${cal(currentTarget)} cal.`}
          </Typography>
        )}
      </Box>

      {allKnown && !editing && (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1.5, flexWrap: 'wrap' }}>
          <Typography sx={{ fontSize: '1rem', color: 'text.secondary' }} data-testid="quick-known">
            {`Using ${weight} lb${weightNote ? ` (${weightNote})` : ''}, ${(() => {
              const inches = parseHeightToInches(height);
              return `${Math.floor(inches / 12)}'${inches % 12}"`;
            })()}, age ${age}.`}
          </Typography>
          <Button onClick={() => setEditing(true)} sx={{ minHeight: 44 }}>Change these</Button>
        </Box>
      )}

      {(ask('weight') || ask('height') || ask('age') || ask('gender')) && (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {!allKnown && !editing && (
            <Typography sx={{ fontSize: '1rem', color: 'text.secondary' }}>
              A few things first. They’re used to work out your calorie target.
            </Typography>
          )}
          {ask('weight') && (
            <TextField
              label="Your weight now (lb)"
              type="number"
              value={weight}
              onChange={(e) => touch(setWeight)(e.target.value)}
              helperText={weightNote && known.weight ? `From ${weightNote}` : undefined}
              inputProps={{ inputMode: 'decimal' }}
            />
          )}
          {ask('height') && (
            <HeightField idPrefix="quick-height" label="Your height" value={height} onChange={touch(setHeight)} />
          )}
          {ask('age') && (
            <TextField
              label="Your age"
              type="number"
              value={age}
              onChange={(e) => touch(setAge)(e.target.value)}
              inputProps={{ inputMode: 'numeric' }}
            />
          )}
          {ask('gender') && (
            <Box>
              <Typography id="quick-sex-label" sx={{ fontWeight: 600, fontSize: '1rem', mb: 2 }}>Sex</Typography>
              <Box role="radiogroup" aria-labelledby="quick-sex-label" sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2.5 }}>
                <BigChoice selected={gender === 'female'} onClick={() => touch(setGender)('female')} title="Female" testId="quick-sex-female" />
                <BigChoice selected={gender === 'male'} onClick={() => touch(setGender)('male')} title="Male" testId="quick-sex-male" />
              </Box>
            </Box>
          )}
        </Box>
      )}

      {!maintain && (
        <TextField
          label="What weight are you aiming for? (lb)"
          type="number"
          value={aim}
          onChange={(e) => touch(setAim)(e.target.value)}
          error={!aimOk}
          helperText={!aimOk
            ? 'Pick a weight below your weight now.'
            : 'Your goal weight. Leave it empty if you don’t have one.'}
          inputProps={{ inputMode: 'decimal', 'data-testid': 'quick-goal-weight' }}
        />
      )}

      {!maintain && (
        <Box>
          <Typography id="quick-speed-label" component="h2" sx={{ fontWeight: 600, fontSize: '1.0625rem', mb: 2 }}>How fast?</Typography>
          <Box role="radiogroup" aria-labelledby="quick-speed-label" sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
            {SPEEDS.map((s) => (
              <BigChoice
                key={s.rate}
                selected={rate === s.rate}
                onClick={() => touch(setRate)(s.rate)}
                title={`${s.title} (${s.body})`}
                testId={`quick-speed-${s.rate}`}
              />
            ))}
          </Box>
        </Box>
      )}

      {plan && (
        <Box
          aria-live="polite"
          data-testid="quick-result"
        >
          <Rule weight="medium" sx={{ mb: 4 }} />
          <Typography sx={{ fontSize: '1.375rem', fontWeight: 700, color: 'text.primary', lineHeight: 1.3, fontVariantNumeric: 'tabular-nums' }}>
            {`Your daily target: ${cal(plan.dailyCalories)} calories.`}
          </Typography>
          <Typography sx={{ fontSize: '1.0625rem', color: 'text.primary', mt: 0.5 }}>{outcome}</Typography>
          {plan.floored && !maintain && (
            <Typography sx={{ fontSize: '1rem', color: 'text.secondary', mt: 1 }} data-testid="quick-floor-note">
              {`I won’t set it lower than ${cal(plan.rules.minSafeCalories)}, so it’s a little slower than you picked.`}
            </Typography>
          )}
          <Button
            onClick={() => setShowWorking((v) => !v)}
            aria-expanded={showWorking}
            endIcon={<ExpandIcon sx={{ transform: showWorking ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />}
            sx={{ mt: 1.5, px: 0, minHeight: 44 }}
          >
            How this was worked out
          </Button>
          <Collapse in={showWorking} unmountOnExit>
            <Box sx={{ mt: 1 }}>
              <MetabolismCard plan={plan} scanLoadFailed={scanLoadFailed} />
              {!maintain && (
                <Typography variant="body2" sx={{ color: 'text.secondary', mt: 1.5 }}>
                  {`Eating ${cal(plan.weeklyDeficit)} cal a day under that is about ${lbWords(plan.weightChangeRate)} lb a week.`}
                </Typography>
              )}
            </Box>
          </Collapse>
        </Box>
      )}

      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
        {saved ? (
          <>
            {/* The check is an icon, like Log it's, not a text glyph (C11). */}
            <Typography role="status" sx={{ fontWeight: 700, fontSize: '1.0625rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 0.75 }}>
              Saved <CheckIcon aria-hidden sx={{ fontSize: 18, color: 'primary.main' }} />
            </Typography>
            {inRouter && <DoneButton variant="contained" />}
          </>
        ) : (
          <Button
            variant="contained"
            size="large"
            onClick={save}
            disabled={!plan || saving}
            sx={{ minHeight: 52, width: { xs: '100%', md: 'auto' }, alignSelf: { md: 'flex-start' } }}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        )}
      </Box>
      </Box>
      </LabelPanel>
    </Page>
  );
}
