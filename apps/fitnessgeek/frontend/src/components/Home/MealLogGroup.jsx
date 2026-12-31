import React, { useState } from 'react';
import { Box, Divider, IconButton, Menu, MenuItem, Typography } from '@mui/material';
import { MoreHoriz as MoreIcon } from '@mui/icons-material';
import { MEAL_ORDER } from '../../theme/theme.jsx';
import { mealWord } from '../../utils/plainWords.js';
import FoodLogItem, { WaitingMark } from '../FoodLog/FoodLogItem.jsx';

/**
 * The rows of one logged meal: the saved meal's name (or "Logged together")
 * over them, a thin line down their side, and a quiet "more" menu that moves
 * or removes all of them. Each row is still its own button to Edit.
 *
 * `actions` is useMealLogActions()'s value; without it there is no menu.
 */
export default function MealLogGroup({ group, onEdit, actions = null }) {
  const [menuAt, setMenuAt] = useState(null);
  const { name, mealType, logs } = group;
  const meal = mealWord(mealType);
  // Said once, for all of them.
  const waiting = logs.every((log) => log.waiting);
  const pick = (fn) => () => { setMenuAt(null); fn(); };
  const item = { minHeight: 48 };

  return (
    <Box data-testid="meal-log-group">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 44 }}>
        <Typography
          component="h4"
          sx={{ flex: 1, minWidth: 0, fontSize: '0.875rem', fontWeight: 600, lineHeight: 1.35, color: 'text.secondary', overflowWrap: 'anywhere' }}
        >
          {name || 'Logged together'}
          {waiting && <WaitingMark sx={{ ml: 2 }} />}
        </Typography>
        {actions && (
          <IconButton
            aria-label={`More for ${name || 'these foods'} in ${meal}`}
            aria-haspopup="menu"
            aria-expanded={Boolean(menuAt)}
            data-testid="meal-log-more"
            disabled={actions.busy}
            onClick={(e) => setMenuAt(e.currentTarget)}
            sx={{ width: 44, height: 44, mr: -2, flexShrink: 0, color: 'text.secondary' }}
          >
            <MoreIcon />
          </IconButton>
        )}
      </Box>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, pl: 3, borderLeft: 2, borderColor: 'divider' }}>
        {logs.map((log, i) => (
          <Box component="li" key={log.id || log._id || i}>
            <FoodLogItem log={log} onEdit={onEdit} saysWaiting={!waiting} />
          </Box>
        ))}
      </Box>
      {actions && (
        <Menu anchorEl={menuAt} open={Boolean(menuAt)} onClose={() => setMenuAt(null)}>
          {MEAL_ORDER.filter((other) => other !== mealType).map((other) => (
            <MenuItem key={other} sx={item} onClick={pick(() => actions.move(group, { mealType: other }))}>
              Move to {mealWord(other)}
            </MenuItem>
          ))}
          <MenuItem sx={item} onClick={pick(() => actions.pickDay(group))}>Move to another day</MenuItem>
          <Divider />
          <MenuItem sx={item} onClick={pick(() => actions.remove(group))}>Remove all {logs.length} foods</MenuItem>
        </Menu>
      )}
    </Box>
  );
}
