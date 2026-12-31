import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box, Button, Typography, useMediaQuery } from '@mui/material';
import { Add as AddIcon, People as PeopleIcon } from '@mui/icons-material';
import { useTheme } from '@mui/material/styles';
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import { savedAtWords, useToast } from '@geeksuite/ui';

import AIInsightsCard from '../components/Dashboard/AIInsightsCard.jsx';
import PlanAccuracyBanner from '../components/Dashboard/PlanAccuracyBanner.jsx';
import { Surface, SurfaceSkeleton, Page } from '../components/primitives';
import DayHeader from '../components/Home/DayHeader.jsx';
import { daylightFor } from '../components/Home/daylight.js';
import { EMPTY_FOOD_FORM, foodPayloadFromForm } from '../components/MyFoods/foodForm.js';
import WhatIsLeft from '../components/Home/WhatIsLeft.jsx';
import DayDetails from '../components/Home/DayDetails.jsx';
import MealCards from '../components/Home/MealCards.jsx';
import TodayStrip from '../components/Home/TodayStrip.jsx';
import YourNumbers from '../components/Home/YourNumbers.jsx';
import FirstRun from '../components/Home/FirstRun.jsx';
import { currentAverage } from '../components/Weight/weightTrend.js';
import { useDayData } from '../components/Home/useDayData.js';
import { usePlan } from '../components/Home/usePlan.js';
import { useHourNow } from '../components/Home/useHourNow.js';
import { useLogEditing } from '../components/Home/useLogEditing.jsx';
import { useMealLogActions } from '../components/Home/useMealLogActions.js';
import { useWaitingEdits } from '../components/Home/useWaitingEdits.js';
import WaitingNotices from '../components/Home/WaitingNotices.jsx';
import MoveMealDialog from '../components/Home/MoveMealDialog.jsx';
import { changedTargetWords, leftSentence } from '../components/Home/leftWords.js';
import AddFoodDialog from '../components/FoodLog/AddFoodDialog.jsx';
import EditLogDialog from '../components/FoodLog/EditLogDialog.jsx';
import WaitingEntryDialog from '../components/FoodLog/WaitingEntryDialog.jsx';
import SaveMealDialog from '../components/FoodLog/SaveMealDialog.jsx';
import CopyMealDialog from '../components/FoodLog/CopyMealDialog.jsx';
import HouseholdLogView from '../components/FoodLog/HouseholdLogView.jsx';
import { nutritionOf } from '../components/FoodLog/amount.js';
import { mealOnDayL22 } from '../components/FoodLog/dayWords.js';
import FoodEditDialog from '../components/MyFoods/FoodEditDialog.jsx';
import { FoodComposer } from '../components/FoodSearch';
import { useJustAdded } from '../components/FoodSearch/useJustAdded.jsx';

import { fitnessGeekService } from '../services/fitnessGeekService.js';
import { useFoodLogging } from '../hooks/useFoodLogging.js';
import { useWaitingFood } from '../offline/useWaitingFood.js';
import { useKnownOffline } from '../offline/useKnownOffline.js';
import { dismissNotice, sendNow } from '../offline/foodQueue.js';
import { warmLists } from '../offline/warmLists.js';
import { useSaysOffline } from '../components/OfflineIndicator/offlineVoice.js';
import { useMedsToday } from '../hooks/useMedsToday.js';
import { useToday } from '../hooks/useToday.js';
import { useExperience } from '../contexts/ExperienceContext.jsx';
import { todayStrip } from '../utils/checkIns.js';
import { errorMessage } from '../utils/errorMessage.js';
import { netCarbs as calcNetCarbs } from '../utils/ketoMath.js';
import { greetingFor, mealTypeForHour, mealWord } from '../utils/plainWords.js';
import { MEAL_ORDER } from '../theme/theme.jsx';

/**
 * Today — the one page for a day's food (DOCS/ONE_APP_PLAN.md §1). It was
 * two pages, Home and Food log, and two modes; it is one of each now.
 *
 * It shows one day: today unless a link says otherwise (`?date=YYYY-MM-DD`),
 * with previous, next and a way back. `?meal=lunch` scrolls to that meal;
 * `?add=1` (or `?add=lunch`) opens the add sheet. `/food-log` redirects here
 * with its query, so old links and shortcuts still land.
 *
 * On a phone, top to bottom: the day (and on today a greeting); what is
 * left, as a ring and a sentence, with the macros and the rest behind "Macros
 * and details"; "What did you eat?", the page's one filled button; today's
 * check-ins; the meals, one card; the note about the calorie target, when
 * there is one; your numbers; the AI's notes. From md up
 * it is two columns — what is left and the meals on the left; the add box
 * itself (no button needed), the check-ins, numbers and notes on the right.
 *
 * Medications are one tick per time of day, on the meal it goes with
 * (MealCards, useMedsToday): today and yesterday only, and nothing at all
 * for a time of day with none due.
 *
 * "Today" comes from useToday(): an installed PWA resumed in the morning is
 * on the new day — greeting, date, meals and medication ticks — not the one
 * it was opened on. A day gone to on purpose (backfilling last night's
 * dinner) stays.
 *
 * A failed read is not an empty day (review L1): see useDayData. The line in
 * place of the sentence says so, with Try again; the meals say "—", never
 * "Nothing yet".
 *
 * With no signal it opens on the last copy of the day it has, and says from
 * when. Food logged meanwhile is in the list marked "Waiting to send"
 * (offline/foodQueue.js) and counts in what is left, except words nobody has
 * worked out yet: those count nothing, and the card says so.
 */

export const HOME_LOAD_PROBLEM = 'Can’t reach FitnessGeek right now. What you logged is safe.';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

// A calendar day moved by whole days, built from its parts so it never slips.
const shiftDay = (day, by) => {
  const [y, m, d] = String(day).split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + by);
  return fitnessGeekService.formatDate(date);
};

// Where a finished log went: drop the keyboard and bring its meal into view,
// after a frame, so the reload has had its chance to fill it (review L12).
const showLoggedMeal = ({ mealType } = {}) => {
  if (typeof document === 'undefined') return;
  document.activeElement?.blur?.();
  if (!mealType) return;
  requestAnimationFrame(() => {
    document.getElementById(`meal-card-${mealType}`)
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  });
};

const Today = () => {
  const { notify } = useToast();
  const theme = useTheme();
  const experience = useExperience();
  const { displayName, completeFirstRun } = experience;
  const navigate = useNavigate();
  const location = useLocation();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));

  // `?date=…&meal=…&add=…`. Anything malformed is simply ignored.
  const [searchParams] = useSearchParams();
  const linkedDate = DAY_RE.test(searchParams.get('date') || '') ? searchParams.get('date') : null;
  const linkedMeal = MEAL_ORDER.includes(searchParams.get('meal')) ? searchParams.get('meal') : null;
  const linkedAdd = searchParams.get('add');

  const today = useToday();
  const hour = useHourNow();

  // The day on screen. If it was showing today, it moves to the new today —
  // an installed PWA left open overnight used to log breakfast to yesterday
  // (B3). A day chosen on purpose stays.
  const [selectedDate, setSelectedDate] = useState(() => linkedDate || today);
  const lastToday = useRef(today);
  useEffect(() => {
    const was = lastToday.current;
    if (was === today) return;
    lastToday.current = today;
    setSelectedDate((shown) => (shown === was ? today : shown));
  }, [today]);
  // Tapping "Today" in the navigation while on another day comes back, and a
  // new link to a day goes to it. Only a real navigation counts: Back (POP)
  // is how an open sheet closes, and must not move the day.
  const navigationType = useNavigationType();
  const firstLocation = useRef(location.key);
  useEffect(() => {
    if (firstLocation.current === location.key) return;
    firstLocation.current = location.key;
    if (navigationType === 'POP') return;
    setSelectedDate(linkedDate || lastToday.current);
  }, [location.key, linkedDate, navigationType]);
  const isToday = selectedDate === today;

  // The add sheet: whether it's open, and which meal it's on. Two pieces on
  // purpose (L18): closing used to null the meal while the sheet was still
  // on its way out, the composer saw "snack", and the lunch draft moved to
  // snack. The meal stays put when the sheet closes. The inline add box on a
  // desktop shares the same meal.
  const [addMeal, setAddMealOnly] = useState(() => (
    MEAL_ORDER.includes(linkedAdd) ? linkedAdd : linkedMeal || mealTypeForHour(new Date().getHours())
  ));
  const [addOpen, setAddOpen] = useState(() => Boolean(linkedAdd) && linkedAdd !== '0');
  const openAdd = useCallback((meal) => {
    if (meal) setAddMealOnly(meal);
    setAddOpen(true);
  }, []);
  // Words to start the add sheet with: ones that couldn't be logged.
  const [addWords, setAddWords] = useState('');
  const [showBarcodeScanner, setShowBarcodeScanner] = useState(false);
  const [createForm, setCreateForm] = useState(null);
  const [creatingFood, setCreatingFood] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [copyPrefill, setCopyPrefill] = useState(null);
  const [householdOpen, setHouseholdOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const dayData = useDayData({
    day: selectedDate,
    today,
    onError: () => notify('Couldn’t load today. Try again in a moment.', { tone: 'error' }),
  });
  const { known, loadProblem, checkIns, reload, reloadFood } = dayData;
  const waitingFood = useWaitingFood({ logs: dayData.logs, data: dayData.data, day: selectedDate });
  const { data, logs } = waitingFood;
  const offline = useKnownOffline();
  // This page's own line says it (one message at a time).
  useSaysOffline(loadProblem && !dayData.loading);
  // The add sheet's lists, on the phone before the signal is gone.
  useEffect(() => { if (!loadProblem && !dayData.loading) warmLists(today); }, [loadProblem, dayData.loading, today]);
  const plan = usePlan();
  const meds = useMedsToday(selectedDate);

  const { logItems, undoLogs, describeMeal, adjustLogCalories, updateLog, setLogCalories, createFood } = useFoodLogging({ date: selectedDate, onChanged: reloadFood });
  // A describe closes the sheet and leaves a "Just added" strip on the meal
  // it landed in. It stays until the next action; moving to another day is one.
  const justAdded = useJustAdded({ setLogCalories, describeMeal, undoLogs });
  const clearJustAdded = justAdded.clear;
  useEffect(() => { clearJustAdded(); }, [selectedDate, clearJustAdded]);

  const editing = useLogEditing({ logs, day: selectedDate, today, reloadFood, logItems, onRemoved: justAdded.forget });
  // …and what is still on the phone, there.
  const waitingEdits = useWaitingEdits({ day: selectedDate, today, reload: reloadFood });
  const openEdit = (log) => (log.waiting ? waitingEdits.open(log.waiting_id) : editing.openEdit(log));
  // A saved meal logged as one can be removed or moved as one.
  const mealActions = useMealLogActions({ day: selectedDate, today, reloadFood, onChanged: justAdded.forget });

  // Scroll to the linked meal once, after its rows have loaded — scrolling
  // before then lands on a meal that is about to grow.
  const scrolledToLinkedMeal = useRef(false);
  useEffect(() => {
    if (!linkedMeal || dayData.loading || scrolledToLinkedMeal.current) return;
    scrolledToLinkedMeal.current = true;
    requestAnimationFrame(() => {
      document.getElementById(`meal-card-${linkedMeal}`)
        ?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    });
  }, [linkedMeal, dayData.loading]);

  // "Can't find it? Create …": the one food form, with the name filled in;
  // the new food is logged to the meal the box was on.
  const handleCreateFood = async () => {
    if (!createForm?.name) return;
    setCreatingFood(true);
    try {
      const created = await createFood(foodPayloadFromForm(createForm));
      setCreateForm(null);
      if (created) await logItems([{ ...created, servings: 1 }], addMeal);
    } catch (error) {
      notify(errorMessage(error, 'Couldn’t save that food. Try again.'), { tone: 'error' });
    } finally {
      setCreatingFood(false);
    }
  };

  const retryLoad = async () => {
    setRetrying(true);
    try { sendNow(); await reload(); } finally { setRetrying(false); }
  };

  // Keto: a food with no fiber listed counts all its carbs.
  const missingFiber = useMemo(
    () => plan.keto && logs.some((log) => (log.food_item || log.food_item_id) && calcNetCarbs(nutritionOf(log)).isMissingFiber),
    [plan.keto, logs]
  );

  // The 7-day average the Weight page shows, for the plan's note.
  const averageLb = useMemo(() => currentAverage(checkIns.weights || []), [checkIns.weights]);

  const eaten = data.calories.consumed;
  const goal = data.calories.goal;
  const sentence = leftSentence({ eaten, goal, day: selectedDate, today, changed: dayData.dayTarget.changed, uncounted: waitingFood.uncounted });
  // The first run asked the goal; "lose a little" with no target gets the one
  // step that helps, not "No daily target is set" (review Phase 2.14) — but
  // only when the target was actually read, never off a failed read.
  const offerTarget = isToday && !loadProblem && known.goals && !(goal > 0) && experience.goal === 'lose';
  const mealsLogged = MEAL_ORDER.filter((m) => logs.some((log) => (MEAL_ORDER.includes(log.meal_type) ? log.meal_type : 'snack') === m)).length;
  const { uncounted } = waitingFood;
  const uncountedWords = uncounted ? `${uncounted} not counted yet` : '';
  // "Add what you ate" would be wrong with something in the list.
  const lead = offerTarget ? 'A daily target makes losing a little easier.' : uncounted && !eaten ? '' : sentence.detail;
  const detailText = [`${lead}${
    // No tally on a day gone by (the meals are right there), nor after the
    // over sentence, which ends as a sentence.
    known.logs && mealsLogged > 0 && selectedDate >= today && !(isToday && sentence.state === 'over') ? ` · ${mealsLogged} ${mealsLogged === 1 ? 'meal' : 'meals'} logged` : ''}`, uncountedWords].filter(Boolean).join(' · ').replace(/^ · /, '');
  const daylight = daylightFor(hour, theme.palette.mode);
  const greeting = `${greetingFor(hour)}${displayName ? `, ${displayName}` : ''}`;
  const strip = todayStrip({
    weights: checkIns.weights,
    bloodPressures: checkIns.bloodPressures,
    today,
  });

  const composerProps = {
    mealType: addMeal,
    onMealTypeChange: (meal) => meal && setAddMealOnly(meal),
    onLogItems: logItems,
    onDescribe: describeMeal,
    onAdjustCalories: adjustLogCalories,
    onUndo: undoLogs,
    onUpdateLog: updateLog,
    onSetCalories: setLogCalories,
    onJustAdded: justAdded.show,
    ketoMode: plan.keto,
    date: selectedDate,
  };

  // Every meal's "Add", and "What did you eat?", open the same box in a
  // sheet, with the meal already chosen.
  const addDialog = (
    <AddFoodDialog
      {...composerProps}
      open={addOpen}
      initialQuery={addWords}
      onClose={({ mealType } = {}) => {
        setAddOpen(false);
        setAddWords('');
        showLoggedMeal({ mealType });
      }}
      onCreateFood={(query) => {
        setAddOpen(false);
        setCreateForm({ ...EMPTY_FOOD_FORM, name: query });
      }}
      showBarcodeScanner={showBarcodeScanner}
      onShowBarcodeScanner={setShowBarcodeScanner}
    />
  );

  // A failed first-run save says so; it used to vanish without a word.
  const finishFirstRun = async (answers) => {
    const result = await completeFirstRun(answers);
    if (result && result.ok === false) {
      notify(errorMessage(result.error, 'Couldn’t save that. Try again.'), { tone: 'error' });
    }
    return result;
  };

  // ── First run: three steps, once, for a person who has never used the
  // app — and never while their saved settings couldn't be read
  // (ExperienceContext decides; see `needsFirstRun`).
  if (!experience.loading && experience.needsFirstRun) {
    const firstMeal = mealTypeForHour(hour);
    return (
      <Page narrow>
        <FirstRun
          suggestedName={displayName || ''}
          mealType={firstMeal}
          onFinish={finishFirstRun}
          onTryLogging={async (answers) => {
            // Only open the add sheet once the answers are saved; the
            // result goes back so the card can say a save failed.
            const result = await finishFirstRun(answers);
            if (result?.ok !== false) openAdd(firstMeal);
            return result;
          }}
        />
        {addDialog}
      </Page>
    );
  }

  const header = (
    <DayHeader
      day={selectedDate}
      today={today}
      greeting={greeting}
      daylight={daylight}
      onPrevious={() => setSelectedDate((d) => shiftDay(d, -1))}
      onNext={() => setSelectedDate((d) => shiftDay(d, 1))}
      onToday={() => setSelectedDate(today)}
    />
  );

  if (dayData.loading || experience.loading) {
    return (
      <Page>
        {header}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }} aria-busy="true">
          <SurfaceSkeleton rows={3} showHeader={false} height={240} />
          <SurfaceSkeleton rows={2} showHeader={false} height={200} />
        </Box>
        {addDialog}
      </Page>
    );
  }

  const sectionTitleSx = { fontSize: '1.125rem', fontWeight: 700, letterSpacing: '-0.01em', mb: 2.5, scrollMarginTop: 88 };

  // The numbers on screen are from before, and there are numbers: say from
  // when. A stale page that looks current is worse than an error.
  const fromBefore = known.logs && known.summary && known.goals && dayData.readAt;
  const savedLine = fromBefore && (loadProblem || dayData.checking) ? (
    <Box
      role="status"
      data-testid="saved-copy-line"
      sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 3, minHeight: 44, color: 'text.secondary' }}
    >
      <Typography component="span" sx={{ flex: '1 1 16ch', fontSize: '0.875rem', lineHeight: 1.4 }}>
        {dayData.checking && !offline ? 'Getting the latest.' : 'Can’t reach FitnessGeek.'}
        {` Showing ${isToday ? 'your day' : 'this day'} from ${savedAtWords(dayData.readAt)}.`}
        {offline ? ' Food you add is kept and sent later.' : ''}
      </Typography>
      {!dayData.checking && (
        <Button onClick={retryLoad} disabled={retrying} sx={{ minHeight: 44, fontWeight: 600 }}>
          {retrying ? 'Trying…' : 'Try again'}
        </Button>
      )}
    </Box>
  ) : null;

  // In place of the numbers: never "Nothing logged yet" from a failed read.
  const problemBlock = loadProblem && !fromBefore && (
    <Box role="status" data-testid="home-load-problem">
      <Typography sx={{ fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.35 }}>
        {HOME_LOAD_PROBLEM}
      </Typography>
      {offline && (
        <Typography sx={{ mt: 1, fontSize: '0.9375rem', color: 'text.secondary' }}>
          You can still add food. It’s kept on this phone and sent later.
        </Typography>
      )}
      <Button variant="outlined" onClick={retryLoad} disabled={retrying} sx={{ mt: 2.5, minHeight: 48, fontWeight: 600, textTransform: 'none' }}>
        {retrying ? 'Trying…' : 'Try again'}
      </Button>
    </Box>
  );

  const planNote = (
    <PlanAccuracyBanner
      nutritionGoal={plan.nutritionGoal}
      scanBmr={plan.scanBmr}
      weightLb={averageLb}
      // About the plan from here on, so not on another day; and never on a
      // day that failed to load: one problem at a time.
      suppress={!isToday || Boolean(loadProblem)}
      sx={{
        mt: isDesktop ? 4 : 0,
        borderRadius: '12px',
        // A calm note, not a warning.
        bgcolor: 'action.hover',
        color: 'text.primary',
      }}
    />
  );

  const leftCard = (
    <WhatIsLeft
      day={selectedDate}
      today={today}
      eaten={eaten}
      goal={goal}
      headline={sentence.headline}
      detail={detailText}
      problem={problemBlock || null}
      targetNote={changedTargetWords({ ...dayData.dayTarget, day: selectedDate, today })}
      wash={isToday ? daylight.wash : null}
      offer={offerTarget && (
        <Button
          variant="outlined"
          data-testid="set-daily-target"
          // The one-screen "How fast?" form.
          onClick={() => navigate('/calorie-wizard?quick=1')}
          sx={{ mt: 3, minHeight: 48, fontWeight: 700, textTransform: 'none' }}
        >
          Set your daily target
        </Button>
      )}
      // The calorie-target warning and the scan-BMR offer: a quiet note at
      // the foot of the card on a desktop. On a phone it sits below the meals,
      // so nothing comes between the log button and what was eaten.
      note={isDesktop ? planNote : null}
    >
      <DayDetails
        isToday={isToday}
        day={selectedDate}
        today={today}
        totals={known.summary ? { calories: eaten, netCarbs: data.netCarbs, ...data.macros } : null}
        planMode={plan.planMode}
        netCarbLimit={plan.netCarbLimit}
        proteinNote={dayData.proteinBasis === 'lean_mass' ? 'from your body scans' : null}
        missingFiber={missingFiber}
        goal={goal}
        allowance={dayData.allowance}
        dayTarget={dayData.dayTarget}
        planKnown={known.goals}
        onTargetSaved={async () => { plan.reload(); await reload(); }}
      />
    </WhatIsLeft>
  );

  // The page's one filled button, on a phone: "What did you eat?" opens the
  // add sheet on this hour's meal — or, on another day, on that day's meal.
  const logButton = (
    <Button
      variant="contained"
      startIcon={<AddIcon aria-hidden />}
      data-testid="what-did-you-eat"
      onClick={() => openAdd(isToday ? mealTypeForHour(hour) : null)}
      sx={{ minHeight: 56, width: '100%', fontSize: '1.125rem', fontWeight: 600, textTransform: 'none' }}
    >
      What did you eat?
    </Button>
  );

  // From md up the add box is on the page, so no button is needed. Its idle
  // list (favourites and recents) is folded: the meals are beside it.
  const inlineComposer = (
    <Surface component="section" aria-labelledby="inline-add-title" data-testid="inline-add">
      <Typography
        id="inline-add-title"
        component="h2"
        {...(isToday ? {} : { 'data-testid': 'inline-add-day' })}
        sx={{ fontSize: '1.125rem', fontWeight: 700, letterSpacing: '-0.01em', mb: 3 }}
      >
        {/* On a backfilled day the box names the day, the way the sheet
            does: "Add to Thursday's dinner (yesterday)" (UX review L22). */}
        {isToday ? 'What did you eat?' : `Add to ${mealOnDayL22(mealWord(addMeal), selectedDate, today)}`}
      </Typography>
      <FoodComposer
        {...composerProps}
        mode="page"
        collapseIdleList
        showQuickPicks
        onClose={showLoggedMeal}
        onBarcodeClick={() => setShowBarcodeScanner(true)}
        onCreateFood={(query) => setCreateForm({ ...EMPTY_FOOD_FORM, name: query })}
      />
    </Surface>
  );

  const checkInLinks = isToday && strip.length > 0 && (
    <TodayStrip items={strip} />
  );

  const mealsSection = (
    <Box component="section" aria-labelledby="todays-meals">
      <Typography id="todays-meals" component="h2" sx={sectionTitleSx}>
        {isToday ? 'Today’s meals' : 'Meals'}
      </Typography>
      <MealCards
        logs={logs}
        onAdd={openAdd}
        onEdit={openEdit}
        onCopy={(mealType) => {
          // Into this meal on the day on screen, from the day before it.
          setCopyPrefill({ fromDate: shiftDay(selectedDate, -1), fromMealType: mealType, targetDate: selectedDate, toMealType: mealType });
          setCopyOpen(true);
        }}
        onSaveMeal={editing.openSaveMeal}
        date={selectedDate}
        justAdded={justAdded}
        unknown={!known.logs}
        meds={meds}
        mealActions={mealActions}
      />
      <Button
        variant="text"
        startIcon={<PeopleIcon aria-hidden />}
        onClick={() => setHouseholdOpen(true)}
        data-testid="household-link"
        sx={{ mt: 2, minHeight: 48, fontWeight: 600, textTransform: 'none', color: 'text.secondary' }}
      >
        What your household ate
      </Button>
    </Box>
  );

  const numbers = <YourNumbers stats={data.stats} checkIns={checkIns} today={today} titleSx={sectionTitleSx} />;
  const column = { display: 'flex', flexDirection: 'column', gap: { xs: 5, md: 6 }, minWidth: 0 };

  return (
    <Page sx={{ gap: { xs: 4, md: 5 } }}>
      {header}

      <WaitingNotices
        notices={waitingFood.notices}
        needsSignIn={waitingFood.needsSignIn}
        waiting={waitingFood.waiting}
        today={today}
        onDismiss={dismissNotice}
        onSayAgain={(notice) => {
          dismissNotice(notice.id);
          if (notice.date) setSelectedDate(notice.date);
          setAddWords(notice.kind === 'partial' ? notice.missed.join(', ') : notice.what);
          openAdd(notice.mealType);
        }}
      />
      {savedLine}

      {isDesktop ? (
        <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)', gap: 6, alignItems: 'start' }}>
          <Box sx={column}>
            {leftCard}
            {mealsSection}
          </Box>
          <Box sx={column}>
            {inlineComposer}
            {checkInLinks}
            {numbers}
            <AIInsightsCard />
          </Box>
        </Box>
      ) : (
        <Box sx={column}>
          {leftCard}
          {logButton}
          {checkInLinks}
          {mealsSection}
          {planNote}
          {numbers}
          <AIInsightsCard />
        </Box>
      )}

      {addDialog}

      {/* "Can't find it? Create …" lands here, with the name already filled. */}
      <FoodEditDialog
        open={Boolean(createForm)}
        food={null}
        form={createForm || EMPTY_FOOD_FORM}
        onChange={setCreateForm}
        onClose={() => setCreateForm(null)}
        onSave={handleCreateFood}
        loading={creatingFood}
      />

      {editing.mealToSave && (
        <SaveMealDialog
          open
          onClose={editing.closeSaveMeal}
          onSave={editing.confirmSaveMeal}
          mealType={editing.mealToSave.mealType}
          logs={editing.mealToSave.logs}
          loading={editing.savingMeal}
        />
      )}

      {editing.editingLog && (
        <EditLogDialog
          open
          onClose={editing.closeEdit}
          onSave={editing.saveEdit}
          onRemove={editing.removeFromEdit}
          log={editing.editingLog}
          loading={editing.updating}
        />
      )}

      {waitingEdits.entry && (
        <WaitingEntryDialog
          entry={waitingEdits.entry}
          onClose={waitingEdits.close}
          onSave={(patch) => waitingEdits.save(waitingEdits.entry.id, patch)}
          onRemove={() => {
            const { id, words, name, rows } = waitingEdits.entry;
            return waitingEdits.remove(id, words || name || rows[0]?.food_item_id?.name || 'that');
          }}
        />
      )}

      {mealActions.picking && (
        <MoveMealDialog
          group={mealActions.picking}
          day={selectedDate}
          busy={mealActions.busy}
          onClose={mealActions.closePicker}
          onMove={(to) => mealActions.move(mealActions.picking, to)}
        />
      )}

      <CopyMealDialog
        open={copyOpen}
        onClose={() => {
          setCopyOpen(false);
          setCopyPrefill(null);
        }}
        currentDate={selectedDate}
        prefill={copyPrefill}
        onCopyComplete={(toDate) => {
          if (toDate === selectedDate) reloadFood();
        }}
      />

      <HouseholdLogView
        open={householdOpen}
        onClose={() => setHouseholdOpen(false)}
        currentDate={selectedDate}
        onCopyMeal={(copyData) => {
          // Straight into the copy dialog, already filled in.
          setHouseholdOpen(false);
          setCopyPrefill(copyData || null);
          setCopyOpen(true);
        }}
      />
    </Page>
  );
};

export default Today;
