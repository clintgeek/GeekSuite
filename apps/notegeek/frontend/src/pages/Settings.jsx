import React, { useState } from 'react';
import {
    Box,
    Typography,
    Paper,
    List,
    ListItem,
    ListItemButton,
    ListItemIcon,
    ListItemText,
    Slider,
    Switch,
    TextField,
    Button,
    useTheme,
    alpha,
} from '@mui/material';
// Deep-import (see MarkdownEditor.jsx for why) instead of the
// '@mui/icons-material' barrel.
import ThemeIcon from '@mui/icons-material/Brightness4Outlined';
import LightIcon from '@mui/icons-material/Brightness7Outlined';
import LogoutIcon from '@mui/icons-material/LogoutOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import TuneIcon from '@mui/icons-material/TuneOutlined';
import OneOnOneIcon from '@mui/icons-material/ForumOutlined';
import AccountIcon from '@mui/icons-material/PersonOutlined';
import FontSizeIcon from '@mui/icons-material/TextFields';
import SketchIcon from '@mui/icons-material/GestureOutlined';
import { useAppPreferences, useUser } from '@geeksuite/user';
import { normalizeTag } from '@geeksuite/tags';
import { DEFAULT_ONE_ON_ONE_TAG, oneOnOneRoot } from '../utils/oneOnOne';
import { EDITOR_FONT_MAX, EDITOR_FONT_MIN, editorFontSize as readEditorFontSize } from '../utils/editorFontSize';
import useAuthStore from '../store/authStore';
import { useThemeMode } from '../theme/ThemeModeProvider';

function SettingsSection({ title, children }) {
    return (
        <Box sx={{ mb: 3 }}>
            <Typography
                variant="overline"
                sx={{
                    display: 'block',
                    color: 'text.muted',
                    mb: 1,
                    px: 0.5,
                }}
            >
                {title}
            </Typography>
            <Paper
                elevation={0}
                sx={{
                    borderRadius: 3,
                    overflow: 'hidden',
                }}
            >
                <List disablePadding>
                    {children}
                </List>
            </Paper>
        </Box>
    );
}

function SettingsRow({ icon, primary, secondary, action, onClick, divider = true }) {
    const theme = useTheme();

    return (
        <ListItem
            onClick={onClick}
            sx={{
                px: 2.5,
                py: 1.75,
                cursor: onClick ? 'pointer' : 'default',
                transition: 'background 150ms ease',
                borderBottom: divider ? `1px solid ${alpha(theme.palette.divider, 0.5)}` : 'none',
                '&:hover': onClick ? {
                    bgcolor: alpha(theme.palette.text.primary, 0.02),
                } : {},
                '&:last-child': { borderBottom: 'none' },
            }}
        >
            <ListItemIcon sx={{ minWidth: 40 }}>
                {icon}
            </ListItemIcon>
            <ListItemText
                primary={primary}
                secondary={secondary}
                primaryTypographyProps={{
                    fontWeight: 600,
                    fontSize: '0.875rem',
                }}
                secondaryTypographyProps={{
                    fontSize: '0.75rem',
                    mt: 0.25,
                }}
            />
            {action}
        </ListItem>
    );
}

function Settings() {
    const { logout, user } = useAuthStore();
    const { mode, toggleMode } = useThemeMode();
    const { reset } = useUser();
    const { preferences: appPrefs, updateAppPreferences } = useAppPreferences('notegeek');
    const editorFontSize = readEditorFontSize(appPrefs?.editorFontSize);
    const theme = useTheme();
    const isDark = mode === 'dark';
    // Rarely-changed settings, one tap away (overnight 2026-11-29).
    const [showMore, setShowMore] = useState(false);

    const handleFontSizeChange = async (_event, newValue) => {
        await updateAppPreferences({ editorFontSize: newValue });
    };

    // Automatic sketch transcription (DOCS/AUTO_TRANSCRIBE_SPEC.md): ON unless
    // switched off (Chef, 2026-11-14). The gateway reads the same flag before
    // it sends a page anywhere. Convert works either way.
    const autoTranscribe = appPrefs?.autoTranscribeSketches !== false;
    const handleAutoTranscribeToggle = async (event) => {
        await updateAppPreferences({ autoTranscribeSketches: event.target.checked });
    };

    // Where 1:1s live (DOCS/ONE_ON_ONE_SPEC.md req 6). An empty or unusable
    // value goes back to the default; existing notes are never re-tagged.
    const oneOnOneTag = oneOnOneRoot(appPrefs);
    const handleOneOnOneTag = async (event) => {
        const next = normalizeTag(event.target.value) || DEFAULT_ONE_ON_ONE_TAG;
        event.target.value = next;
        if (next !== oneOnOneTag) await updateAppPreferences({ oneOnOneTag: next });
    };

    const handleLogout = async () => {
        reset();
        await logout();
    };

    return (
        <Box sx={{ maxWidth: 560, mx: 'auto', py: { xs: 2, sm: 3 }, px: { xs: 0.5, sm: 1 } }}>
            <Typography
                variant="h3"
                sx={{
                    fontFamily: 'inherit',
                    fontWeight: 600,
                    fontSize: { xs: '1.5rem', sm: '1.75rem' },
                    color: 'text.primary',
                    mb: 3,
                }}
            >
                Settings
            </Typography>

            {/* Account */}
            {user && (
                <SettingsSection title="Account">
                    <SettingsRow
                        icon={<AccountIcon sx={{ fontSize: 20, color: 'primary.main' }} />}
                        primary={user.name || user.email}
                        secondary={user.email || 'GeekSuite account'}
                        divider={false}
                    />
                </SettingsSection>
            )}

            {/* Appearance */}
            <SettingsSection title="Appearance">
                <SettingsRow
                    icon={isDark
                        ? <LightIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
                        : <ThemeIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
                    }
                    primary="Dark mode"
                    secondary={isDark ? 'Currently using dark theme' : 'Currently using light theme'}
                    action={
                        <Switch
                            edge="end"
                            checked={isDark}
                            onChange={toggleMode}
                            inputProps={{ 'aria-label': 'Dark mode' }}
                            sx={{
                                '& .MuiSwitch-switchBase.Mui-checked': {
                                    color: 'primary.main',
                                },
                                '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': {
                                    backgroundColor: 'primary.main',
                                },
                            }}
                        />
                    }
                />
                <SettingsRow
                    icon={<FontSizeIcon sx={{ fontSize: 20, color: 'text.secondary' }} />}
                    primary={`Editor font size: ${editorFontSize}px`}
                    secondary="Applies to the typed-note editor"
                    action={
                        <Slider
                            value={editorFontSize}
                            onChange={handleFontSizeChange}
                            min={EDITOR_FONT_MIN}
                            max={EDITOR_FONT_MAX}
                            step={1}
                            valueLabelDisplay="auto"
                            aria-label="Editor font size"
                            sx={{ width: 120 }}
                        />
                    }
                    divider={false}
                />
            </SettingsSection>

            {/* Sketches */}
            <SettingsSection title="Handwriting">
                <SettingsRow
                    icon={<SketchIcon sx={{ fontSize: 20, color: 'text.secondary' }} />}
                    primary="Make handwriting searchable automatically"
                    secondary={autoTranscribe
                        ? 'On — about 90 seconds after you stop writing, the page is sent to OpenRouter to read the handwriting. Your writing is never changed.'
                        : 'Off — handwriting is only read when you use Convert handwriting to text'}
                    action={
                        <Switch
                            edge="end"
                            checked={autoTranscribe}
                            onChange={handleAutoTranscribeToggle}
                            inputProps={{ 'aria-label': 'Make handwriting searchable automatically' }}
                            sx={{
                                '& .MuiSwitch-switchBase.Mui-checked': {
                                    color: 'primary.main',
                                },
                                '& .MuiSwitch-switchBase.Mui-checked + .MuiSwitch-track': {
                                    backgroundColor: 'primary.main',
                                },
                            }}
                        />
                    }
                    divider={false}
                />
            </SettingsSection>

            {/* More: settings set up once and then left alone. The 1:1 tag is
                a raw tag path that only matters to whoever files 1:1s; it was
                shown to everyone. "Security · Managed by GeekSuite" and
                "NoteGeek v1.0" were rows that did nothing and are gone
                (overnight 2026-11-29). */}
            <Box sx={{ mb: 3 }}>
                <Paper elevation={0} sx={{ borderRadius: 3, overflow: 'hidden' }}>
                    {/* No <List> round it: a list whose only child is a button
                        is not a list (axe `list`). */}
                    <Box>
                        <ListItemButton
                            onClick={() => setShowMore((v) => !v)}
                            aria-expanded={showMore}
                            aria-controls="settings-more"
                            data-settings-more=""
                            sx={{ px: 2.5, py: 1.75, minHeight: 44 }}
                        >
                            <ListItemIcon sx={{ minWidth: 40 }}>
                                <TuneIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
                            </ListItemIcon>
                            <ListItemText
                                primary="More settings"
                                primaryTypographyProps={{ fontWeight: 600, fontSize: '0.875rem' }}
                            />
                            <ExpandMore
                                aria-hidden
                                sx={{
                                    color: 'text.secondary',
                                    transform: showMore ? 'rotate(180deg)' : 'none',
                                    transition: 'transform 150ms ease',
                                    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
                                }}
                            />
                        </ListItemButton>
                    </Box>
                </Paper>
            </Box>

            {showMore ? (
                <Box id="settings-more">
                    <SettingsSection title="1:1s">
                        <SettingsRow
                            icon={<OneOnOneIcon sx={{ fontSize: 20, color: 'text.secondary' }} />}
                            primary="1:1 tag"
                            secondary="Each person is a tag under this one, and their 1:1s carry it"
                            action={
                                <TextField
                                    size="small"
                                    defaultValue={oneOnOneTag}
                                    key={oneOnOneTag}
                                    onBlur={handleOneOnOneTag}
                                    onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); }}
                                    inputProps={{ 'aria-label': '1:1 tag', 'data-testid': 'one-on-one-tag', maxLength: 80, autoCapitalize: 'none', spellCheck: false }}
                                    sx={{ width: 160 }}
                                />
                            }
                            divider={false}
                        />
                    </SettingsSection>
                </Box>
            ) : null}

            {/* Sign out */}
            <Button
                variant="outlined"
                color="error"
                startIcon={<LogoutIcon sx={{ fontSize: 18 }} />}
                onClick={handleLogout}
                fullWidth
                sx={{
                    py: 1.25,
                    borderRadius: 2.5,
                    fontSize: '0.875rem',
                    borderWidth: 1.5,
                    '&:hover': {
                        borderWidth: 1.5,
                        bgcolor: alpha(theme.palette.error.main, 0.04),
                    },
                }}
            >
                Sign out
            </Button>
        </Box>
    );
}

export default Settings;