import React from 'react';
import { FactRow } from '../primitives';
import { ketoStatus } from '../../utils/ketoMath';

/**
 * NetCarbMeter — keto mode's net-carb line in Home's nutrition card.
 *
 * One fact row: **Net carbs** 12 g of 20 ……… 60%. Close to the cap says so
 * in words, in a plain tag (no warning colour). At the cap or past it there is
 * no tag, and past 100% no percent: "26 g of 20" says it, as the calories and
 * the other macros do (MacroStrip). All of it is worked out from the whole
 * grams on show, so the row can't disagree with itself.
 *
 * Props:
 *   consumed  — net carbs consumed today (number, default 0)
 *   limitG    — daily net-carb cap in grams (number, default 20)
 *   sx        — optional MUI sx override for the row
 */
const NetCarbMeter = ({ consumed = 0, limitG = 20, sx }) => {
  const eaten = Math.round(consumed);
  const used = limitG > 0 ? Math.round((eaten / limitG) * 100) : null;
  const pct = used === null ? '—' : used > 100 ? null : `${used}%`;
  return (
    <FactRow
      name="Net carbs"
      amount={`${eaten} g`}
      of={`of ${limitG}`}
      tag={ketoStatus(eaten, limitG) === 'approaching' ? 'Close to your limit' : null}
      percent={pct}
      sx={sx}
    />
  );
};

export default NetCarbMeter;
