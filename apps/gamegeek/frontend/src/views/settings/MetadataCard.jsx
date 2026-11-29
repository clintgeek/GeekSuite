/**
 * Settings, "Metadata" card: one line of counts, a line only if a provider
 * is switched off, and a button to run the enrichment worker now (DOCS/METADATA_ENRICHMENT.md). The
 * status only polls while the worker is running (useMetadataStatus) — when
 * a run finishes, the library queries refetch so new covers and details
 * show up without a reload.
 */
import React, { useCallback, useState } from 'react';
import { Box, Button, CircularProgress, Typography } from '@mui/material';
import { PlayArrow as RunIcon } from '@mui/icons-material';
import { useApolloClient } from '@apollo/client';
import { useToast } from '@geeksuite/ui';
import { runEnrich } from '../../api/rest';
import { useMetadataStatus } from '../../hooks/useMetadataEnrichment';
import { relativeInstantInSentence } from '../../utils/dates';
import SettingsCard from './SettingsCard';
import { resetLibraryLists } from '../../graphql/cachePolicies';

const STATS = [
  ['matched', 'matched'],
  ['pending', 'waiting'],
  ['noMatch', 'no match'],
  ['ambiguous', 'need a choice'],
  ['error', 'failed'],
];

const PROVIDER_LABELS = { steam: 'Steam', igdb: 'IGDB', rawg: 'RAWG' };

/**
 * The counts as one line: "640 matched · 3 waiting · 2 no match". Matched
 * always shows; the rest only when there are any. (2026-11-29: was five
 * scoreboard tiles and a row of provider chips, a server panel's worth of
 * chrome for a card most visits only glance at.)
 */
export function countsLine(counts = {}) {
  return STATS.filter(([key], i) => i === 0 || (counts[key] ?? 0) > 0)
    .map(([key, label]) => `${counts[key] ?? 0} ${label}`)
    .join(' · ');
}

/** Only a provider that is OFF is worth a line; all on says nothing. */
export function providersOffLine(providers = {}) {
  const off = Object.keys(PROVIDER_LABELS).filter((id) => !providers[id]);
  if (!off.length) return null;
  const names = off.map((id) => PROVIDER_LABELS[id]);
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${list} ${names.length === 1 ? 'is' : 'are'} off until ${names.length === 1 ? 'its key is' : 'their keys are'} added to GameGeek.`;
}

export default function MetadataCard() {
  const client = useApolloClient();
  const { notify } = useToast();
  const [starting, setStarting] = useState(false);

  const refetchLibrary = useCallback(
    () => {
      // A finished run changed covers and details across the library: drop the
      // cached lists (they reload fresh) rather than refetch page 1 over them.
      resetLibraryLists(client);
      return client.refetchQueries({ include: ['GetGameShelves', 'GetGameProfile'] });
    },
    [client]
  );
  const { status, error, reload } = useMetadataStatus({ onFinished: refetchLibrary });

  const handleRun = async () => {
    setStarting(true);
    try {
      await runEnrich();
      await reload();
    } catch (err) {
      notify(err?.message || "Couldn't start the metadata run.", { tone: 'error' });
    } finally {
      setStarting(false);
    }
  };

  const counts = status?.counts || {};
  const providers = status?.providers || { steam: true, igdb: false, rawg: false };
  const running = Boolean(status?.running);
  const offLine = providersOffLine(providers);

  return (
    <SettingsCard
      id="metadata"
      title="Metadata & covers"
      description="Covers, descriptions, genres and tags, looked up for every new game. It never overwrites what you've entered."
    >
      {error ? (
        <Typography sx={{ fontSize: '0.8125rem', color: 'error.main', mb: 1.5 }} data-testid="metadata-error">
          {error}
        </Typography>
      ) : null}

      <Typography data-testid="metadata-counts" sx={{ fontSize: '0.875rem', color: 'text.primary', fontVariantNumeric: 'tabular-nums' }}>
        {countsLine(counts)}
      </Typography>

      {offLine ? (
        <Typography data-testid="metadata-providers-off" sx={{ fontSize: '0.75rem', color: 'text.secondary', mt: 0.5, lineHeight: 1.6 }}>
          {offLine}
        </Typography>
      ) : null}

      <Button
        variant="contained"
        startIcon={<RunIcon />}
        onClick={handleRun}
        disabled={running || starting}
        sx={{ mt: 1.5 }}
      >
        {running ? 'Running…' : starting ? 'Starting…' : 'Run now'}
      </Button>

      {running ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5 }} data-testid="metadata-running">
          <CircularProgress size={18} aria-label="Looking up metadata" />
          <Typography sx={{ fontSize: '0.875rem', color: 'text.secondary' }}>
            Looking things up{Number.isFinite(status?.queued) ? ` — ${status.queued} left` : ''}…
          </Typography>
        </Box>
      ) : null}

      {status?.lastRunAt ? (
        <Typography sx={{ fontSize: '0.75rem', color: 'text.secondary', mt: 1.5 }}>
          Last ran {relativeInstantInSentence(status.lastRunAt)}
        </Typography>
      ) : null}
    </SettingsCard>
  );
}
