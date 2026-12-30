import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import { prepareLabelPhoto } from '../../utils/labelPhoto.js';
import { readLabel, saveLabelFood } from '../../services/labelService.js';
import { errorMessage } from '../../utils/errorMessage.js';
import LabelForm from './LabelForm.jsx';

/**
 * One photographed label, from the photo to a logged food:
 * reading it → checking the numbers → saved and logged. Nothing is saved
 * until the person presses "Add it".
 *
 * Mount it with a new `key` for each photo.
 *
 * @param {File} props.photo
 * @param {string} props.barcode the code that found nothing; saved with the food
 * @param {{name, brand}} [props.hint] what the barcode did say, when it was
 *   found without its calories (a label rarely shows the product's name)
 * @param {(food, how: {servings: number, exact?: boolean}) => Promise<boolean>} props.onLog
 *   logs it and closes up; false when the log didn't land
 * @param {() => void} props.onRetake open the camera again
 * @param {() => void} props.onCancel back to where the photo was asked for
 */
const LabelFlow = ({ photo, barcode, hint, onLog, onRetake, onCancel }) => {
  // { stage: 'reading' } | { stage: 'form', food, warnings } | { stage: 'problem', message, samePhoto }
  const [step, setStep] = useState({ stage: 'reading' });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [taken, setTaken] = useState(null);
  // Saved once. If only the logging fails, trying again must not save a second.
  const [saved, setSaved] = useState(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  useEffect(() => {
    const control = new AbortController();
    const show = (next) => { if (!control.signal.aborted) setStep(next); };
    (async () => {
      try {
        const small = await prepareLabelPhoto(photo);
        if (control.signal.aborted) return;
        const result = await readLabel(small, { barcode, signal: control.signal });
        if (result.status === 'read') show({ stage: 'form', food: result.food, warnings: result.warnings });
        // The photo was the trouble (take another), or the reader was (send it again).
        else show({ stage: 'problem', message: result.message, samePhoto: result.status === 'failed' });
      } catch (err) {
        show({
          stage: 'problem',
          message: err?.plain || errorMessage(err, 'Couldn’t read that label. Try again.'),
          samePhoto: !err?.plain,
        });
      }
    })();
    // Leaving, by Cancel or by closing the scanner, drops the request.
    return () => control.abort();
  }, [photo, barcode, attempt]);

  const log = useCallback(async (food, how, failed) => {
    const logged = await onLog(food, how);
    if (!logged && alive.current) setProblem(failed);
  }, [onLog]);

  const whileBusy = async (work) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (err) {
      if (alive.current) setProblem(errorMessage(err, 'Couldn’t save that. Try again.'));
    } finally {
      if (alive.current) setBusy(false);
    }
  };

  const add = (payload, servings, { withoutBarcode }) => whileBusy(async () => {
    let food = saved;
    if (!food) {
      const answer = await saveLabelFood({ ...payload, ...(withoutBarcode ? {} : { barcode }) });
      // Closed while it was saving: the food is kept, but nothing is logged
      // behind the person's back.
      if (!alive.current) return;
      if (answer.taken) {
        setTaken(answer.taken);
        return;
      }
      food = answer.food;
      setSaved(food);
      setTaken(null);
    }
    await log(food, { servings, exact: true }, 'The food is saved, but it didn’t get added to your day. Try again.');
  });

  const logTaken = (servings) => whileBusy(() => log(taken.food, { servings }, 'Couldn’t add that. Try again.'));

  if (step.stage === 'reading') {
    return (
      <Box sx={{ p: 4, py: 12, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
        <CircularProgress size={40} aria-hidden />
        <Box role="status" sx={{ textAlign: 'center' }}>
          <Typography sx={{ fontWeight: 700, fontSize: '1.125rem' }}>Reading the label…</Typography>
          <Typography sx={{ mt: 1, color: 'text.secondary' }}>This can take a little while.</Typography>
        </Box>
        <Button variant="outlined" onClick={onCancel} sx={{ minHeight: 48, minWidth: 160 }}>Cancel</Button>
      </Box>
    );
  }

  if (step.stage === 'problem') {
    const again = () => {
      if (!step.samePhoto) {
        onRetake();
        return;
      }
      setStep({ stage: 'reading' });
      setAttempt((n) => n + 1);
    };
    return (
      <Box data-testid="label-problem" sx={{ p: 4, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <Typography role="alert" sx={{ fontSize: '1.0625rem', fontWeight: 600 }}>{step.message}</Typography>
        <Button variant="contained" fullWidth onClick={again} sx={{ minHeight: 48 }}>Try again</Button>
        <Button fullWidth onClick={() => setStep({ stage: 'form', food: null, warnings: [] })} sx={{ minHeight: 44 }}>
          Type it instead
        </Button>
      </Box>
    );
  }

  return (
    <LabelForm
      food={step.food}
      hint={hint}
      warnings={step.warnings}
      busy={busy}
      saved={Boolean(saved)}
      problem={problem}
      taken={taken}
      onAdd={add}
      onUseTaken={logTaken}
      onRetake={onRetake}
    />
  );
};

export default LabelFlow;
