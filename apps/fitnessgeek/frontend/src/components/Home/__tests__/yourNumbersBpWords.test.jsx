/** The Blood pressure tile speaks the page's words, not the medical stage name. */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import YourNumbers from '../YourNumbers.jsx';

const tile = (systolic, diastolic) => render(
  <MemoryRouter>
    <YourNumbers
      today="2026-10-17"
      stats={{ weight: {}, bloodPressure: { systolic, diastolic }, steps: { value: null }, streak: null }}
      checkIns={{ weights: [], bloodPressures: [{ systolic, diastolic, log_date: '2026-10-17T00:00:00.000Z' }] }}
    />
  </MemoryRouter>,
);

describe('YourNumbers, blood pressure', () => {
  it.each([[134, 82, 'High (stage 1)'], [126, 76, 'A little high'], [190, 125, 'Very high (crisis)']])('%i/%i reads "%s"', (s, d, words) => {
    tile(s, d);
    expect(screen.getByText(words)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Stage 1|Elevated|Crisis/);
  });
});
