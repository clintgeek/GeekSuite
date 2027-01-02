import React, { useState, useEffect } from 'react';
import {
  Typography,
  Box,
  IconButton,
  Chip,
  ButtonBase,
  CircularProgress,
  Collapse,
  TextField,
  Button
} from '@mui/material';
import { useTheme, alpha } from '@mui/material/styles';
import {
  Refresh as RefreshIcon,
  ExpandMore as ExpandIcon,
  Send as SendIcon,
  CalendarToday as WeekIcon,
  Chat as ChatIcon,
  AutoAwesome as NotesIcon
} from '@mui/icons-material';
import { localDateStringDaysAgo } from '@geeksuite/utils';
import { insightsService } from '../../services/insightsService.js';
import { errorMessage } from '../../utils/errorMessage.js';
import { AINoteFooter, AI_NOTES_NAME, lastDaysSource } from '../Reports/aiNotes.jsx';
import { LabelPanel, Rule } from '../primitives';
import { tonalColors } from '../../theme/theme.jsx';


/**
 * The sentence the backend sends with `ok: false`. Kept here as the local
 * default for the rare case a response omits it — never assembled from an
 * HTTP status or a provider name, neither of which is the user's business.
 */
const UNAVAILABLE_TEXT = 'The assistant isn’t available right now.';

// What the server writes in place of a note when there was nothing to
// summarise (backend and gateway each have their own wording).
const EMPTY_NOTE = /^(No data found\.|No nutrition logs were found)/;

// The weekly note reads the food report for these days and nothing else.
const WEEK_DAYS = 7;

/** The one AI surface in the app: a note on the week's food, and Ask. */
const AIInsightsCard = () => {
  const theme = useTheme();
  const tonal = tonalColors(theme);
  const isDark = theme.palette.mode === 'dark';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('week'); // 'week' or 'chat'
  const [insight, setInsight] = useState(null);
  // Collapsed by default, and NOTHING is fetched until it's opened (Chef,
  // 2026-09-27: "hide the AI INSIGHTS and don't pull them unless you expand
  // its container"). Every Home load used to spend an AI call here.
  const [expanded, setExpanded] = useState(false);

  // Chat state
  const [chatMessage, setChatMessage] = useState('');
  const [chatHistory, setChatHistory] = useState([]);
  const [chatLoading, setChatLoading] = useState(false);

  useEffect(() => {
    if (expanded) loadInsight(activeTab);
  }, [activeTab, expanded]);

  const loadInsight = async (type) => {
    if (type === 'chat') return; // Chat doesn't auto-load

    setLoading(true);
    setError(null);

    try {
      // `start` is the local calendar day: without it the server counts
      // back from its own today, which is UTC.
      const data = await insightsService.getWeeklyReport({ days: WEEK_DAYS, start: localDateStringDaysAgo(WEEK_DAYS - 1) });
      // `ok: false` is the assistant saying "not right now" — a 200 with a
      // sentence to show, not an error. Rendering it through `error` would
      // put a red line and a Try Again button in front of a normal, expected
      // condition (the free tier having a day, or the daily cap being hit).
      // The `error` branch is now only for a genuinely broken request.
      setInsight(data);
    } catch (err) {
      setError(errorMessage(err, 'Couldn’t load these notes. Try again.'));
    } finally {
      setLoading(false);
    }
  };

  const handleSendChat = async () => {
    if (!chatMessage.trim() || chatLoading) return;

    const userMessage = chatMessage.trim();
    setChatMessage('');
    setChatLoading(true);

    // Add user message to history
    const newHistory = [...chatHistory, { role: 'user', content: userMessage }];
    setChatHistory(newHistory);

    try {
      const response = await insightsService.chat(userMessage, chatHistory);
      // The coach has no deterministic fallback, so an unavailable model comes
      // back as `{ ok: false, message }` at HTTP 200. Show that sentence in
      // the thread; it says what happened without naming an API.
      setChatHistory([...newHistory, {
        role: 'assistant',
        content: response?.ok === false
          ? (response.message || UNAVAILABLE_TEXT)
          : response.content
      }]);
    } catch (err) {
      setChatHistory([...newHistory, { role: 'assistant', content: errorMessage(err, 'I couldn’t answer that just now. Try again.') }]);
    } finally {
      setChatLoading(false);
    }
  };

  const tabs = [
    { id: 'week', label: 'This week', icon: WeekIcon },
    { id: 'chat', label: 'Ask', icon: ChatIcon }
  ];

  const stripFormatting = (text = '') => text.replace(/\*\*(.*?)\*\*/g, '$1');

  const renderInsightContent = (text = '') => {
    const lines = text.split('\n');
    const blocks = [];
    let currentList = null;

    const pushList = () => {
      if (currentList && currentList.length) {
        blocks.push({ type: 'list', items: currentList });
        currentList = null;
      }
    };

    lines.forEach(line => {
      const trimmed = line.trim();
      if (!trimmed) {
        pushList();
        blocks.push({ type: 'spacer' });
        return;
      }

      const bulletMatch = trimmed.match(/^[-*]\s+(.*)/);
      const numberedMatch = trimmed.match(/^\d+\.\s+(.*)/);

      if (bulletMatch || numberedMatch) {
        if (!currentList) currentList = [];
        currentList.push(stripFormatting((bulletMatch || numberedMatch)[1]));
      } else {
        pushList();
        blocks.push({ type: 'paragraph', text: stripFormatting(trimmed) });
      }
    });

    pushList();

    return blocks
      .filter(block => block.type !== 'spacer' || blocks.filter(b => b.type !== 'spacer').length)
      .map((block, idx) => {
        if (block.type === 'paragraph') {
          return (
            <Typography
              key={`p-${idx}`}
              variant="body2"
              sx={{ color: theme.palette.text.primary, lineHeight: 1.7, mb: 1 }}
            >
              {block.text}
            </Typography>
          );
        }
        if (block.type === 'list') {
          return (
            <Box
              key={`list-${idx}`}
              component="ul"
              sx={{
                pl: 3,
                mb: 1.5,
                color: theme.palette.text.primary,
                '& li': {
                  fontSize: '0.9rem',
                  lineHeight: 1.6,
                  mb: 0.5
                }
              }}
            >
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx}>{item}</li>
              ))}
            </Box>
          );
        }
        return <Box key={`spacer-${idx}`} sx={{ height: 8 }} />;
      });
  };

  const accentColor = theme.palette.primary.main;

  // One closed row on Today: commentary nobody asked for stays shut until
  // somebody does. Opened, it holds the two chips, Refresh, then the note.
  return (
    <LabelPanel sx={{ py: expanded ? { xs: 4, sm: 5 } : { xs: 1, sm: 1 } }}>
      <Box component="h2" sx={{ m: 0 }}>
        <ButtonBase
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          sx={{
            width: '100%',
            minHeight: 48,
            justifyContent: 'flex-start',
            textAlign: 'left',
            gap: 2.5,
            borderRadius: '8px',
            fontFamily: 'inherit',
            fontSize: '1.0625rem',
            fontWeight: 700,
            color: 'text.primary',
            '&:focus-visible': { outline: `3px solid ${theme.palette.primary.main}`, outlineOffset: -3 },
          }}
        >
          <Box
            component="span"
            aria-hidden
            sx={{
              width: 28,
              height: 28,
              flexShrink: 0,
              borderRadius: '9px',
              display: 'inline-grid',
              placeItems: 'center',
              bgcolor: tonal.bg,
              color: tonal.ink,
            }}
          >
            <NotesIcon sx={{ fontSize: 16 }} />
          </Box>
          <Box component="span" sx={{ flexGrow: 1, minWidth: 0 }}>{AI_NOTES_NAME}</Box>
          <ExpandIcon aria-hidden sx={{ fontSize: 22, transform: expanded ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }} />
        </ButtonBase>
      </Box>

      <Collapse in={expanded} unmountOnExit>
        {/* The chips: 44px tall wherever a finger is the pointer or the
            screen is phone/tablet sized; 32px only for a mouse from md up. */}
        <Box sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1.5,
          alignItems: 'center',
          pt: 2,
          pb: 0.5,
        }}>
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <Chip
                key={tab.id}
                icon={<Icon sx={{ fontSize: 16 }} />}
                label={tab.label}
                onClick={() => setActiveTab(tab.id)}
                size="small"
                sx={{
                  fontWeight: 600,
                  fontSize: '0.875rem',
                  height: { xs: 44, md: 32 },
                  px: 0.5,
                  '@media (pointer: coarse)': { height: 44 },
                  backgroundColor: isActive ? tonal.bg : 'transparent',
                  color: isActive ? tonal.ink : theme.palette.text.primary,
                  border: `1px solid ${isActive ? 'transparent' : theme.palette.divider}`,
                  '& .MuiChip-icon': { color: 'inherit' },
                  '&:hover': {
                    backgroundColor: isActive
                      ? tonal.hover
                      : alpha(theme.palette.text.primary, isDark ? 0.08 : 0.04),
                  },
                }}
              />
            );
          })}
          <IconButton
            onClick={() => loadInsight(activeTab)}
            disabled={loading || activeTab === 'chat'}
            aria-label={`Refresh ${tabs.find((t) => t.id === activeTab)?.label || 'notes'}`}
            sx={{ width: 44, height: 44, ml: 'auto' }}
          >
            <RefreshIcon sx={{ fontSize: 20 }} />
          </IconButton>
        </Box>

          <Rule weight="thin" sx={{ mt: 3 }} />

          {/* Content Area */}
          <Box sx={{ pt: 1.5, pb: 0.5, minHeight: 60 }}>
            {activeTab === 'chat' ? (
              /* Chat Interface */
              <Box>
                <Box sx={{
                  maxHeight: 180,
                  overflowY: 'auto',
                  mb: 1.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 1,
                }}>
                  {chatHistory.length === 0 ? (
                    <Typography sx={{ color: theme.palette.text.secondary, fontStyle: 'italic', fontSize: '0.8125rem' }}>
                      I can see your last 30 days of food, weight and blood pressure.
                    </Typography>
                  ) : (
                    chatHistory.map((msg, idx) => (
                      <Box
                        key={idx}
                        sx={{
                          alignSelf: msg.role === 'user' ? 'flex-end' : 'flex-start',
                          maxWidth: '85%',
                          px: 1.5,
                          py: 1,
                          // A reply is a grey bubble on the left; the
                          // question is a tinted one on the right.
                          borderRadius: '12px',
                          bgcolor: msg.role === 'user'
                            ? tonal.bg
                            : alpha(theme.palette.text.primary, isDark ? 0.08 : 0.05),
                        }}
                      >
                        <Typography sx={{
                          color: theme.palette.text.primary,
                          whiteSpace: 'pre-wrap',
                          fontSize: '0.8125rem',
                        }}>
                          {msg.content}
                        </Typography>
                      </Box>
                    ))
                  )}
                  {chatLoading && (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <CircularProgress size={14} />
                      <Typography sx={{ color: theme.palette.text.secondary, fontSize: '0.75rem' }}>
                        Thinking…
                      </Typography>
                    </Box>
                  )}
                </Box>

                <Box sx={{ display: 'flex', gap: 0.75 }}>
                  <TextField
                    fullWidth
                    size="small"
                    placeholder="Ask about your food or weight…"
                    value={chatMessage}
                    onChange={(e) => setChatMessage(e.target.value)}
                    onKeyPress={(e) => e.key === 'Enter' && handleSendChat()}
                    // The gateway refuses a longer one (CHAT_TEXT_MAX).
                    inputProps={{ maxLength: 4000 }}
                    disabled={chatLoading}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        fontSize: '0.9375rem',
                        minHeight: 44,
                      },
                    }}
                  />
                  <IconButton
                    onClick={handleSendChat}
                    disabled={!chatMessage.trim() || chatLoading}
                    aria-label="Send your question"
                    sx={{ width: 44, height: 44 }}
                  >
                    <SendIcon sx={{ fontSize: 18, color: chatMessage.trim() ? accentColor : theme.palette.text.disabled }} />
                  </IconButton>
                </Box>
              </Box>
            ) : loading ? (
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', py: 2 }}>
                <CircularProgress size={18} sx={{ color: accentColor }} />
                <Typography sx={{ ml: 1.5, color: theme.palette.text.secondary, fontSize: '0.8125rem' }}>
                  Reading your logs…
                </Typography>
              </Box>
            ) : error ? (
              <Box sx={{ textAlign: 'center', py: 2 }}>
                <Typography data-testid="ai-notes-error" sx={{ color: theme.palette.text.secondary, fontSize: '0.8125rem', mb: 0.5 }}>
                  {error}
                </Typography>
                <Button
                  size="small"
                  onClick={() => loadInsight(activeTab)}
                  sx={{ textTransform: 'none', fontSize: '0.75rem', minHeight: 44 }}
                >
                  Try again
                </Button>
              </Box>
            ) : insight?.ok === false ? (
              /* Not an error: the assistant is unavailable and said so. One
                 line, in place, with a retry — no red text, no toast. */
              <Box sx={{ textAlign: 'center', py: 2 }}>
                <Typography sx={{ color: theme.palette.text.secondary, fontSize: '0.8125rem', mb: 0.5 }}>
                  {insight.message || UNAVAILABLE_TEXT}
                </Typography>
                <Button
                  size="small"
                  onClick={() => loadInsight(activeTab)}
                  sx={{ textTransform: 'none', fontSize: '0.75rem', minHeight: 44 }}
                >
                  Try again
                </Button>
              </Box>
            ) : EMPTY_NOTE.test((insight?.content || '').trim()) ? (
              <Typography data-testid="ai-notes-empty" sx={{ textAlign: 'center', py: 2, color: theme.palette.text.secondary, fontSize: '0.8125rem' }}>
                Log a few days and I’ll write a note on your week here.
              </Typography>
            ) : insight?.content ? (
              <Box>
                {renderInsightContent(insight.content)}
                <AINoteFooter source={lastDaysSource(WEEK_DAYS, 'food logs')} generatedAt={insight.generatedAt} sx={{ mt: 1 }} />
              </Box>
            ) : (
              <Box sx={{ textAlign: 'center', py: 2 }}>
                <Typography sx={{ color: theme.palette.text.secondary, fontSize: '0.8125rem' }}>
                  Nothing here yet. Tap refresh to try again.
                </Typography>
              </Box>
            )}
          </Box>
        </Collapse>
    </LabelPanel>
  );
};

export default AIInsightsCard;
