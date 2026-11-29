/**
 * "My take": everything the person says about the game in one panel — the
 * stars (with what that rating means), Favourite, and how far along they are.
 *
 * 2026-11-29 (OVERNIGHT_2026-11-29): this replaced two panels, "My shelf" and
 * "My rating". The shelf row was a second "change shelf" button a screen below
 * the action bar's Shelf button; "Last played" was Playnite's activity date,
 * and Chef has that tracking off, so it only ever showed a stale day. The
 * written verdict still lives in Notes & review.
 *
 * `onSetState(gameId, patch)` saves favourite/progress (useSetGameState in
 * GameDetail); kept as a prop so the panel renders without Apollo.
 */
import React, { forwardRef, useEffect, useState } from 'react';
import { Box, Button, FormControlLabel, Slider, Switch, Typography } from '@mui/material';
import { useToast } from '@geeksuite/ui';
import StarRating from '../../components/StarRating';
import { useDebouncedCallback } from '../../hooks/useDebouncedCallback';
import { ratingMeaningLine } from '../../utils/tasteModel';
import Section from './Section';

const noopSave = () => Promise.resolve();

const RatingSection = forwardRef(function RatingSection({ game, onRate, onSetState = noopSave }, ref) {
  const me = game.me || {};
  const rating = me.rating;
  const rated = typeof rating === 'number' && rating > 0;
  const { notify } = useToast();
  // While a pointer is hovering a star, that preview wins; a keyboard commit
  // changes `rating` itself, so this falls straight back to it without a
  // separate focus-preview step.
  const [preview, setPreview] = useState(null);
  const shown = preview ?? (rated ? rating : null);
  const line = shown ? ratingMeaningLine(shown) : null;

  const [progress, setProgress] = useState(me.progress ?? 0);
  useEffect(() => setProgress(me.progress ?? 0), [me.progress]);
  const saveProgress = useDebouncedCallback((value) => {
    Promise.resolve(onSetState(game.id, { progress: value })).catch(() => notify('Progress did not save.', { tone: 'error' }));
  }, 600);

  const toggleFavorite = (checked) => {
    Promise.resolve(onSetState(game.id, { favorite: checked })).catch(() => notify('Could not update favourite.', { tone: 'error' }));
  };

  return (
    <Section
      title="My take"
      id="rating"
      action={
        rated ? (
          <Button onClick={() => onRate(game, null)} sx={{ color: 'text.secondary', minHeight: 44 }} aria-label="Clear rating">
            Clear
          </Button>
        ) : null
      }
    >
      <Box ref={ref} sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
        <Box sx={{ width: 220, maxWidth: '70%' }}>
          <StarRating value={rating} label={game.title} variant="hero" allowClear onChange={(n) => onRate(game, n)} onPreview={setPreview} />
        </Box>
        <Typography aria-live="polite" sx={{ fontSize: '0.8125rem', color: 'text.secondary', minHeight: '1.5em', lineHeight: 1.4 }}>
          {line || (rated ? `${rating} of 5` : 'Not rated')}
        </Typography>
      </Box>

      <FormControlLabel
        labelPlacement="start"
        control={<Switch checked={Boolean(me.favorite)} onChange={(e) => toggleFavorite(e.target.checked)} />}
        label="Favourite"
        sx={{
          m: 0,
          mt: 1,
          width: '100%',
          minHeight: 44,
          justifyContent: 'space-between',
          '& .MuiFormControlLabel-label': { fontSize: '0.875rem', color: 'text.secondary' },
        }}
      />

      <Box sx={{ mt: 0.5 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Typography id={`progress-${game.id}`} sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>
            Progress
          </Typography>
          <Typography sx={{ fontSize: '0.875rem', fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{Math.round(progress)}%</Typography>
        </Box>
        <Slider
          value={progress}
          min={0}
          max={100}
          step={5}
          aria-labelledby={`progress-${game.id}`}
          getAriaValueText={(v) => `${v} percent`}
          onChange={(_e, v) => {
            setProgress(v);
            saveProgress(v);
          }}
          sx={{ py: '20px', mb: -1, '& .MuiSlider-rail': { opacity: 0.35 }, color: 'primary.main' }}
        />
      </Box>
    </Section>
  );
});

export default RatingSection;
