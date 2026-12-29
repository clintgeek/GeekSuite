import React, { useCallback, useState } from 'react';
import { useToast } from '@geeksuite/ui';
import EditLogDialog from '../FoodLog/EditLogDialog.jsx';
import { useEntryEditor } from './useEntryEditor.js';
import { logFromEntry, patchEntry } from './entries.js';
import { errorMessage } from '../../utils/errorMessage.js';

/**
 * The entry editor for something just added: the same EditLogDialog a row on
 * Today opens, on an entry the strip or the composer's result is holding.
 *
 * `onSwap(outIds, entries)` hears about every change, so the caller's list
 * keeps up: an edited entry takes its own place.
 */
export default function EntryEditor({ entry, onClose, onSwap, onRemove }) {
  const { notify } = useToast();
  const { replace, save } = useEntryEditor({ onSwap });
  const [saving, setSaving] = useState(false);
  const [log] = useState(() => logFromEntry(entry));

  const onSave = useCallback(async (logId, patch) => {
    if (patch.instead) {
      await replace(entry, patch.instead);
      onClose();
      return;
    }
    setSaving(true);
    try {
      await save(logId, patch);
      onSwap?.([logId], [patchEntry(entry, patch)]);
      notify('Saved', { tone: 'success' });
      onClose();
    } catch (error) {
      notify(errorMessage(error, 'Couldn’t save that. Try again.'), { tone: 'error' });
      setSaving(false);
    }
  }, [entry, replace, save, onSwap, onClose, notify]);

  return (
    <EditLogDialog
      open
      onClose={onClose}
      onSave={onSave}
      onRemove={onRemove ? () => { onClose(); onRemove(entry); } : undefined}
      log={log}
      loading={saving}
    />
  );
}
