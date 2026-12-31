import React from 'react';
import { Box } from '@mui/material';
import { Restaurant as FoodIcon } from '@mui/icons-material';
import { FoodComposer } from '../FoodSearch';
import { useUndoToast } from '../FoodSearch/undoToast.jsx';
import { sheetTitle, WAITING_TOO } from '../FoodSearch/composerText.js';
import BarcodeScanner from '../BarcodeScanner/BarcodeScanner.jsx';
import PremiumDialog from '../primitives/PremiumDialog.jsx';
import { useToday } from '../../hooks/useToday.js';
import { markLabelLogged } from '../../services/labelService.js';
import logger from '../../utils/logger.js';
import { addedMessage, mealWord } from '../../utils/plainWords.js';

/**
 * The meal-slot sheet: the same search box, in a dialog, with the meal you
 * tapped already chosen.
 *
 * It used to be 603 lines and three tabs. The Search tab hosted the real
 * component; the Barcode tab was a picture of a barcode telling you to click
 * an icon to open the scanner it had already opened; the Custom tab was a
 * second, divergent copy of the custom-food form that `MyFoods` also owns.
 * Barcode is now an icon in the box and custom food goes to the one form, so
 * what is left is the sheet itself.
 *
 * BOTH single-shot paths close this whole sheet on success (Chef: "on the
 * one-tap or barcode scan, the modal should close to show it completed
 * successfully"). Describing a meal closes via `onClose` passed straight
 * into `FoodComposer`, which calls it once a described log comes back
 * clean. A barcode is scanned outside that component entirely, so the same
 * "close on success, stay open and show the error otherwise" has to be
 * built here: `onBarcodeScanned` returns whether the log actually wrote,
 * and only then does `BarcodeScanner` close itself — see its own comment.
 * Tapping an individual result row is neither of these: it stays exactly as
 * it was, logging in place and growing the SessionRibbon tray, because
 * picking several items is a session the person ends, not the app.
 *
 * After a describe the sheet closes and the meal it landed in shows a "Just
 * added" strip with Fix and Undo (ONE_APP_PLAN.md §2). FoodComposer decides
 * when; this passes `onJustAdded` through for the strip.
 *
 * THE DAY IS IN THE TITLE when it isn't today: "Add to yesterday's dinner",
 * "Add to Wednesday's dinner" (REVIEW_2026-10 Phase 1.5). Heather backfills
 * (§2a), and the sheet never said which day it was writing to. On a
 * backfilled day the whole sheet names days by weekday (L22), so the title
 * says which weekday "yesterday" is: "Add to Thursday's dinner (yesterday)",
 * above "Same as Wednesday's dinner".
 *
 * IT DOESN'T BOUNCE ON A DESKTOP. Chef: "the entry form bounces around a lot
 * on the desktop when trying to enter foods." The window was vertically
 * centred, so every batch of results that changed its height moved the box
 * under the cursor. It is anchored to the top now, at a fixed height, and the
 * results scroll inside it. (Below `sm` it is full-screen, as before.)
 */
const AddFoodDialog = ({
  open,
  onClose,
  mealType,
  onMealTypeChange,
  onLogItems,
  onDescribe,
  onAdjustCalories,
  onUndo,
  onUpdateLog,
  onJustAdded,
  onCreateFood,
  showBarcodeScanner,
  onShowBarcodeScanner,
  initialQuery = '',
  ketoMode = false,
  // The day being logged to — feeds the "Again" chips and "Same as
  // yesterday's …".
  date = null
}) => {
  const { offerUndo } = useUndoToast(onUndo);
  const today = useToday();
  const day = date || today;
  // Android's back gesture closes this sheet instead of leaving the page:
  // GeekDialog (under PremiumDialog) owns that now, via the shared
  // useBackToClose. A second, local registration here made one Back call
  // onClose twice.

  return (
    <>
      <PremiumDialog
        open={open}
        onClose={onClose}
        maxWidth="sm"
        // One title, in words: "Add to lunch". It used to be an eyebrow, a
        // title and an icon saying "Log · Add Food" above a meal picker.
        title={sheetTitle(mealWord(mealType), day, today)}
        icon={FoodIcon}
        // 4px theme unit: 12px a side on a phone (the same edge as every
        // other dialog; it was 6px, with the box almost touching the glass).
        contentSx={{ px: { xs: 3, sm: 4 } }}
        // Top-anchored, fixed height on a desktop; see the note above.
        sx={{ '& .MuiDialog-container': { alignItems: { sm: 'flex-start' } } }}
        PaperProps={{
          'data-testid': 'add-food-dialog',
          sx: { mt: { sm: '5vh' }, height: { sm: 'min(780px, 90vh)' }, maxHeight: { sm: '90vh' } },
        }}
      >
        <Box sx={{ minHeight: 360 }}>
          <FoodComposer
            mode="dialog"
            mealType={mealType}
            onMealTypeChange={onMealTypeChange}
            onLogItems={onLogItems}
            onDescribe={onDescribe}
            onAdjustCalories={onAdjustCalories}
            onUndo={onUndo}
            onUpdateLog={onUpdateLog}
            onJustAdded={onJustAdded}
            onCreateFood={onCreateFood}
            onClose={onClose}
            onBarcodeClick={() => onShowBarcodeScanner?.(true)}
            initialQuery={initialQuery}
            ketoMode={ketoMode}
            showQuickPicks
            date={day}
          />
        </Box>
      </PremiumDialog>

      <BarcodeScanner
        open={Boolean(showBarcodeScanner)}
        onClose={() => onShowBarcodeScanner?.(false)}
        onBarcodeScanned={async (food, { servings = 1, exact = false } = {}) => {
          // A scanned product is never a guess (DOCS/THE_DESCRIBE_AND_LOG_PLAN.md
          // §2) — the only thing that can fail from here is the write itself.
          // Report the real outcome back so the scanner only closes on a
          // genuine success, never on "we found the product" alone.
          try {
            const result = await onLogItems?.([{ ...food, servings }], mealType);
            if ((result?.ok ?? 0) > 0) {
              offerUndo(`${addedMessage(mealType, food.name)}${result?.waiting ? WAITING_TOO : ''}`, result?.logIds || []);
              // Read off its label: not an estimate, and the entry should say
              // so. It is logged either way, so a failure here is only noted.
              if (exact && result?.logIds?.length && !result.waiting) {
                markLabelLogged(food.id, result.logIds).catch((err) => logger.warn('Could not mark a label entry:', err?.message));
              }
              // The whole sheet is done, not just the scanner on top of it —
              // a definitive barcode scan has nothing left to pick.
              onClose?.();
              return true;
            }
            return false;
          } catch {
            return false;
          }
        }}
      />
    </>
  );
};

export default AddFoodDialog;
