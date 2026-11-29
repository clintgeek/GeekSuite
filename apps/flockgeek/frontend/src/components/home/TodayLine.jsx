/**
 * TodayLine — Home's answer to "did someone already collect today?"
 * (UX review 2026-11-18, FlockGeek 2), and since 2026-11-29 the place the
 * day's eggs are logged in ONE tap.
 *
 * Not logged yet: "How many eggs from North Coop?" over a row of big count
 * buttons built around the usual count at that pen. A tap on a count logs it
 * (today, that pen, the days since the last harvest there) and the toast
 * offers Undo. "Other" opens the full harvest sheet on a phone, or goes to
 * the Egg log at `md`+, for any other count, another pen, a note or a
 * different number of days.
 *
 * The counts only show when the pen is settled: the pen last logged on this
 * device, the only pen there is, or no pens at all. With two or more pens and
 * nothing remembered, the app does not guess; the line offers "Log eggs"
 * (the sheet, where the pen is chosen) and the next morning is one tap.
 *
 * Logged: "Today: 9 eggs · North Coop" with a way to the Egg log.
 */
import { Box, Button, Typography } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";
import CheckIcon from "@mui/icons-material/CheckCircleOutline";
import useQuickLog, { eggsText } from "../../hooks/useQuickLog";
import { defaultPen } from "../../utils/harvestDefaults";
import { formatDay } from "../../utils/formatDate";

const SERIF = '"DM Serif Display", Georgia, serif';

const countSx = {
  flex: "1 1 0",
  minWidth: 44,
  height: 56,
  px: 0,
  fontFamily: SERIF,
  fontWeight: 400,
  fontSize: "1.5rem",
  lineHeight: 1,
  color: "text.primary",
  borderColor: "divider",
  bgcolor: "background.default",
};

/** The one-tap count row. Mounted only while today is not logged. */
const QuickCounts = ({ locationId, penName, otherAction, onLogged }) => {
  const { counts, days, last, ready, saving, log } = useQuickLog({ locationId, penName });
  const disabled = !ready || saving;

  return (
    <Box sx={{ width: "100%" }}>
      <Typography id="today-counts-label" variant="body1" sx={{ fontWeight: 600, mb: days > 1 ? 0.25 : 1 }}>
        How many eggs{penName ? ` from ${penName}` : " today"}?
      </Typography>
      {days > 1 && (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          Counts as {days} days, since the last harvest{last?.date ? ` on ${formatDay(last.date)}` : ""}.
        </Typography>
      )}
      <Box role="group" aria-labelledby="today-counts-label" aria-busy={saving || undefined}
        sx={{ display: "flex", gap: 1, width: "100%" }}>
        {counts.slice(0, 5).map((n) => (
          <Button key={n} variant="outlined" disabled={disabled}
            aria-label={`Log ${eggsText(n)}`}
            onClick={async () => { if (await log(n)) onLogged?.(); }}
            sx={countSx}>
            {n}
          </Button>
        ))}
        <Button variant="text" {...otherAction}
          sx={{ flex: "1.3 1 0", minWidth: 56, height: 56, px: 0.5, fontWeight: 600 }}>
          Other
        </Button>
      </Box>
    </Box>
  );
};

const TodayLine = ({
  today,
  locations = [],
  locationsReady = true,
  locationName = () => null,
  onLog,
  isMobile,
  lineRef,
}) => {
  if (!today) return null;
  const pens = today.locationIds.map(locationName).filter(Boolean);
  const logAction = isMobile
    ? { onClick: onLog }
    : { component: RouterLink, to: "/egg-log" };

  const pen = locationsReady ? defaultPen(locations) : "";
  // No pens at all is settled too: the harvest is logged with no pen, as the
  // sheet does.
  const penSettled = locationsReady && (pen !== "" || locations.length === 0);
  const penName = pen ? locations.find((l) => l.id === pen)?.name ?? null : null;
  // The pressed count goes away when the line flips to "logged"; focus stays
  // on the line, which now says what was logged.
  const focusLine = () => lineRef?.current?.focus({ preventScroll: true });

  return (
    <Box
      data-testid="home-today"
      // Focus lands here after a log from the line or the sheet it opened:
      // the button that started it is gone by then.
      ref={lineRef}
      tabIndex={-1}
      sx={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        columnGap: 2,
        rowGap: 0.5,
        py: today.logged || !penSettled ? 1 : 2,
        px: 2,
        mb: 4,
        maxWidth: 520,
        borderLeft: (theme) => `3px solid ${today.logged ? theme.palette.success.main : theme.palette.primary.main}`,
        bgcolor: "background.paper",
      }}
    >
      {today.logged ? (
        <>
        <Typography variant="body1" sx={{ display: "flex", alignItems: "center", gap: 1, minHeight: 44 }}>
          <CheckIcon fontSize="small" sx={{ color: "success.main" }} aria-hidden="true" />
          <span>
            <Box component="strong" sx={{ fontWeight: 600 }}>Today:</Box>{" "}
            {eggsText(today.eggs)}
            {pens.length ? ` · ${pens.join(", ")}` : ""}
          </span>
        </Typography>
        {/* The way to today's records — and, on the phone, the one focusable
            thing in the scrolling frame once the FAB has left it (axe
            scrollable-region-focusable). */}
        <Button component={RouterLink} to="/egg-log" variant="text" sx={{ minHeight: 44, fontWeight: 600 }}>
          Egg log
        </Button>
        </>
      ) : penSettled ? (
        <QuickCounts
          locationId={pen}
          penName={penName}
          otherAction={logAction}
          onLogged={focusLine}
        />
      ) : (
        <>
          <Typography variant="body1" sx={{ minHeight: 44, display: "flex", alignItems: "center" }}>
            <Box component="strong" sx={{ fontWeight: 600, mr: 0.5 }}>Today:</Box> not logged yet
          </Typography>
          <Button variant="text" sx={{ minHeight: 44, fontWeight: 600 }} {...logAction}>
            Log eggs
          </Button>
        </>
      )}
    </Box>
  );
};

export default TodayLine;
