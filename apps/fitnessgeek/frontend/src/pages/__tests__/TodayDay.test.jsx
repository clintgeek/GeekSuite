/**
 * Today shows one day (DOCS/ONE_APP_PLAN.md §1): today unless a link says
 * otherwise, with previous, next and a way back.
 *
 *   - `?date=…&meal=…` opens that day and brings that meal into view;
 *     `/food-log?…` redirects here with its query; `?add=` opens the sheet;
 *   - another day reads that day's food, says so in words that never say
 *     "today", and drops today's check-ins; the medication tick stays for
 *     yesterday and goes on any older day;
 *   - "today" follows the clock (a PWA resumed next morning, B3), but a day
 *     chosen on purpose stays;
 *   - a slow answer for a day no longer on screen is dropped (B19);
 *   - from md up the add box is on the page: no button, the box's meal
 *     follows the clock, and a backfilled day is named above it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { GeekToastProvider } from '@geeksuite/ui';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { foodLog, setViewport } from './todayHarness.js';

const TODAY = '2026-10-16'; // a Friday
const YESTERDAY = '2026-10-15';
const BY_DAY = {
  [TODAY]: [foodLog('t1', 'Greek yogurt', 'breakfast', 190)],
  [YESTERDAY]: [foodLog('y1', 'Leftover pizza', 'dinner', 600)],
};
let todayValue = TODAY;

vi.mock('../../services/fitnessGeekService.js', () => ({
  fitnessGeekService: {
    formatDate: (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
    getDailySummary: vi.fn(),
    getGarminDaily: vi.fn(() => Promise.resolve(null)),
    getLogsForDate: vi.fn(),
    deleteFoodLog: vi.fn(),
  },
}));
vi.mock('../../services/goalsService.js', () => ({
  goalsService: { getDerivedMacros: vi.fn(() => Promise.resolve({ data: { today: { target_calories: 2000 } } })) },
}));
vi.mock('../../services/weightService.js', () => ({
  weightService: { getWeightStats: vi.fn(() => Promise.resolve(null)), getWeightLogs: vi.fn(() => Promise.resolve({ data: [] })) },
}));
vi.mock('../../services/bpService.js', () => ({ bpService: { getBPLogs: vi.fn(() => Promise.resolve({ data: [] })) } }));
vi.mock('../../services/streakService.js', () => ({ streakService: { getLoginStreak: vi.fn(() => Promise.resolve(null)) } }));
vi.mock('../../services/settingsService.js', () => ({ settingsService: { getSettings: vi.fn(() => Promise.resolve({ data: {} })) } }));
vi.mock('../../services/bodyCompService.js', () => ({ bodyCompService: { getSummary: vi.fn(() => Promise.resolve(null)) } }));
vi.mock('../../services/medsService.js', () => ({
  medsService: {
    list: vi.fn(() => Promise.resolve([{ id: 'm1', display_name: 'Lisinopril', times_of_day: ['morning'] }])),
    getLogsByDate: vi.fn(() => Promise.resolve([])),
    log: vi.fn(),
  },
}));
const loggingFor = [];
vi.mock('../../hooks/useFoodLogging.js', () => ({
  useFoodLogging: ({ date }) => {
    loggingFor.push(date);
    return { logItems: vi.fn(), undoLogs: vi.fn(), describeMeal: vi.fn(), adjustLogCalories: vi.fn(), createFood: vi.fn() };
  },
}));
vi.mock('../../hooks/useToday.js', () => ({ useToday: () => todayValue, default: () => todayValue }));
vi.mock('../../components/Dashboard/AIInsightsCard.jsx', () => ({ default: () => <div data-testid="insights" /> }));
vi.mock('../../components/MyFoods/FoodEditDialog.jsx', () => ({ default: () => null }));
// The add sheet and the add box, reduced to what the page hands them.
vi.mock('../../components/FoodLog/AddFoodDialog.jsx', () => ({
  default: ({ open, mealType, date, onClose }) => (open ? (
    <div role="dialog" aria-label="Add">
      <span data-testid="sheet-meal">{mealType}</span>
      <span data-testid="sheet-date">{date}</span>
      <button type="button" onClick={() => onClose({ mealType })}>Done</button>
    </div>
  ) : null),
}));
vi.mock('../../components/FoodSearch', () => ({
  FoodComposer: ({ mealType, date, mode, onClose }) => (
    <div data-testid="composer">
      <span data-testid="box-meal">{mealType}</span>
      <span data-testid="box-date">{date}</span>
      <span data-testid="box-mode">{mode}</span>
      <button type="button" onClick={() => onClose({ mealType })}>finish-log</button>
    </div>
  ),
}));

const { fitnessGeekService } = await import('../../services/fitnessGeekService.js');
const { medsService } = await import('../../services/medsService.js');
const { goalsService } = await import('../../services/goalsService.js');
const { settingsService } = await import('../../services/settingsService.js');
const { default: Today } = await import('../Today.jsx');
const { default: RedirectWithQuery } = await import('../../components/Layout/RedirectWithQuery.jsx');

function BackButton() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>Browser back</button>;
}

const page = (url = '/dashboard', history = null) => (
  <GeekToastProvider>
    <MemoryRouter initialEntries={history || [url]} initialIndex={history ? history.length - 1 : 0}>
      <Link to="/dashboard">Today tab</Link>
      <BackButton />
      <Routes>
        <Route path="/dashboard" element={<Today />} />
        <Route path="/food-log" element={<RedirectWithQuery to="/dashboard" />} />
      </Routes>
    </MemoryRouter>
  </GeekToastProvider>
);
const renderPage = (url) => render(page(url));
const title = () => screen.getByTestId('day-header-title').textContent;
const clickNav = async (name) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };

let scrolled;
let originalScroll;
let raf;

beforeEach(() => {
  todayValue = TODAY;
  loggingFor.length = 0;
  setViewport(false);
  try { window.localStorage.clear(); } catch { /* jsdom */ }
  fitnessGeekService.getLogsForDate.mockImplementation((day) => Promise.resolve(BY_DAY[day] || []));
  fitnessGeekService.getDailySummary.mockImplementation((day) => Promise.resolve({
    data: { totals: { calories: (BY_DAY[day] || []).reduce((n, l) => n + l.nutrition.calories_per_serving, 0) }, meals: {} },
  }));
  scrolled = [];
  originalScroll = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = function record() { scrolled.push(this.id); };
  raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => { cb(0); return 1; });
});
afterEach(() => {
  Element.prototype.scrollIntoView = originalScroll;
  raf.mockRestore();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe('today, by default', () => {
  it('greets, names the day in full, and reads and writes today', async () => {
    renderPage();
    expect(await screen.findByText('Greek yogurt')).toBeInTheDocument();
    expect(title()).toMatch(/^(Hello|Good (morning|afternoon|evening))$/);
    expect(screen.getByTestId('day-header-date')).toHaveTextContent('Friday, October 16');
    expect(screen.queryByTestId('back-to-today')).toBeNull();
    expect(fitnessGeekService.getLogsForDate).toHaveBeenCalledWith(TODAY);
    expect(loggingFor[loggingFor.length - 1]).toBe(TODAY);
  });
});

describe('a link to a day and a meal', () => {
  it('opens on the linked day and scrolls to the linked meal, once its rows are in', async () => {
    renderPage(`/dashboard?date=${YESTERDAY}&meal=dinner`);
    expect(await screen.findByText('Leftover pizza')).toBeInTheDocument();
    expect(fitnessGeekService.getLogsForDate).toHaveBeenCalledWith(YESTERDAY);
    expect(fitnessGeekService.getLogsForDate).not.toHaveBeenCalledWith(TODAY);
    expect(title()).toBe('Yesterday');
    await waitFor(() => expect(scrolled).toEqual(['meal-card-dinner']));
  });

  it('/food-log?date=…&meal=… still lands: it redirects here with its query', async () => {
    renderPage(`/food-log?date=${YESTERDAY}&meal=dinner`);
    expect(await screen.findByText('Leftover pizza')).toBeInTheDocument();
    expect(title()).toBe('Yesterday');
    await waitFor(() => expect(scrolled).toEqual(['meal-card-dinner']));
  });

  it('ignores a malformed date and an unknown meal', async () => {
    renderPage('/dashboard?date=tomorrow&meal=brunch');
    expect(await screen.findByText('Greek yogurt')).toBeInTheDocument();
    expect(fitnessGeekService.getLogsForDate).toHaveBeenCalledWith(TODAY);
    expect(scrolled).toEqual([]);
  });

  it.each([['1', /^(breakfast|lunch|dinner|snack)$/], ['lunch', /^lunch$/]])('?add=%s opens the add sheet', async (add, meal) => {
    renderPage(`/dashboard?add=${add}`);
    expect(await screen.findByTestId('sheet-meal')).toHaveTextContent(meal);
    expect(screen.getByTestId('sheet-date')).toHaveTextContent(TODAY);
  });

  it('no ?add, no sheet', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    expect(screen.queryByRole('dialog', { name: 'Add' })).toBeNull();
  });
});

describe('another day', () => {
  it('Previous reads and writes that day, and says so in words that never say "today"', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    await clickNav('Previous day');
    expect(await screen.findByText('Leftover pizza')).toBeInTheDocument();
    expect(screen.queryByText('Greek yogurt')).toBeNull();
    expect(title()).toBe('Yesterday');
    expect(screen.getByTestId('day-header-date')).toHaveTextContent('Thursday, October 15');
    expect(loggingFor[loggingFor.length - 1]).toBe(YESTERDAY);
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You had 600 calories');
    // The ring says the same number as the sentence, not what was left over.
    expect(screen.getByTestId('plate-number')).toHaveTextContent(/^600$/);
    expect(screen.getByTestId('home-hero').textContent).not.toMatch(/meals? logged/);
    expect(screen.getByRole('heading', { name: 'Calories for this day' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Meals' })).toBeInTheDocument();
    expect(screen.getByTestId('home-hero').textContent).not.toMatch(/today/i);
  });

  it('drops what is about today only: the check-ins; the numbers and notes stay', async () => {
    renderPage();
    expect(await screen.findByTestId('today-strip')).toBeInTheDocument();
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    expect(screen.queryByTestId('today-strip')).toBeNull();
    expect(screen.getByTestId('your-numbers')).toBeInTheDocument();
    expect(screen.getByTestId('insights')).toBeInTheDocument();
  });

  it('the medication tick is on today and yesterday, written for the day on screen, and on no older day', async () => {
    renderPage();
    expect(await screen.findByRole('checkbox', { name: 'Morning medication: Lisinopril' })).toBeInTheDocument();
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    const box = await screen.findByRole('checkbox', { name: 'Morning medication: Lisinopril' });
    expect(medsService.getLogsByDate).toHaveBeenLastCalledWith(YESTERDAY);
    await act(async () => { fireEvent.click(box); });
    expect(medsService.log).toHaveBeenCalledWith('m1', { date: YESTERDAY, time_of_day: 'morning', taken: true });
    const reads = medsService.getLogsByDate.mock.calls.length;
    await clickNav('Previous day');
    await waitFor(() => expect(screen.queryByText('Leftover pizza')).toBeNull());
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.body.textContent).not.toMatch(/medication/i);
    expect(medsService.getLogsByDate.mock.calls.length).toBe(reads);
  });

  it('the target editor names the day on screen, and the activity line is for today only', async () => {
    renderPage();
    fireEvent.click(await screen.findByTestId('macros-details-toggle'));
    expect(await screen.findByLabelText('Change today’s target')).toBeInTheDocument();
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    expect(screen.getByTestId('macro-strip')).toBeInTheDocument();
    expect(screen.getByLabelText('Change this day’s target')).toBeInTheDocument();
    expect(screen.queryByTestId('activity-allowance')).toBeNull();
  });

  it('"Today" comes back, and Next goes on', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    const back = screen.getByTestId('back-to-today');
    expect(back).toHaveAccessibleName('Back to today');
    await act(async () => { fireEvent.click(back); });
    expect(await screen.findByText('Greek yogurt')).toBeInTheDocument();
    expect(title()).toMatch(/^(Hello|Good )/);

    await clickNav('Next day');
    await waitFor(() => expect(title()).toBe('Tomorrow'));
    expect(fitnessGeekService.getLogsForDate).toHaveBeenLastCalledWith('2026-10-17');
    expect(await screen.findByTestId('calories-sentence')).toHaveTextContent('You have 2,000 calories left');
  });

  it('two steps back names the date in words', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    await clickNav('Previous day');
    await clickNav('Previous day');
    await waitFor(() => expect(title()).toBe('Wednesday, October 14'));
    expect(screen.queryByTestId('day-header-date')).toBeNull();
  });

  it('tapping the Today tab from another day comes back to today', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    await act(async () => { fireEvent.click(screen.getByRole('link', { name: 'Today tab' })); });
    expect(await screen.findByText('Greek yogurt')).toBeInTheDocument();
    expect(title()).toMatch(/^(Hello|Good )/);
  });

  it('Back does not move the day: it is how an open sheet closes', async () => {
    render(page(null, ['/dashboard', '/dashboard?from=sheet']));
    await screen.findByText('Greek yogurt');
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    await clickNav('Browser back');
    await act(async () => {});
    expect(title()).toBe('Yesterday');
    expect(screen.getByText('Leftover pizza')).toBeInTheDocument();
  });

  it('"What did you eat?" adds to the day on screen, on its meal', async () => {
    renderPage(`/dashboard?date=${YESTERDAY}&meal=dinner`);
    await screen.findByText('Leftover pizza');
    await act(async () => { fireEvent.click(screen.getByTestId('what-did-you-eat')); });
    expect(await screen.findByTestId('sheet-date')).toHaveTextContent(YESTERDAY);
    expect(screen.getByTestId('sheet-meal')).toHaveTextContent('dinner');
  });

  it('a meal\'s Add on another day adds to that day', async () => {
    renderPage(`/dashboard?date=${YESTERDAY}`);
    await screen.findByText('Leftover pizza');
    await clickNav('Add to lunch');
    expect(await screen.findByTestId('sheet-date')).toHaveTextContent(YESTERDAY);
    expect(screen.getByTestId('sheet-meal')).toHaveTextContent('lunch');
  });
});

describe('the target is the day\'s own', () => {
  // Monday-first: Thursday 2,000, Friday 2,600, Saturday 2,300.
  const WEEK = [2000, 2000, 2000, 2000, 2600, 2300, 2000];
  const slot = (dayIndex) => ({ dayIndex, base_calories: WEEK[dayIndex], activity_add_kcal: 0, target_calories: WEEK[dayIndex], protein_g: 150 + dayIndex, fat_g: 70, carbs_g: 200 });
  const planRead = (todayIndex) => ({
    todayIndex, calories: { daily: 2100, weekly_schedule: WEEK }, fixed: { protein_g: 150, fat_g: 70 }, rules: {}, today: slot(todayIndex), weekly: WEEK.map((_, i) => slot(i)),
  });
  const realTZ = process.env.TZ;
  beforeEach(() => { process.env.TZ = 'America/Chicago'; });
  afterEach(() => {
    process.env.TZ = realTZ;
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve({ data: { today: { target_calories: 2000 } } }));
  });

  it('Monday looking back at Friday measures Friday against Friday\'s number', async () => {
    todayValue = '2026-10-19'; // Monday
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead(0)));
    renderPage('/dashboard?date=2026-10-16');
    await screen.findByText('Greek yogurt'); // 190 eaten
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You had 190 calories');
    expect(screen.getByTestId('home-hero')).toHaveTextContent('Your target is 2,600');
    expect(screen.getByTestId('home-hero').textContent).not.toMatch(/left|current plan/i);
    expect(screen.getByTestId('target-link')).toHaveTextContent('2,600');
    fireEvent.click(screen.getByTestId('macros-details-toggle'));
    expect(await screen.findByTestId('macro-strip')).toHaveTextContent('of 154'); // Friday's protein
  });

  it('follows the arrows: Friday, Thursday, back to Friday, Saturday', async () => {
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead(4)));
    renderPage();
    await screen.findByText('Greek yogurt');
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You have 2,410 calories left today');
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You had 600 calories');
    await clickNav('Next day');
    await screen.findByText('Greek yogurt');
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You have 2,410 calories left today');
    await clickNav('Next day');
    await waitFor(() => expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You have 2,300 calories left'));
  });
});

describe('a day changed by hand', () => {
  const WEEK = [2000, 2000, 2000, 2000, 2300, 2300, 2000];
  const cell = (dayIndex, cal, date) => ({ dayIndex, base_calories: cal, activity_add_kcal: 0, target_calories: cal, protein_g: 150, fat_g: 70, carbs_g: 200, ...(date ? { date } : {}) });
  const planRead = (day_overrides, todayIndex = 4, today = null) => ({
    todayIndex, calories: { daily: 2100 }, fixed: {}, rules: {}, today: today || cell(todayIndex, WEEK[todayIndex]), weekly: WEEK.map((c, i) => cell(i, c)), day_overrides,
  });
  afterEach(() => {
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve({ data: { today: { target_calories: 2000 } } }));
  });

  it('uses that number on that date only, and says it was changed', async () => {
    const own = cell(4, 2600, TODAY);
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead([own], 4, own)));
    renderPage();
    await screen.findByText('Greek yogurt');
    expect(screen.getByTestId('target-link')).toHaveTextContent('2,600');
    expect(screen.getByTestId('target-changed-note')).toHaveTextContent('You changed today’s target. Your plan says 2,300.');
    await clickNav('Previous day');
    await screen.findByText('Leftover pizza');
    expect(screen.getByTestId('target-link')).toHaveTextContent('2,000');
    expect(screen.queryByTestId('target-changed-note')).toBeNull();
  });

  it('the same weekday a week later is the plan\'s own again', async () => {
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead([cell(4, 2600, TODAY)])));
    renderPage('/dashboard?date=2026-10-23');
    expect(await screen.findByTestId('target-link')).toHaveTextContent('2,300');
    expect(screen.queryByTestId('target-changed-note')).toBeNull();
  });

  it('a past day keeps its own number, and is not said to be on the current plan', async () => {
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead([cell(3, 2500, YESTERDAY)])));
    renderPage(`/dashboard?date=${YESTERDAY}`);
    await screen.findByText('Leftover pizza');
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You had 600 calories');
    expect(screen.getByTestId('home-hero')).toHaveTextContent('Your target was 2,500');
    expect(screen.getByTestId('home-hero')).toHaveTextContent('You changed this day’s target. Your plan says 2,000.');
    expect(screen.getByTestId('home-hero').textContent).not.toMatch(/current plan|today/i);
    fireEvent.click(screen.getByTestId('macros-details-toggle'));
    expect(await screen.findByTestId('day-target-clear')).toHaveTextContent('Back to your plan’s number (2,000)');
  });

  it.each([[null], [undefined], [[]]])('no list of changed days (%s) is no changed days', async (list) => {
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead(list)));
    renderPage();
    await screen.findByText('Greek yogurt');
    expect(screen.getByTestId('target-link')).toHaveTextContent('2,300');
    expect(screen.queryByTestId('target-changed-note')).toBeNull();
  });

  it('a day too old for the gateway to keep has no editor', async () => {
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve(planRead([])));
    renderPage('/dashboard?date=2026-08-10');
    await screen.findByTestId('target-link');
    fireEvent.click(screen.getByTestId('macros-details-toggle'));
    await screen.findByTestId('calorie-plan-link');
    expect(screen.queryByTestId('day-target-editor')).toBeNull();
  });
});

describe('a removed plan', () => {
  it('is no plan: just keeping count, no target, no macro goals, no keto limit left over', async () => {
    const none = { base_calories: 0, activity_add_kcal: 0, target_calories: 0, protein_g: 0, fat_g: 0, carbs_g: 0 };
    goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve({
      todayIndex: 4, calories: { daily: null, weekly_schedule: [0, 0, 0, 0, 0, 0, 0] }, fixed: { protein_g: 0, fat_g: 0 }, rules: { protein_basis: 'goal_weight' },
      today: { dayIndex: 4, ...none }, weekly: Array.from({ length: 7 }, (_, dayIndex) => ({ dayIndex, ...none })),
    }));
    settingsService.getSettings.mockImplementation(() => Promise.resolve({ data: { nutrition_goal: { enabled: false, mode: 'keto', keto: { net_carb_limit_g: 25 }, daily_calorie_target: 2340 } } }));
    try {
      renderPage();
      await screen.findByText('Greek yogurt');
      const card = screen.getByTestId('home-hero');
      expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You’ve had 190 calories today');
      expect(card).toHaveTextContent('Just keeping count. There is no daily target.');
      expect(screen.getByRole('heading', { name: 'Eaten today' })).toBeInTheDocument();
      expect(screen.getByTestId('plate-number')).toHaveTextContent(/^190$/);
      expect(screen.queryByTestId('target-link')).toBeNull();
      fireEvent.click(screen.getByTestId('macros-details-toggle'));
      const strip = await screen.findByTestId('macro-strip');
      expect(strip).toHaveTextContent('Carbs');
      expect(strip.textContent).not.toMatch(/net carbs| of \d/i);
      expect(card.textContent).not.toMatch(/NaN|calories left|2,340/);
      // Nothing to change a day of: the way in is setting up a plan.
      expect(screen.queryByTestId('day-target-editor')).toBeNull();
      expect(screen.getByTestId('calorie-plan-link')).toHaveTextContent('Set up a plan');
      expect(screen.getByTestId('calorie-plan-link')).toHaveAttribute('href', '/calorie-wizard');
    } finally {
      goalsService.getDerivedMacros.mockImplementation(() => Promise.resolve({ data: { today: { target_calories: 2000 } } }));
      settingsService.getSettings.mockImplementation(() => Promise.resolve({ data: {} }));
    }
  });

  it('a plan with no number is not filled in from the summary\'s old target', async () => {
    goalsService.getDerivedMacros.mockImplementationOnce(() => Promise.resolve({ data: null }));
    fitnessGeekService.getDailySummary.mockImplementation(() => Promise.resolve({ data: { totals: { calories: 190 }, calorieGoal: 2340, meals: {} } }));
    renderPage();
    await screen.findByText('Greek yogurt');
    expect(screen.getByTestId('calories-sentence')).toHaveTextContent('You’ve had 190 calories today');
    expect(screen.queryByTestId('target-link')).toBeNull();
  });
});

describe('B3: the day on screen follows today', () => {
  it('moves to the new day when the app is resumed next morning', async () => {
    const view = renderPage();
    await screen.findByText('Greek yogurt');
    todayValue = '2026-10-17';
    view.rerender(page());
    await waitFor(() => expect(fitnessGeekService.getLogsForDate).toHaveBeenLastCalledWith('2026-10-17'));
    await waitFor(() => expect(screen.getByTestId('day-header-date')).toHaveTextContent('Saturday, October 17'));
    expect(title()).toMatch(/^(Hello|Good )/);
    expect(loggingFor[loggingFor.length - 1]).toBe('2026-10-17');
    // A new today asks Garmin about the new today.
    expect(fitnessGeekService.getGarminDaily).toHaveBeenLastCalledWith('2026-10-17');
  });

  it('leaves a day she chose on purpose alone', async () => {
    const view = renderPage('/dashboard?date=2026-10-14');
    await waitFor(() => expect(title()).toBe('Wednesday, October 14'));
    todayValue = '2026-10-17';
    view.rerender(page('/dashboard?date=2026-10-14'));
    await act(async () => {});
    expect(title()).toBe('Wednesday, October 14');
    expect(loggingFor[loggingFor.length - 1]).toBe('2026-10-14');
  });
});

describe('B19: only the newest read may write the page', () => {
  it('drops a late answer for a day that is no longer on screen', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    let answerYesterday;
    fitnessGeekService.getLogsForDate.mockImplementation((day) => (
      day === YESTERDAY ? new Promise((resolve) => { answerYesterday = resolve; }) : Promise.resolve(BY_DAY[day] || [])
    ));
    await clickNav('Previous day');
    await act(async () => { fireEvent.click(screen.getByTestId('back-to-today')); });
    expect(await screen.findByText('Greek yogurt')).toBeInTheDocument();
    await act(async () => { answerYesterday(BY_DAY[YESTERDAY]); });
    expect(screen.queryByText('Leftover pizza')).toBeNull();
    expect(screen.getByText('Greek yogurt')).toBeInTheDocument();
  });

  it('while a day has not answered, it is drawn as loading — never as the day before it', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    fitnessGeekService.getLogsForDate.mockImplementation(() => new Promise(() => {}));
    await clickNav('Previous day');
    expect(title()).toBe('Yesterday');
    expect(screen.queryByText('Greek yogurt')).toBeNull();
    expect(screen.queryByText('Nothing yet')).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});

describe('from md up: two columns, and the add box on the page', () => {
  const at = (hour) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 9, 16, hour, 0));
  };
  beforeEach(() => setViewport(true));

  it('the add box is on the page, so there is no "What did you eat?" button', async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    const box = screen.getByTestId('inline-add');
    expect(within(box).getByTestId('composer')).toBeInTheDocument();
    expect(within(box).getByTestId('box-mode')).toHaveTextContent('page');
    expect(within(box).getByTestId('box-date')).toHaveTextContent(TODAY);
    expect(screen.queryByTestId('what-did-you-eat')).toBeNull();
  });

  it('left: what is left, then the meals. Right: the box, check-ins, numbers, notes', async () => {
    renderPage();
    await screen.findByTestId('today-strip');
    const order = [
      screen.getByTestId('home-hero'),
      screen.getByTestId('meal-cards'),
      screen.getByTestId('inline-add'),
      screen.getByTestId('today-strip'),
      screen.getByTestId('your-numbers'),
      screen.getByTestId('insights'),
    ];
    for (let i = 1; i < order.length; i += 1) {
      expect(order[i - 1].compareDocumentPosition(order[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    // Two columns: the meals sit in the card's column, the box in the other.
    const leftColumn = screen.getByTestId('home-hero').parentElement;
    expect(leftColumn.contains(screen.getByTestId('meal-cards'))).toBe(true);
    expect(leftColumn.contains(screen.getByTestId('inline-add'))).toBe(false);
  });

  it("the box's meal follows the clock, not a hardcoded snack: breakfast before 10am", async () => {
    at(8);
    renderPage();
    expect(await screen.findByTestId('box-meal')).toHaveTextContent('breakfast');
  });

  it("the box's meal follows the clock: dinner in the evening", async () => {
    at(18);
    renderPage();
    expect(await screen.findByTestId('box-meal')).toHaveTextContent('dinner');
  });

  it('on yesterday, the box names the day the way the sheet does', async () => {
    at(19);
    renderPage(`/dashboard?date=${YESTERDAY}`);
    expect(await screen.findByTestId('inline-add-day')).toHaveTextContent('Add to Thursday’s dinner (yesterday)');
    expect(screen.getByTestId('box-date')).toHaveTextContent(YESTERDAY);
  });

  it('on today, the box adds no day line', async () => {
    renderPage();
    await screen.findByTestId('composer');
    expect(screen.queryByTestId('inline-add-day')).toBeNull();
    expect(within(screen.getByTestId('inline-add')).getByRole('heading', { name: 'What did you eat?' })).toBeInTheDocument();
  });

  it('a finished log on the page drops the keyboard and brings its meal into view', async () => {
    at(18);
    renderPage();
    await screen.findByTestId('composer');
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    expect(document.activeElement).toBe(input);
    fireEvent.click(screen.getByText('finish-log'));
    expect(scrolled).toEqual(['meal-card-dinner']);
    expect(document.activeElement).not.toBe(input);
    input.remove();
  });

  it("a meal's Add still opens the sheet, set to that meal", async () => {
    renderPage();
    await screen.findByText('Greek yogurt');
    await clickNav('Add to snacks');
    expect(await screen.findByTestId('sheet-meal')).toHaveTextContent('snack');
  });
});
