import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { lightTheme } from '../../testUtils';
import CanonCard from '../../../components/play/CanonCard';

const record = {
  type: 'canon_answer',
  entities: [{
    kind: 'character', name: 'Mira Vane', status: 'alive', locationName: 'The Weighing-House',
    knows: [{ text: 'The salt in the third cart burns green.', via: 'witnessed', turn: 9 }],
  }],
  facts: [
    { text: 'Mira Vane runs the salt weighing-house.', source: 'narrator', turn: 3 },
    { text: 'The east gate is closed after the third bell.', source: 'setup', turn: null },
  ],
  threads: [],
  note: 'Anything not listed here has not been established in canon.',
};

function renderCard(canon) {
  return render(
    <ThemeProvider theme={lightTheme}>
      <CanonCard canon={canon} />
    </ThemeProvider>
  );
}

// Overnight 2026-11-29: presentation only. The engine's payload is the same;
// the summary reads first and the record behind it is one tap away.
describe('CanonCard', () => {
  it('with a summary, reads the summary first and folds the record behind one tap', () => {
    renderCard({ ...record, summary: 'Mira Vane runs the weighing-house and owes the Ferrier house money.' });
    expect(screen.getByText(/owes the Ferrier house money/)).toBeVisible();
    // The entity line stays: it is short and it is the answer's subject.
    expect(screen.getByText('Mira Vane')).toBeVisible();

    const toggle = screen.getByRole('button', { name: /the record behind this \(3\)/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByText('Mira Vane runs the salt weighing-house.')).not.toBeVisible();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Mira Vane runs the salt weighing-house.')).toBeVisible();
    // Seals speak in words: "turn 3", never "T3".
    expect(screen.getByText(/narrator · turn 3/i)).toBeInTheDocument();
    expect(screen.queryByText(/· T\d/)).not.toBeInTheDocument();
  });

  it('with no summary, the record is the answer and shows open with no toggle', () => {
    renderCard(record);
    expect(screen.queryByRole('button', { name: /record behind this/i })).not.toBeInTheDocument();
    expect(screen.getByText('Mira Vane runs the salt weighing-house.')).toBeVisible();
    expect(screen.getByText(/witnessed · turn 9/)).toBeVisible();
  });

  it('drops the engine word "Canon" from the heading', () => {
    renderCard(record);
    expect(screen.getByText('From the Record')).toBeInTheDocument();
    expect(screen.queryByText(/^canon$/i)).not.toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'From the record' })).toBeInTheDocument();
  });
});
