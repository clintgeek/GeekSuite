/** The title a range of days gets: "This week" / "Last 14 days" / "Last 30 days". */
export function rangeTitleOf(days) {
  const n = Number(days);
  if (n === 7) return 'This week';
  return `Last ${n} days`;
}
