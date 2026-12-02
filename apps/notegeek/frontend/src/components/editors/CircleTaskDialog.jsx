import React, { useId } from 'react';
import {
    Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
    TextField, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { useBackToClose } from '@geeksuite/ui';
import { summarize, taskInputFor } from '../../utils/journalLines';
import { TOUCH_TARGET_MEDIA } from '../../hooks/useNoteFormFactor';

/**
 * CircleTaskDialog — "Circle to make a task", the confirm step (the same step
 * GeekDay's day page has). The circled ink beside what was read in it; the
 * words are editable (the reading is an approximation), and the line under
 * them says what TodoGeek's own grammar understood — the same `/friday`,
 * `!high`, `#tag` its add box reads.
 *
 * Nothing is created until "Add to TodoGeek". The handwriting is never changed.
 *
 * `circle`: `{ crop: { image: { base64, mediaType } }, phase: 'reading' |
 * 'ready' | 'failed', text, message, creating, createError }`, or null
 * (pages/noteEditor/useCircleTask.js).
 */
export default function CircleTaskDialog({ circle, onTextChange, onCreate, onClose, onRetry }) {
    const theme = useTheme();
    const titleId = useId();
    const open = Boolean(circle);
    const { crop = null, phase = 'reading', text = '', message = '', creating = false, createError = '' } = circle || {};
    const mono = { fontFamily: theme.typography.fontFamilyMono, wordSpacing: 'normal' };
    const button = { textTransform: 'none', [TOUCH_TARGET_MEDIA]: { minHeight: 44 } };
    // On a touch screen the usual case is "that is right, add it": focusing the
    // words would raise the keyboard over the dialog every time. A tap on the
    // words still edits them. With a keyboard, the caret starts in the words.
    const touch = useMediaQuery('(pointer: coarse)');
    const close = () => { if (!creating) onClose(); };
    useBackToClose(open, close);

    const hasWords = phase === 'ready' && Boolean(taskInputFor({ kind: 'task', text }));
    const submit = (event) => {
        event.preventDefault();
        if (hasWords && !creating) onCreate();
    };
    const preview = crop?.image?.base64 ? `data:${crop.image.mediaType};base64,${crop.image.base64}` : '';

    return (
        <Dialog
            open={open}
            onClose={close}
            aria-labelledby={titleId}
            fullWidth
            maxWidth="xs"
            PaperProps={{ component: 'form', onSubmit: submit, noValidate: true, 'data-testid': 'circle-task' }}
        >
            <DialogTitle id={titleId} sx={{ pb: 1 }}>
                Make this a task?
                <Typography variant="caption" component="p" sx={{ ...mono, color: 'text.secondary', letterSpacing: '0.04em', mt: 1 }}>
                    Goes to TodoGeek · the handwriting stays as it is
                </Typography>
            </DialogTitle>
            <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {preview ? (
                    <Box
                        sx={{
                            // The crop is ink on white in both themes: it is the picture that was read.
                            bgcolor: '#FFFFFF',
                            border: '1px solid',
                            borderColor: 'divider',
                            borderRadius: 2,
                            p: 2,
                            display: 'grid',
                            placeItems: 'center',
                            maxHeight: 160,
                            overflow: 'hidden',
                        }}
                    >
                        <Box
                            component="img"
                            src={preview}
                            alt="The handwriting you circled"
                            sx={{ maxWidth: '100%', maxHeight: 144, objectFit: 'contain', display: 'block' }}
                        />
                    </Box>
                ) : null}

                {phase === 'reading' ? (
                    <Box role="status" data-testid="circle-task-reading" sx={{ display: 'flex', alignItems: 'center', gap: 3, minHeight: 56 }}>
                        <CircularProgress size={20} aria-hidden />
                        <Typography variant="body2" color="text.secondary">Reading the handwriting…</Typography>
                    </Box>
                ) : null}

                {phase === 'failed' ? (
                    <Alert severity="warning" data-testid="circle-task-failed">
                        {message} No task was made.
                    </Alert>
                ) : null}

                {phase === 'ready' ? (
                    <>
                        <TextField
                            label="Task"
                            value={text}
                            onChange={(event) => onTextChange(event.target.value)}
                            disabled={creating}
                            autoFocus={!touch}
                            multiline
                            maxRows={4}
                            fullWidth
                            inputProps={{ maxLength: 2000, 'data-testid': 'circle-task-text', enterKeyHint: 'done' }}
                            onKeyDown={(event) => {
                                // Enter adds; a task has no second line.
                                if (event.key === 'Enter') submit(event);
                            }}
                            helperText={summarize(text)}
                            FormHelperTextProps={{ sx: { ...mono, fontSize: '0.75rem', mx: 0 }, 'data-testid': 'circle-task-summary', 'aria-live': 'polite' }}
                        />
                        <Typography variant="caption" color="text.secondary">
                            Fix anything that was misread. Dates and times in the words are understood.
                        </Typography>
                        {createError ? (
                            <Alert severity="error" data-testid="circle-task-create-error">{createError}</Alert>
                        ) : null}
                    </>
                ) : null}
            </DialogContent>
            <DialogActions sx={{ px: 6, pb: 4, gap: 2 }}>
                <Button onClick={close} disabled={creating} sx={button}>
                    {phase === 'failed' ? 'Close' : 'Cancel'}
                </Button>
                {phase === 'failed' ? (
                    <Button variant="contained" onClick={onRetry} sx={button}>Try again</Button>
                ) : (
                    <Button type="submit" variant="contained" disabled={!hasWords || creating} sx={button}>
                        {creating ? 'Adding…' : 'Add to TodoGeek'}
                    </Button>
                )}
            </DialogActions>
        </Dialog>
    );
}
