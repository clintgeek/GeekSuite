import { Box, Typography } from "@mui/material";

/**
 * Three numbers, the day's egg rate first (overnight pass 2026-11-29). There
 * used to be five: "Groups" (a count of folders nobody needs on the front
 * page; the Groups tab has it) and "Hatches · recent", which was in fact
 * every hatch ever logged. Both are on their own pages. On a phone the three
 * sit in one row instead of a five-cell grid that took a third of the screen.
 */
const entries = [
  { key: "avgDailyEggs", label: "Eggs / day", unit: "14d avg" },
  { key: "layingHensCount", label: "Laying hens" },
  { key: "birdsCount", label: "Birds", unit: "active" }
];

const SummaryCards = ({ stats }) => {
  const data = stats || {};

  return (
    <Box
      sx={{
        display: "flex",
        borderTop: (theme) => `1px solid ${ theme.palette.divider }`,
        borderBottom: (theme) => `1px solid ${ theme.palette.divider }`
      }}
    >
      {entries.map(({ key, label, unit }, i) => (
        <Box
          key={key}
          sx={{
            flex: "1 1 0",
            minWidth: 0,
            py: 1.75,
            pr: { xs: 1, md: 3 },
            borderRight: (theme) => (i < entries.length - 1 ? `1px solid ${ theme.palette.divider }` : "none"),
            pl: i === 0 ? 0 : { xs: 1.5, md: 3 }
          }}
        >
          <Typography
            variant="body2"
            // 12px is the suite's readable floor (MOBILE_UI_PLAN.md §2); this
            // eyebrow used to sit at 11px.
            sx={{ color: "text.muted", fontSize: "0.75rem", letterSpacing: 0.5, textTransform: "uppercase", mb: 0.25 }}
          >
            {label}
          </Typography>
          <Box sx={{ display: "flex", alignItems: "baseline", flexWrap: "wrap", columnGap: 0.75 }}>
            <Typography
              component="span"
              sx={{
                fontFamily: '"DM Serif Display", Georgia, serif',
                fontSize: "1.75rem",
                fontWeight: 400,
                lineHeight: 1,
                color: "text.primary"
              }}
            >
              {data[key] ?? "—"}
            </Typography>
            {unit && data[key] != null && (
              <Typography component="span" variant="body2" sx={{ color: "text.muted" }}>
                {unit}
              </Typography>
            )}
          </Box>
        </Box>
      ))}
    </Box>
  );
};

export default SummaryCards;
