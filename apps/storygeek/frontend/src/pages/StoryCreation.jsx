import React, { useState } from 'react';
import {
  Box, Typography, TextField, Button, Card, CardContent, Grid,
  ButtonBase, Alert, CircularProgress, MenuItem, Collapse, alpha,
} from '@mui/material';
import { AutoStories as BeginIcon, ExpandMore as MoreIcon } from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '@mui/material/styles';
import { useAuth } from '@geeksuite/auth';
import useAISettingsStore from '../store/aiSettingsStore';
import api from '../api';
import D20 from '../components/primitives/D20';
import { fonts } from '../theme/theme';

/**
 * Begin a tale — the ONE way to start a story (overnight pass 2026-11-29).
 *
 * There used to be two: a "New Tale" dialog on the list (prompt, title,
 * genre) and this page (hooks, inspiration, details). They differed quietly —
 * the dialog ignored the model pinned in Settings and, when the narrator
 * declined, navigated to `/play/undefined`. Every "New Tale" / "Begin a Tale"
 * now lands here.
 *
 * Phone first: the prompt is the first field, the sparks (a roll, four
 * hooks) sit right under it, and title + genre come after with the title
 * optional — a blank one is saved as "Untitled Story", exactly what the
 * dialog sent. "More for the Game Master" (the optional `description`) is one
 * tap away instead of always open; what it sends is unchanged.
 */
const genres = [
  'Fantasy', 'Sci-Fi', 'Horror', 'Romance', 'Mystery', 'Adventure',
  'Historical', 'Contemporary', 'Post-Apocalyptic', 'Steampunk', 'Cyberpunk', 'Western',
];

const storyTemplates = [
  { name: 'The Chosen One', genre: 'Fantasy', icon: '\u{2694}',
    desc: 'Destiny calls a young hero to confront an ancient evil.',
    prompt: 'A young person discovers they are the chosen one destined to save the world from an ancient evil.' },
  { name: 'Void Drifter', genre: 'Sci-Fi', icon: '\u{1F30C}',
    desc: 'An abandoned alien vessel drifts in the silence between stars.',
    prompt: 'A space explorer discovers an abandoned alien ship floating in deep space with mysterious technology.' },
  { name: 'The Red Ledger', genre: 'Mystery', icon: '\u{1F56F}',
    desc: 'A detective follows a trail of crimes that defy natural law.',
    prompt: 'A detective investigates a series of crimes that seem to have supernatural elements.' },
  { name: 'Oathbound', genre: 'Fantasy', icon: '\u{1F6E1}',
    desc: 'A knight\'s oath is tested as dark forces encircle the village.',
    prompt: 'A knight must protect a village from dark forces while uncovering a conspiracy.' },
];

const randomPrompts = [
  'A mysterious artifact is discovered in a sunken temple beneath the desert.',
  'A wandering bard arrives at a town where no one can remember yesterday.',
  'A clockwork automaton awakens in a ruined workshop with one instruction burned into its memory.',
  'A merchant ship emerges from fog carrying cargo from a nation that no longer exists.',
];

/** What a blank title is saved as (the old dialog's rule, kept). */
export const UNTITLED = 'Untitled Story';

function StoryCreation() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { selectedProvider, selectedModelId } = useAISettingsStore();
  const c = theme.palette.candle;

  const [formData, setFormData] = useState({ title: '', genre: 'Fantasy', prompt: '', description: '' });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [moreOpen, setMoreOpen] = useState(false);

  const handleTemplateSelect = (t) => {
    setSelectedTemplate(t);
    setFormData(p => ({ ...p, title: t.name, genre: t.genre, prompt: t.prompt }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.prompt.trim()) { setError('Tell the Game Master how it begins.'); return; }
    if (!user || !user.id) { setError('Authentication required'); return; }
    setLoading(true); setError('');
    try {
      // `.strict()` on startStorySchema: the fields are named one by one and
      // there is never a `userId` (the owner comes from the session).
      const response = await api.post('/stories/start', {
        title: formData.title.trim() || UNTITLED,
        genre: formData.genre,
        prompt: formData.prompt,
        ...(formData.description ? { description: formData.description } : {}),
        // provider + model only when the player pinned a model in Settings.
        // Absent means Automatic, which is the default and the common case.
        ...(selectedProvider && selectedModelId ? { provider: selectedProvider, model: selectedModelId } : {})
      });
      // The narrator may decline before a story exists at all: the backend
      // answers 200 `{ type: 'ai_unavailable', reason, message }` and has
      // written nothing. Show its words and leave the form filled in — the
      // player can submit the same prompt again in a minute.
      if (response.data?.type === 'ai_unavailable') {
        setError(response.data.message || 'The narrator is not answering right now. Try again in a moment.');
        return;
      }
      navigate(`/play/${response.data.storyId}`);
    } catch (err) { setError(err.message || 'Failed to start story'); }
    finally { setLoading(false); }
  };

  const label = {
    fontFamily: fonts.ui, fontWeight: 700, fontSize: '0.75rem', letterSpacing: '0.16em',
    textTransform: 'uppercase', color: c.accentLabel,
  };

  return (
    <Box sx={{ maxWidth: 720 }}>
      <Box sx={{ mb: { xs: 4, md: 6 }, mt: { xs: 1, md: 2 } }}>
        <Typography variant="h2" component="h1" sx={{ fontSize: { xs: '1.5rem', md: '2rem' } }}>Set the Scene</Typography>
        <Typography sx={{ mt: 1, color: 'text.secondary', fontStyle: 'italic' }}>
          Describe a place, a person, or a trouble. The Game Master builds the world from your words.
        </Typography>
      </Box>

      <Card sx={{ bgcolor: c.page, borderColor: c.pageEdge }}>
        <CardContent sx={{ p: { xs: 4, md: 7 }, '&:last-child': { pb: { xs: 4, md: 7 } } }}>
          <Box component="form" onSubmit={handleSubmit} noValidate>
            <TextField
              fullWidth label="How it begins" value={formData.prompt}
              onChange={(e) => setFormData(p => ({ ...p, prompt: e.target.value }))}
              required multiline minRows={5}
              placeholder="A wanderer arrives at a fog-shrouded crossroads..."
              sx={{ '& textarea': { fontFamily: fonts.text, fontSize: '1.0625rem', lineHeight: 1.6 } }}
            />

            {/* Sparks: a roll, or a hook. Both only fill the form in. */}
            <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 2, flexWrap: 'wrap' }}>
              <Typography component="h2" sx={label}>Need a spark?</Typography>
              <Button
                variant="text"
                startIcon={<D20 size={20} />}
                onClick={() => { setSelectedTemplate(null); setFormData(p => ({ ...p, prompt: randomPrompts[Math.floor(Math.random() * randomPrompts.length)] })); }}
                sx={{ minHeight: 44, px: 2 }}
              >
                Roll for inspiration
              </Button>
            </Box>
            <Box
              role="group"
              aria-label="Adventure hooks"
              sx={{ mt: 1, display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}
            >
              {storyTemplates.map((t) => {
                const isSelected = selectedTemplate?.name === t.name;
                return (
                  <ButtonBase
                    key={t.name}
                    onClick={() => handleTemplateSelect(t)}
                    aria-pressed={isSelected}
                    sx={{
                      display: 'block', textAlign: 'left', width: '100%', px: 3, py: 2.5, borderRadius: '6px',
                      minHeight: 44,
                      bgcolor: isSelected ? alpha(c.accent, 0.1) : c.paper,
                      border: `1px solid ${isSelected ? c.accent : c.rule}`,
                      boxShadow: isSelected ? `inset 3px 0 0 ${c.accent}` : 'none',
                      transition: 'border-color 160ms ease, background-color 160ms ease',
                      '@media (hover: hover)': { '&:hover': { borderColor: alpha(c.accent, 0.7) } },
                      '&.Mui-focusVisible': { outline: `2px solid ${c.accent}`, outlineOffset: 2 },
                    }}
                  >
                    <Box component="span" sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5 }}>
                      <Typography component="span" aria-hidden="true" sx={{ fontSize: '1rem' }}>{t.icon}</Typography>
                      <Typography component="span" sx={{ fontFamily: fonts.display, fontWeight: 700, fontSize: '0.9375rem' }}>{t.name}</Typography>
                    </Box>
                    <Typography component="span" sx={{ display: 'block', color: 'text.secondary', fontSize: '0.875rem', lineHeight: 1.4, mt: 0.5 }}>
                      {t.desc}
                    </Typography>
                  </ButtonBase>
                );
              })}
            </Box>

            <Grid container columnSpacing={3} rowSpacing={4} sx={{ mt: 2 }}>
              <Grid item xs={12} sm={7}>
                <TextField fullWidth label="Title (optional)" value={formData.title}
                  onChange={(e) => setFormData(p => ({ ...p, title: e.target.value }))}
                  placeholder={`Left blank, it is “${UNTITLED}”`}
                  InputLabelProps={{ shrink: true }} />
              </Grid>
              <Grid item xs={12} sm={5}>
                <TextField fullWidth select label="Genre" value={formData.genre}
                  onChange={(e) => setFormData(p => ({ ...p, genre: e.target.value }))}>
                  {genres.map(g => <MenuItem key={g} value={g}>{g}</MenuItem>)}
                </TextField>
              </Grid>
            </Grid>

            {/* Optional extra direction — the same `description` field as
                before, one tap away instead of always on screen. */}
            <Box sx={{ mt: 2 }}>
              <Button
                onClick={() => setMoreOpen((o) => !o)}
                aria-expanded={moreOpen || Boolean(formData.description)}
                aria-controls="sg-create-more"
                endIcon={<MoreIcon sx={{ transform: (moreOpen || formData.description) ? 'rotate(180deg)' : 'none', transition: 'transform 160ms ease' }} />}
                sx={{ minHeight: 44, px: 1, color: 'text.secondary', fontFamily: fonts.ui }}
              >
                More for the Game Master
              </Button>
              <Collapse in={moreOpen || Boolean(formData.description)} id="sg-create-more">
                <TextField fullWidth label="Tone, setting, characters (optional)" value={formData.description}
                  onChange={(e) => setFormData(p => ({ ...p, description: e.target.value }))}
                  multiline minRows={2} placeholder="Grim and quiet. No magic. My character is a disgraced surgeon..."
                  sx={{ mt: 1 }}
                />
              </Collapse>
            </Box>

            {error && <Alert severity="error" sx={{ mt: 3 }}>{error}</Alert>}

            <Box sx={{ display: 'flex', gap: 3, justifyContent: 'flex-end', flexWrap: 'wrap', pt: 4 }}>
              <Button onClick={() => navigate('/')} sx={{ color: 'text.secondary', minHeight: 44, px: 4 }}>Cancel</Button>
              <Button type="submit" variant="contained" disabled={loading || !formData.prompt.trim()} sx={{ minHeight: 44, px: 6 }}
                startIcon={loading ? <CircularProgress size={18} sx={{ color: 'inherit' }} /> : <BeginIcon />}>
                {loading ? 'Setting the scene…' : 'Begin the Tale'}
              </Button>
            </Box>
          </Box>
        </CardContent>
      </Card>
    </Box>
  );
}

export default StoryCreation;
