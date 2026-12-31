/**
 * A macro past its number is not told off: "Fat 99 g of 78" is the whole of
 * it. No "over" tag, no percent above 100, the bar simply full in the colour
 * it always has.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createFitnessTheme } from '../../../theme/theme.jsx';
import MacroStrip from '../MacroStrip.jsx';

const renderStrip = (props) => render(
  <ThemeProvider theme={createFitnessTheme('light')}>
    <MacroStrip protein={{ current: 96, goal: 156 }} carbs={{ current: 120, goal: 200 }} fat={{ current: 99, goal: 78 }} {...props} />
  </ThemeProvider>
);

// The row whose bold name is `name` (FactRow: <b>name</b> amount of … percent).
const rowOf = (name) => screen.getByText(name, { selector: 'b' }).closest('div');

describe('MacroStrip past a target', () => {
  it('says the grams and the target, and nothing more', () => {
    renderStrip({ calories: { current: 2500, goal: 2340 } });
    const fat = rowOf('Fat');
    expect(fat.textContent).toBe('Fat 99 g of 78');
    expect(rowOf('Eaten').textContent).toBe('Eaten 2,500 cal');
    expect(document.body.textContent).not.toMatch(/over|127|107/i);
    // The bar still names the real numbers for a screen reader.
    expect(screen.getByRole('img', { name: 'Fat: 99 of 78 g' })).toBeInTheDocument();
  });

  it('under target keeps its percent', () => {
    renderStrip();
    const protein = rowOf('Protein');
    expect(protein).toHaveTextContent('Protein 96 g of 156');
    expect(protein).toHaveTextContent(/62%$/);
  });
});

describe('MacroStrip rows', () => {
  it('heads the column "% of daily target" and leads with Eaten when given calories', () => {
    renderStrip({ calories: { current: 1680, goal: 2340 } });
    expect(screen.getByText('% of daily target')).toBeInTheDocument();
    const names = screen.getAllByText(/^(Eaten|Protein|Carbs|Fat)$/, { selector: 'b' }).map((b) => b.textContent);
    expect(names).toEqual(['Eaten', 'Protein', 'Carbs', 'Fat']);
    expect(rowOf('Eaten')).toHaveTextContent(/Eaten 1,680 cal.*72%$/);
  });

  it('keto: fat, protein, then net carbs against the cap, in words when close', () => {
    renderStrip({ mode: 'keto', netCarbsConsumed: 16, netCarbLimit: 20 });
    const names = screen.getAllByText(/^(Protein|Carbs|Fat|Net carbs)$/, { selector: 'b' }).map((b) => b.textContent);
    expect(names).toEqual(['Fat', 'Protein', 'Net carbs']);
    expect(rowOf('Net carbs')).toHaveTextContent(/Net carbs 16 g of 20.*Close to your limit.*80%$/);
  });

  it('keto: past the cap says "Past your limit", with no percent over 100', () => {
    renderStrip({ mode: 'keto', netCarbsConsumed: 73, netCarbLimit: 20 });
    expect(rowOf('Net carbs').textContent).toBe('Net carbs 73 g of 20Past your limit');
  });
});
