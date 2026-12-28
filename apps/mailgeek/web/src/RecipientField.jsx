import React from 'react';
import { Box, ButtonBase } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseIcon from '@mui/icons-material/Close';
import { useAirmail } from './theme/airmail.js';
import { LOOKS_LIKE_ADDRESS, enterChoice, formatRecipients, joinRecipients, parseRecipients, takeRecipients } from './recipients.js';

const SUGGEST_WAIT_MS = 120;
const sameAddress = (x, y) => String(x || '').toLowerCase() === String(y || '').toLowerCase();

/**
 * One recipient line (To, Cc or Bcc) as chips (READING_SPEC R3).
 *
 * `value` stays the one string Compose has always kept, and `onChange` is
 * called with that string: the chips and whatever is still being typed. So a
 * draft, a reply's filled-in recipients and Send all work as they did, and a
 * full address typed and never turned into a chip is still sent to.
 *
 * `suggest(text)` → Promise<[{ name, address }]>: people to offer under the
 * field. Without it, or with no match, the field is plain typing.
 */
export default function RecipientField({ id, value, onChange, disabled = false, autoFocus = false, placeholder = '', invalid = false, suggest, rows = 8, inputProps }) {
  const a = useAirmail();
  const [chips, setChips] = React.useState(() => parseRecipients(value));
  const [text, setText] = React.useState('');
  const [options, setOptions] = React.useState([]);
  const [active, setActive] = React.useState(-1);
  const [open, setOpen] = React.useState(false);
  const input = React.useRef(null);
  const emitted = React.useRef(value);
  const listId = `${id}-people`;

  // A value that did not come from this field (a reply's recipients, a draft, a reset): all of it is chips.
  React.useEffect(() => {
    if (value === emitted.current) return;
    emitted.current = value;
    setChips(parseRecipients(value));
    setText('');
    setOpen(false);
  }, [value]);

  const set = (nextChips, nextText) => {
    const out = joinRecipients(nextChips, nextText);
    setChips(nextChips);
    setText(nextText);
    if (out !== emitted.current) { emitted.current = out; onChange(out); }
  };
  const add = (people, nextText = '') => {
    const fresh = people.filter((p) => p?.address && !chips.some((c) => sameAddress(c.address, p.address)));
    set([...chips, ...fresh], nextText);
    setOpen(false);
    setOptions([]);
    setActive(-1);
  };

  // People to offer for what is typed: asked a moment after the last key, and only the latest answer is used.
  React.useEffect(() => {
    const want = text.trim();
    if (!suggest || disabled || want.length === 0) { setOptions([]); setOpen(false); return undefined; }
    let alive = true;
    const timer = setTimeout(() => {
      Promise.resolve().then(() => suggest(want)).then((people) => {
        if (!alive) return;
        const offer = (Array.isArray(people) ? people : []).filter((p) => p?.address && !chips.some((c) => sameAddress(c.address, p.address))).slice(0, rows);
        setOptions(offer);
        setActive(-1);
        setOpen(offer.length > 0);
      }).catch(() => { if (alive) { setOptions([]); setOpen(false); } });
    }, SUGGEST_WAIT_MS);
    return () => { alive = false; clearTimeout(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, suggest, disabled, rows]);

  const typed = (raw, how) => {
    const took = takeRecipients(raw, how);
    if (took.chips.length > 0) add(took.chips, took.text); else set(chips, took.text);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown' && open) { e.preventDefault(); setActive((i) => (i + 1) % options.length); return; }
    if (e.key === 'ArrowUp' && open) { e.preventDefault(); setActive((i) => (i <= 0 ? options.length - 1 : i - 1)); return; }
    // Escape shuts the list first; the screen behind it gets the next one.
    if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); return; }
    if (e.key === 'Enter' && (text.trim() || (open && active >= 0))) {
      e.preventDefault();
      const pick = enterChoice(text, open ? options : [], active);
      if (pick) add([pick]);
      return;
    }
    // Backspace in an empty field takes the last chip back into it, to be edited.
    if (e.key === 'Backspace' && text === '' && chips.length > 0) {
      e.preventDefault();
      set(chips.slice(0, -1), formatRecipients(chips.slice(-1)));
    }
  };
  const onPaste = (e) => {
    const pasted = e.clipboardData?.getData('text') || '';
    const took = takeRecipients(`${text}${pasted}`, { pasted: true });
    if (took.chips.length === 0) return; // an ordinary paste: the field takes it as typing
    e.preventDefault();
    add(took.chips, took.text);
  };
  // Leaving the field finishes what was typed (an address that is not one shows as such).
  const onBlur = () => {
    setOpen(false);
    if (text.trim()) add(parseRecipients(text));
  };

  return (
    <Box sx={{ position: 'relative', flex: 1, minWidth: 0 }}>
      <Box onClick={() => input.current?.focus()} sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px', py: chips.length ? '6px' : 0, cursor: 'text' }}>
        {chips.map((c, i) => {
          const bad = !LOOKS_LIKE_ADDRESS.test(c.address);
          const label = c.name || c.address;
          return (
            <Box key={`${c.address}:${i}`} data-chip data-bad={bad ? '' : undefined} title={c.address}
              sx={{ display: 'inline-flex', alignItems: 'center', maxWidth: '100%', minHeight: 32, pl: '10px', borderRadius: '16px', fontSize: '0.875rem', lineHeight: 1.3,
                color: bad ? a.error : a.ink, bgcolor: bad ? alpha(a.error, 0.08) : alpha(a.ink, a.tint.field), border: `1px solid ${bad ? a.error : a.border}` }}>
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</Box>
              {bad && <Box component="span" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>, not an address</Box>}
              <ButtonBase onClick={(e) => { e.stopPropagation(); set(chips.filter((_, j) => j !== i), text); input.current?.focus(); }} disabled={disabled}
                aria-label={`Remove ${label}`} sx={{ flexShrink: 0, width: 32, height: 32, borderRadius: '50%', color: 'inherit',
                  // A finger gets 44px; the chip stays the size it was.
                  '@media (pointer: coarse)': { width: 44, height: 44, m: '-6px' }, '&.Mui-focusVisible': { outline: `2px solid ${a.accent}`, outlineOffset: -2 } }}>
                <CloseIcon sx={{ fontSize: 16 }} />
              </ButtonBase>
            </Box>
          );
        })}
        <Box component="input" ref={input} id={id} type="text" value={text} disabled={disabled} autoFocus={autoFocus}
          placeholder={chips.length ? '' : placeholder}
          onChange={(e) => typed(e.target.value)} onKeyDown={onKeyDown} onPaste={onPaste} onBlur={onBlur}
          role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
          aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined} aria-invalid={invalid || undefined}
          autoComplete="off" {...inputProps}
          sx={{ flex: 1, minWidth: 120, minHeight: 44, boxSizing: 'border-box', border: 0, outline: 'none', bgcolor: 'transparent', color: 'inherit', font: 'inherit' }} />
      </Box>
      {open && (
        <Box component="ul" role="listbox" id={listId} aria-label="People"
          sx={{ position: 'absolute', zIndex: 5, top: '100%', left: 0, right: 0, m: 0, mt: '2px', p: '4px 0', listStyle: 'none', bgcolor: a.paper, border: `1px solid ${a.border}`, borderRadius: '8px', boxShadow: '0 8px 24px rgba(0,0,0,0.18)', maxHeight: rows * 48 + 8, overflowY: 'auto' }}>
          {options.map((p, i) => (
            <Box component="li" key={p.address} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              // Kept from taking the focus, so the field does not finish its text before the pick lands.
              onMouseDown={(e) => e.preventDefault()} onClick={() => { add([p]); input.current?.focus(); }}
              sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minHeight: 48, px: '12px', cursor: 'pointer', bgcolor: i === active ? alpha(a.accent, 0.1) : 'transparent', '@media (hover: hover)': { '&:hover': { bgcolor: alpha(a.accent, 0.06) } } }}>
              {p.name && <Box component="span" sx={{ fontSize: '0.875rem', lineHeight: 1.3, color: a.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.name}</Box>}
              <Box component="span" sx={{ fontSize: p.name ? '0.75rem' : '0.875rem', lineHeight: 1.3, color: p.name ? a.ink2 : a.ink, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.address}</Box>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
