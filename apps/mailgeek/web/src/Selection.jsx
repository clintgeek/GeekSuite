/**
 * Picking several messages in the list, and acting on all of them.
 *
 *   SelectMark     the sender's stamp as a checkbox, at the head of a row
 *   SelectionBar   stands in for the folder title while picking: Done, how
 *                  many, Select all
 *   BulkDock       the actions: at the foot of the list on a phone, under the
 *                  thumb; under the bar on a wide screen
 *
 * "Select all" means the messages on screen: the pages loaded so far, or what
 * a search found. The bar says how many that is, and how many the folder has.
 */
import React from 'react';
import { Box, Button, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import MarkEmailUnreadOutlinedIcon from '@mui/icons-material/MarkEmailUnreadOutlined';
import MarkEmailReadOutlinedIcon from '@mui/icons-material/MarkEmailReadOutlined';
import FlagIcon from '@mui/icons-material/Flag';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import ArchiveOutlinedIcon from '@mui/icons-material/ArchiveOutlined';
import ReportGmailerrorredIcon from '@mui/icons-material/ReportGmailerrorred';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import MarkunreadMailboxOutlinedIcon from '@mui/icons-material/MarkunreadMailboxOutlined';
import MoveToInboxOutlinedIcon from '@mui/icons-material/MoveToInboxOutlined';
import { Stamp } from './Postmark.jsx';
import DockButton from './DockButton.jsx';
import { useAirmail } from './theme/airmail.js';

const TAP = { width: 44, height: 44 };

/** The stamp at the head of a row. Tapping it picks the message; picked, it is a tick on airmail blue. */
export function SelectMark({ checked, onToggle, disabled = false, name, unread, label, tabIndex }) {
  const a = useAirmail();
  return (
    <Box
      component="button" type="button" role="checkbox" aria-checked={checked} aria-label={label} disabled={disabled} tabIndex={tabIndex}
      onClick={onToggle}
      sx={{
        flexShrink: 0, width: 68, minHeight: 68, p: 0, pl: '16px', pr: '12px', m: 0, border: 0, background: 'none', color: 'inherit', font: 'inherit',
        display: 'flex', alignItems: 'center', cursor: 'pointer', WebkitTapHighlightColor: 'transparent',
        '&:disabled': { cursor: 'default' },
        '&:focus-visible': { outline: 'none' },
        '&:focus-visible > *': { outline: `2px solid ${a.accent}`, outlineOffset: 2 },
        '@media (hover: hover)': { '&:hover:not(:disabled) > *': { boxShadow: `0 0 0 2px ${a.border}` } },
      }}
    >
      {checked ? (
        <Box aria-hidden sx={{ width: 40, height: 40, borderRadius: '10px', display: 'grid', placeItems: 'center', bgcolor: a.accent, color: a.onAccent }}>
          <CheckIcon />
        </Box>
      ) : (
        <Stamp name={name} unread={unread} />
      )}
    </Box>
  );
}

/**
 * While picking, in place of the folder title. `shown` is how many messages
 * are on screen, `total` how many the folder holds (or the search matched).
 */
export function SelectionBar({ count, shown, total, searching = false, busy = false, onAll, onNone, onDone }) {
  const a = useAirmail();
  const all = shown > 0 && count === shown;
  const scope = searching ? `of ${shown} shown` : `of ${shown} loaded${total > shown ? ` · ${total} in folder` : ''}`;
  return (
    <Stack direction="row" alignItems="center" sx={{ pl: '6px', pr: '8px', pt: '8px', pb: '4px', gap: '4px', minHeight: 56 }}>
      <Tooltip title="Done"><span><IconButton onClick={onDone} disabled={busy} aria-label="Done selecting" sx={{ ...TAP, color: a.ink }}><CloseIcon /></IconButton></span></Tooltip>
      <Box role="status" sx={{ flex: 1, minWidth: 0 }}>
        <Typography noWrap sx={{ fontSize: '1.0625rem', fontWeight: 700, lineHeight: 1.3, color: a.ink }}>{count} selected</Typography>
        <Typography noWrap sx={{ fontSize: '0.75rem', lineHeight: 1.3, color: a.ink2 }}>{scope}</Typography>
      </Box>
      <Tooltip title={all ? 'Select none' : `Select all ${shown} ${searching ? 'shown' : 'loaded'}`}>
        <span>
          {/* A word, not the double tick: in most mail apps that tick means "mark all read" (F20). */}
          <Button
            onClick={all ? onNone : onAll} disabled={busy || shown === 0}
            aria-label={all ? 'Select none' : `Select all ${shown} ${searching ? 'shown' : 'loaded'}`}
            sx={{ minHeight: 44, minWidth: 56, px: '12px', fontWeight: 700 }}
          >
            {all ? 'None' : 'All'}
          </Button>
        </span>
      </Tooltip>
    </Stack>
  );
}

/**
 * The actions for what is picked. `can` is the folder's own rule set, the same
 * one the open message uses: { archive, junk, notJunk, inbox, trash }. `readNext` and
 * `flagNext` say which way the two toggles go: 'read' | 'unread', 'flag' | 'unflag'.
 * `dockRef` lets the owner keep toasts clear of the dock. `top`: the dock is
 * under the selection bar, not at the foot of the list.
 */
export function BulkDock({ count, busy = false, can = {}, readNext = 'read', flagNext = 'flag', onAction, dockRef, top = false }) {
  const a = useAirmail();
  const off = busy || count === 0;
  const n = `${count} selected`;
  return (
    <Stack
      ref={dockRef} direction="row" alignItems="center" justifyContent={top ? 'flex-start' : 'space-around'} role="toolbar" aria-label="Actions for the selected messages" aria-busy={busy}
      sx={{
        flexShrink: 0, px: '4px', gap: '2px', color: a.ink2, bgcolor: a.paper,
        // Under the bar on a wide screen the actions sit together at the left, not spread over 800px (F20).
        ...(top ? { pb: '4px', px: '8px', gap: '4px', '&& > *': { flex: '0 0 auto', minWidth: 64 } } : { pt: '4px', pb: 'calc(4px + env(safe-area-inset-bottom))', borderTop: `1px solid ${a.rule}` }),
      }}
    >
      <DockButton label={readNext === 'read' ? `Mark ${n} read` : `Mark ${n} unread`} text={readNext === 'read' ? 'Read' : 'Unread'} onClick={() => onAction(readNext)} disabled={off}>
        {readNext === 'read' ? <MarkEmailReadOutlinedIcon /> : <MarkEmailUnreadOutlinedIcon />}
      </DockButton>
      <DockButton label={flagNext === 'flag' ? `Flag ${n}` : `Unflag ${n}`} text={flagNext === 'flag' ? 'Flag' : 'Unflag'} onClick={() => onAction(flagNext)} disabled={off} color={flagNext === 'unflag' && !off ? a.red : undefined}>
        {flagNext === 'flag' ? <FlagOutlinedIcon /> : <FlagIcon />}
      </DockButton>
      {can.archive && <DockButton label={`Archive ${n}`} text="Archive" onClick={() => onAction('archive')} disabled={off}><ArchiveOutlinedIcon /></DockButton>}
      {can.moveTo && <DockButton label={`Move ${n} to a folder`} text="Move" onClick={() => onAction('moveTo')} disabled={off}><DriveFileMoveOutlinedIcon /></DockButton>}
      {can.junk && <DockButton label={`Move ${n} to Spam`} text="Spam" onClick={() => onAction('junk')} disabled={off}><ReportGmailerrorredIcon /></DockButton>}
      {can.notJunk && <DockButton label={`Not spam: ${n}`} text="Not spam" onClick={() => onAction('notJunk')} disabled={off}><MarkunreadMailboxOutlinedIcon /></DockButton>}
      {can.inbox && <DockButton label={`Move ${n} to the Inbox`} text="Inbox" onClick={() => onAction('inbox')} disabled={off}><MoveToInboxOutlinedIcon /></DockButton>}
      {can.trash && <DockButton label={`Move ${n} to Trash`} text="Trash" onClick={() => onAction('trash')} disabled={off}><DeleteOutlineIcon /></DockButton>}
    </Stack>
  );
}
