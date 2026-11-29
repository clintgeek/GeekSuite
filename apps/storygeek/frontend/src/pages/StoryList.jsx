import React, { useState, useEffect } from 'react';
import {
  Box, Typography, Button, Card, CardActionArea, Grid,
  CircularProgress, IconButton, alpha,
} from '@mui/material';
import {
  Add as AddIcon, PlayArrow as PlayIcon, Delete as DeleteIcon, AutoStories as ReadIcon,
} from '@mui/icons-material';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import { useTheme } from '@mui/material/styles';
import { useAuth } from '@geeksuite/auth';
import { GeekEmptyState, GeekErrorState, useGeekPrimaryAction, useToast } from '@geeksuite/ui';
import api from '../api';
import CodexDialog from '../components/primitives/CodexDialog';
import D20 from '../components/primitives/D20';
import Tag from '../components/primitives/Tag';
import { fonts } from '../theme/theme';

// Genre colours are wax, not neon: they only ever paint the pin that holds a
// notice to the board (decorative), never text.
const genreAccents = {
  'Fantasy':          { color: '#6b4a9a', icon: '\u{1F9D9}' },
  'Sci-Fi':           { color: '#2f7a86', icon: '\u{1F680}' },
  'Horror':           { color: '#8a1f1f', icon: '\u{1F480}' },
  'Romance':          { color: '#a8406a', icon: '\u{1F339}' },
  'Mystery':          { color: '#4a5a6a', icon: '\u{1F50D}' },
  'Adventure':        { color: '#c9802e', icon: '\u{1F5FA}' },
  'Historical':       { color: '#7a5a3a', icon: '\u{1F3DB}' },
  'Contemporary':     { color: '#4a7a4f', icon: '\u{1F3D9}' },
  'Post-Apocalyptic': { color: '#a84a2a', icon: '\u{2622}' },
  'Steampunk':        { color: '#9a6a2e', icon: '\u{2699}' },
  'Cyberpunk':        { color: '#8a3a8a', icon: '\u{1F916}' },
  'Western':          { color: '#8a6a4a', icon: '\u{1F920}' },
};

const getGenre = (genre) => genreAccents[genre] || { color: '#6b6259', icon: '\u{1F4DA}' };

// A tale under way is the normal case and says nothing. Only a state that
// differs from "you can carry on" earns a tag (overnight 2026-11-29: "Active"
// sat on nearly every card and told the player nothing).
const statusStyles = {
  setup:     { label: 'Setting up', tone: 'warn' },
  paused:    { label: 'Paused',    tone: 'warn' },
  completed: { label: 'Finished',  tone: 'info' },
  abandoned: { label: 'Abandoned', tone: 'bad' },
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "today" / "yesterday" / "3 days ago" / "Nov 2" — by LOCAL calendar day, not
 * by 24-hour blocks, so a tale played at 11pm is "yesterday" at 8am.
 */
export function lastPlayedLabel(date, now = new Date()) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(now) - startOf(d)) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days < 7) return `${days} days ago`;
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('en-US', sameYear
    ? { month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

function TaleCard({ story, featured = false, index = 0, titleComponent = 'h2', onDelete, deleting }) {
  const theme = useTheme();
  const navigate = useNavigate();
  const c = theme.palette.candle;
  const genre = getGenre(story.genre);
  const status = statusStyles[story.status] || null;
  const situation = story.worldState?.currentSituation && story.worldState.currentSituation !== 'Story setup in progress'
    ? story.worldState.currentSituation : null;
  const finished = story.status === 'completed';
  // The list carries no transcript (getUserStories selects only
  // title/genre/status/stats/worldState), so a tale with turns and
  // no situation says so plainly instead of "still being set".
  const turns = story.stats?.totalInteractions || 0;
  const noSituationLine = finished
    ? 'The tale has reached its end.'
    : (story.status === 'setup' || turns === 0)
      ? 'The opening scene is still being set.'
      : 'The tale is under way.';
  const label = {
    fontFamily: fonts.ui, fontWeight: 700, fontSize: '0.75rem', letterSpacing: '0.16em',
    textTransform: 'uppercase', color: c.accentLabel,
  };
  const open = () => navigate(`/play/${story._id}`);

  return (
    <Card
      component="article"
      className="fade-in-up"
      sx={{
        height: '100%', display: 'flex', flexDirection: 'column', position: 'relative',
        overflow: 'visible',
        animationDelay: `${index * 0.06}s`,
        bgcolor: featured ? c.page : c.paper,
        ...(featured ? { borderColor: c.pageEdge } : null),
        backgroundImage: c.mode === 'dark'
          ? `radial-gradient(ellipse 90% 60% at 50% 0%, ${alpha(c.accent, featured ? 0.1 : 0.07)} 0%, transparent 70%)`
          : `radial-gradient(ellipse 90% 60% at 50% 0%, ${alpha('#ffffff', 0.7)} 0%, transparent 70%)`,
        boxShadow: c.mode === 'dark'
          ? `0 1px 0 ${alpha('#fff', 0.03)} inset, 0 8px 24px ${alpha('#000', 0.35)}`
          : `0 1px 2px ${alpha('#3c230a', 0.12)}, 0 8px 20px ${alpha('#3c230a', 0.10)}`,
        transition: 'transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease',
        '@media (hover: hover)': {
          '&:hover': {
            transform: 'translateY(-2px)',
            borderColor: alpha(c.accent, 0.6),
            boxShadow: c.mode === 'dark'
              ? `0 10px 28px ${alpha('#000', 0.45)}, 0 0 24px ${alpha(c.accent, 0.12)}`
              : `0 10px 24px ${alpha('#3c230a', 0.16)}`,
          },
        },
        '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
      }}
    >
      {/* The wax pin holding the notice to the board, in the genre's colour. */}
      <Box aria-hidden="true" sx={{
        position: 'absolute', top: -9, left: '50%', ml: '-9px', width: 18, height: 18, borderRadius: '50%',
        background: `radial-gradient(circle at 35% 30%, ${alpha('#fff', 0.45)} 0%, ${genre.color} 45%, ${alpha('#000', 0.35)} 100%)`,
        boxShadow: `0 2px 3px ${alpha('#000', 0.4)}`,
      }} />
      <CardActionArea
        onClick={open}
        aria-label={`Open ${story.title}`}
        sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'stretch', justifyContent: 'flex-start', p: { xs: 4, md: 6 }, pb: 3, borderRadius: 'inherit' }}
      >
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, mb: 2, minHeight: 22 }}>
          <Typography component="span" sx={{ ...label, display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <span aria-hidden="true">{genre.icon}</span>{story.genre}
          </Typography>
          {status && <Tag tone={status.tone}>{status.label}</Tag>}
        </Box>

        <Typography variant="h4" component={titleComponent} sx={{
          fontSize: featured ? { xs: '1.45rem', md: '1.6rem' } : '1.3rem', lineHeight: 1.25, mb: 2,
          overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box',
          WebkitLineClamp: 2, WebkitBoxOrient: 'vertical',
        }}>
          {story.title}
        </Typography>

        {situation ? (
          <Typography sx={{
            fontStyle: 'italic', color: 'text.secondary', fontSize: featured ? '1.0625rem' : '1rem', lineHeight: 1.55,
            overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box',
            WebkitLineClamp: featured ? 4 : 2, WebkitBoxOrient: 'vertical', mb: 3,
          }}>
            “{situation}”
          </Typography>
        ) : (
          <Typography sx={{ fontStyle: 'italic', color: 'text.secondary', fontSize: '1rem', mb: 3 }}>
            {noSituationLine}
          </Typography>
        )}

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 'auto', color: 'text.secondary', fontFamily: fonts.ui, fontSize: '0.875rem', fontVariantNumeric: 'lining-nums' }}>
          <D20 size={16} color={c.accentLabel} />
          <span>{turns === 1 ? '1 turn' : `${turns} turns`}</span>
          <span aria-hidden="true">·</span>
          <span>{finished ? 'finished' : 'played'} {lastPlayedLabel(story.updatedAt)}</span>
        </Box>
      </CardActionArea>

      {/* Footer — outside the action area, so its buttons are not nested
          inside another button. The featured tale's Continue is the filled,
          full-width button: the one obvious thing to press. */}
      <Box sx={{
        display: 'flex', alignItems: 'center', gap: 2,
        justifyContent: featured ? 'flex-start' : 'flex-end',
        px: { xs: 4, md: 6 }, py: 2, borderTop: `1px dashed ${c.rule}`,
      }}>
        {/* A finished tale is read, not continued: the play screen is its
            transcript, with Bookify one tap away. */}
        <Button
          variant={featured ? 'contained' : 'outlined'}
          startIcon={finished ? <ReadIcon /> : <PlayIcon />}
          onClick={open}
          sx={{ minHeight: 44, px: 3, ...(featured ? { flex: 1, maxWidth: { md: 280 } } : null) }}
        >
          {finished ? 'Read' : 'Continue'}
        </Button>
        {featured && <Box sx={{ flex: { xs: 0, md: 1 } }} />}
        {/* Icon-only, and there is one per card — so the name has to carry
            the title, or a screen-reader user hears "Delete" four times. */}
        <IconButton
          aria-label={`Delete ${story.title}`}
          onClick={() => onDelete(story)}
          disabled={deleting}
          sx={{
            width: 44, height: 44, color: 'text.secondary', flexShrink: 0,
            '@media (hover: hover)': { '&:hover': { color: c.tone.bad, bgcolor: alpha(c.tone.bad, 0.08) } },
          }}
        >
          <DeleteIcon fontSize="small" />
        </IconButton>
      </Box>
    </Card>
  );
}

function StoryList() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { notify } = useToast();
  const c = theme.palette.candle;

  const [stories, setStories] = useState([]);
  const [loading, setLoading] = useState(true);
  // `loadError` gates the whole shelf (GeekErrorState replaces the grid/empty
  // card, with a real retry) — distinct from the transient failures below,
  // which are fire-and-forget toasts.
  const [loadError, setLoadError] = useState('');
  const [deletingStory, setDeletingStory] = useState(false);
  const [storyToDelete, setStoryToDelete] = useState(null);

  useEffect(() => {
    if (user && user.id) loadStories();
    else if (user === null) setLoading(false);
    // Depend on the id, not the object: a fresh user reference per render would
    // re-fire this load forever (see StoryPlay, 2026-09-05).
  }, [user?.id]);

  const loadStories = async () => {
    try {
      if (!user || !user.id) { setLoadError('Authentication required'); setLoading(false); return; }
      setLoadError('');
      const response = await api.get(`/stories/user/${user.id}`);
      setStories(response.data);
    } catch (err) {
      setLoadError(err.message || 'Failed to load stories');
      console.error('Error loading stories:', err);
    } finally {
      setLoading(false);
    }
  };

  // A delete is a move to Recently deleted (S-D5): restorable for 30 days,
  // and the toast offers Undo for the mis-tap this exists for.
  const handleUndoDelete = async (story) => {
    try {
      await api.post(`/stories/${story._id}/restore`);
      await loadStories();
      notify(`"${story.title}" is back on the table.`, { tone: 'success' });
    } catch (err) {
      notify(err.message || 'Could not restore the tale', { tone: 'error' });
    }
  };

  const handleDeleteStory = async (story) => {
    if (!user || !user.id) { notify('Authentication required', { tone: 'error' }); return; }
    if (!story) return;
    setDeletingStory(true);
    try {
      await api.delete(`/stories/${story._id}`);
      await loadStories();
      setStoryToDelete(null);
      notify(`"${story.title}" moved to Recently deleted.`, {
        tone: 'info',
        action: (
          <Button color="inherit" size="small" onClick={() => handleUndoDelete(story)} sx={{ minHeight: 44 }}>
            Undo
          </Button>
        ),
      });
    } catch (err) {
      notify(err.message || 'Failed to delete story', { tone: 'error' });
    } finally {
      setDeletingStory(false);
    }
  };

  // One way to begin a tale: the Set the Scene page (overnight 2026-11-29 —
  // the New Tale dialog that used to open here was a second, quieter copy of
  // it). The FAB is the create action below `md`; the header button at `md`+.
  const beginTale = () => navigate('/create');
  useGeekPrimaryAction({
    label: 'New Tale',
    icon: <AddIcon sx={{ fontSize: 26 }} />,
    onClick: beginTale,
  });

  if (loading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '50vh' }}>
        <CircularProgress aria-label="Loading your tales" />
      </Box>
    );
  }

  const label = {
    fontFamily: fonts.ui, fontWeight: 700, fontSize: '0.75rem', letterSpacing: '0.16em',
    textTransform: 'uppercase', color: c.accentLabel,
  };

  // The list arrives newest-played first (getUserStories sorts on
  // updatedAt), so the first tale that is not finished is the one the player
  // most likely opened the app to carry on: it leads, with the filled button.
  const featured = stories.find((s) => s.status !== 'completed') || null;
  const others = featured ? stories.filter((s) => s !== featured) : stories;

  return (
    <Box>
      {/* Below `md` the top bar already says "Your Tales", so the page title
          is kept for screen readers only (UX review #11). */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4, mb: { xs: 0, md: 6 }, mt: { xs: 0, md: 2 } }}>
        <Typography variant="h2" component="h1" sx={{
          fontSize: { xs: '1.6rem', md: '2rem' },
          [theme.breakpoints.down('md')]: {
            // px strings: a bare 1 in sx is 100%, and m: -1 is a spacing step.
            position: 'absolute', width: '1px', height: '1px', p: 0, m: '-1px', overflow: 'hidden',
            clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: 0,
          },
        }}>
          Your Tales
        </Typography>
        <Button
          variant="contained"
          startIcon={<AddIcon />}
          onClick={beginTale}
          sx={{ display: { xs: 'none', md: 'inline-flex' }, flexShrink: 0, minHeight: 44, px: 5 }}
        >
          New Tale
        </Button>
      </Box>

      {loadError ? (
        <Card sx={{ textAlign: 'center', py: 12, px: 4 }}>
          <GeekErrorState
            error={loadError}
            onRetry={loadStories}
            title="The shelves won't open"
            description="Something kept the library from answering. Try again."
          />
        </Card>
      ) : stories.length === 0 ? (
        <Box sx={{
          mt: { xs: 2, md: 0 },
          textAlign: 'center', py: { xs: 12, md: 16 }, px: 4, borderRadius: '8px',
          border: `2px dashed ${c.rule}`, bgcolor: alpha(c.paper, 0.6),
        }}>
          <GeekEmptyState
            icon={<D20 size={72} value={20} color={c.accent} fill={alpha(c.accent, 0.08)} strokeWidth={0.9} sx={{ mx: 'auto' }} />}
            title="No tale on the table yet"
            titleSx={{ fontFamily: fonts.display, fontWeight: 700, fontSize: '1.35rem' }}
            description="Pull up a chair. Describe a place, a person, or a trouble, and the Game Master will set the scene."
            descriptionSx={{ maxWidth: 420, mx: 'auto', fontSize: '1.0625rem', color: 'text.secondary' }}
            action={
              <Button variant="contained" startIcon={<AddIcon />} onClick={beginTale} sx={{ minHeight: 44, px: 5 }}>
                Begin your first tale
              </Button>
            }
          />
        </Box>
      ) : (
        <>
          {featured && (
            <Box component="section" aria-labelledby="sg-pick-up" sx={{ maxWidth: { md: 720 } }}>
              <Typography id="sg-pick-up" component="p" sx={{ ...label, mt: { xs: 2, md: 0 }, mb: 4 }}>
                Pick up where you left off
              </Typography>
              <TaleCard
                story={featured}
                featured
                onDelete={setStoryToDelete}
                deleting={deletingStory}
              />
            </Box>
          )}

          {others.length > 0 && (
            <Box component="section" aria-labelledby="sg-other-tales" sx={{ mt: featured ? { xs: 8, md: 10 } : { xs: 2, md: 0 } }}>
              {featured && (
                <Typography id="sg-other-tales" component="h2" sx={{ ...label, mb: 4 }}>
                  Other tales
                </Typography>
              )}
              <Grid container spacing={{ xs: 4, md: 6 }}>
                {others.map((story, i) => (
                  <Grid item xs={12} sm={6} lg={4} key={story._id}>
                    <TaleCard
                      story={story}
                      index={i + 1}
                      titleComponent={featured ? 'h3' : 'h2'}
                      onDelete={setStoryToDelete}
                      deleting={deletingStory}
                    />
                  </Grid>
                ))}
              </Grid>
            </Box>
          )}
        </>
      )}

      {/* The way to a tale deleted by mistake — shown even when the shelf is
          empty, since deleting the only tale is exactly when it is needed. */}
      {!loadError && (
        <Box sx={{ mt: { xs: 6, md: 8 }, textAlign: 'center' }}>
          <Button component={RouterLink} to="/deleted" sx={{ minHeight: 44, color: 'text.secondary', fontFamily: fonts.ui }}>
            Recently deleted
          </Button>
        </Box>
      )}

      {/* Delete confirmation — `mode="window"` on purpose: two lines of "are
          you sure" do not earn the whole screen, on any width. */}
      <CodexDialog
        open={!!storyToDelete}
        onClose={() => setStoryToDelete(null)}
        title="Delete This Tale?"
        mode="window"
        maxWidth="xs"
        primaryAction={
          <Button
            onClick={() => handleDeleteStory(storyToDelete)}
            variant="contained" color="error"
            disabled={deletingStory}
          >
            {deletingStory ? 'Deleting…' : 'Delete'}
          </Button>
        }
        secondaryAction={
          <Button onClick={() => setStoryToDelete(null)} sx={{ color: 'text.secondary' }}>Spare It</Button>
        }
      >
        <Typography variant="body1" sx={{ mb: 1 }}>
          "{storyToDelete?.title}" moves to Recently deleted.
        </Typography>
        <Typography variant="body2" color="text.secondary">
          It can be restored from there for 30 days. After that it is gone for good.
        </Typography>
      </CodexDialog>

    </Box>
  );
}

export default StoryList;
