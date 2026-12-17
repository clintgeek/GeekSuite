/**
 * One source (`/sources/:id`): every feed's full health record, the places
 * it covers, and its access (paywall, what the feed carries).
 *
 * Who gets which controls (plan "Reader-added sources" → Edit rights; the
 * gateway enforces the same, the UI only hides what it would refuse):
 * - the adder (`canEdit`) or an admin: "Check now" (sets the feeds'
 *   nextPollAt; the worker picks it up within a minute), Edit, and Retire
 *   (or "Bring back"); an admin gets the full status menu instead of Retire;
 * - admins: "On for everyone" (newsSetSourceDefaultOn), and "Added by <name>"
 *   when a reader added it. A non-admin adder sees "Added by you".
 * Everyone else reads.
 *
 * Under the head, the reader's own block in the Source sheet's order and
 * layout (UX review 2026-11-18, finding 5): "In my paper" (newsSetSourceOn),
 * "I subscribe", Priority, then "Recent stories" — the last five headlines
 * and "More from this source →" (Everything filtered to it). The adder's and
 * admins' tools follow under an "At the desk" flag.
 *
 * Every reader gets "I subscribe" (plan "Source sheet"): their own flag,
 * newsSetSourceSubscribed. And "Priority on Today" (★ Favorite / Normal /
 * Less, newsSetSourcePriority): Favorites lead their section, Less sinks. A subscribed source stays in their paper when
 * Free to read is on, paywall or not.
 *
 * Feed details (overnight 2026-11-29): Feeds (every fetch record: HTTP
 * status, failures in a row, the last error), Covers, Access and Notes are
 * the desk's diagnostics, so they sit behind one "Feed details" disclosure
 * under the reader's block. It starts open when a feed needs a look (stale,
 * failing, broken, never fetched), so trouble is never hidden; on a healthy
 * source it starts closed. The header says the status only when it is not
 * the normal "Active".
 *
 * "Skips URLs matching" (pathExclude, feed hygiene) is in Access: shown to
 * anyone when the source has patterns (like Blocked domains, it explains
 * what the paper leaves out), and always to an admin, who changes it through
 * Edit (the gateway takes the field from admins only).
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { Box, Button, ButtonBase, CircularProgress, Link, MenuItem, TextField, Typography } from '@mui/material';
import {
  ArchiveOutlined as RetireIcon,
  EditOutlined as EditIcon,
  ExpandMore as ExpandIcon,
  OpenInNew as OpenIcon,
  Refresh as CheckIcon,
  UnarchiveOutlined as RestoreIcon,
} from '@mui/icons-material';
import { useApolloClient, useMutation, useQuery } from '@apollo/client';
import { Link as RouterLink, useParams } from 'react-router-dom';
import { useToast } from '@geeksuite/ui';
import Column from '../components/Column';
import HealthIndicator from '../components/HealthIndicator';
import InkSwitch from '../components/InkSwitch';
import KindBadge from '../components/KindBadge';
import PaywallBadge from '../components/PaywallBadge';
import PlaceChips from '../components/PlaceChips';
import PriorityControl from '../components/PriorityControl';
import TimeAgo from '../components/TimeAgo';
import { resetArticleLists } from '../graphql/cachePolicies';
import { CHECK_NEWS_SOURCE_NOW, SET_NEWS_SOURCE_DEFAULT_ON, SET_NEWS_SOURCE_ON, SET_NEWS_SOURCE_STATUS, SET_NEWS_SOURCE_SUBSCRIBED } from '../graphql/mutations';
import { SUBSCRIBE_HELP, SheetSwitch } from '../components/SourceSheet';
import { GET_NEWS_ARTICLES, GET_NEWS_PREFS, GET_NEWS_SOURCE } from '../graphql/queries';
import { linkTargetProps, openingPrefs, resolveStoryOpen } from '../utils/openUrl';
import { useTryInOrderVersion } from '../hooks/useTryInOrder';
import { useViewer } from '../hooks/useViewer';
import { GOTHIC, SERIF, flagSx } from '../theme/theme';
import { hostOf } from '../utils/sources';
import { worstHealth } from '../utils/health';
import { relativeTime } from '../utils/dates';
import { CONTENT_LABEL, PAYWALL_LABEL, SECTION_LABEL, SOURCE_STATUSES, STATUS_LABEL, labelFor } from '../utils/vocab';
import SourceFormDialog from './SourceFormDialog';

function SectionFlag({ children, id }) {
  return (
    <Typography id={id} component="h2" sx={{ ...flagSx, color: 'text.primary', borderTop: 2, borderColor: 'text.primary', pt: 2, mt: 8, mb: 3 }}>
      {children}
    </Typography>
  );
}

/** A label/value pair in a definition list. */
function Fact({ label, children }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '180px 1fr' }, columnGap: 4, rowGap: 0.5, py: 1.5, borderBottom: 1, borderColor: 'divider' }}>
      <Box component="dt" sx={{ fontFamily: GOTHIC, fontSize: '0.8125rem', fontWeight: 600, color: 'text.secondary' }}>
        {label}
      </Box>
      <Box component="dd" sx={{ m: 0, fontSize: '1rem', color: 'text.primary', minWidth: 0, overflowWrap: 'anywhere' }}>
        {children}
      </Box>
    </Box>
  );
}

const never = <Box component="span" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>never</Box>;
const when = (v) => (v ? <TimeAgo value={v} /> : never);

function FeedRecord({ feed }) {
  return (
    <Box component="section" aria-label={`Feed ${hostOf(feed.url)}`} data-testid="feed-record" sx={{ mb: 6 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 3, mb: 2 }}>
        <HealthIndicator health={feed.health} sx={{ fontSize: '0.9375rem' }} />
        <Link href={feed.url} target="_blank" rel="noopener noreferrer" sx={{ fontFamily: GOTHIC, fontSize: '0.875rem', color: 'text.primary', overflowWrap: 'anywhere', display: 'inline-flex', alignItems: 'center', minHeight: 44, minWidth: 44 }}>
          {feed.url}
        </Link>
      </Box>
      <Box component="dl" sx={{ m: 0 }}>
        <Fact label="Format · interval">{`${feed.format.toUpperCase()} · every ${feed.pollEveryMin} min`}</Fact>
        <Fact label="Last fetch">{when(feed.lastFetchAt)}</Fact>
        <Fact label="Last OK fetch">{when(feed.lastOkAt)}</Fact>
        <Fact label="Newest item">{when(feed.lastItemAt)}</Fact>
        <Fact label="Last new item">{when(feed.lastNewItemAt)}</Fact>
        <Fact label="Failures in a row">{feed.consecutiveFailures}</Fact>
        <Fact label="Last HTTP status">{feed.lastHttpStatus ?? '—'}</Fact>
        <Fact label="Last error">
          {feed.lastError ? (
            <Box component="span" sx={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '0.8125rem' }}>
              {feed.lastError}
            </Box>
          ) : (
            '—'
          )}
        </Fact>
      </Box>
    </Box>
  );
}

function SourceActions({ source, isAdmin }) {
  const { notify } = useToast();
  const client = useApolloClient();
  const [editing, setEditing] = useState(false);
  const [checkNow, checkState] = useMutation(CHECK_NEWS_SOURCE_NOW, { variables: { id: source.id } });
  const [setStatus, statusState] = useMutation(SET_NEWS_SOURCE_STATUS);
  const [setDefaultOn, defaultOnState] = useMutation(SET_NEWS_SOURCE_DEFAULT_ON);
  const retired = source.status === 'retired';

  const onRetire = async () => {
    const status = retired ? 'active' : 'retired';
    try {
      await setStatus({ variables: { id: source.id, status } });
      resetArticleLists(client.cache);
      notify(retired ? 'Back in service.' : 'Retired. Nobody’s paper polls it now.', { tone: 'success' });
    } catch (err) {
      notify(err?.message || 'Could not change the status.', { tone: 'error' });
    }
  };

  const onEveryone = async (on) => {
    try {
      await setDefaultOn({
        variables: { id: source.id, on },
        optimisticResponse: { newsSetSourceDefaultOn: { __typename: 'NewsSource', id: source.id, defaultOn: on, onForMe: Boolean(source.onForMe) } },
      });
      // Default-on decides what every reader's newsArticles returns.
      resetArticleLists(client.cache);
      notify(on ? 'On for everyone.' : 'Off by default. Readers who turned it on keep it.', { tone: 'success' });
    } catch (err) {
      notify(err?.message || 'Could not change that.', { tone: 'error' });
    }
  };

  const onCheck = async () => {
    try {
      await checkNow();
      notify('Queued. The worker polls it within a minute.', { tone: 'success' });
    } catch (err) {
      notify(err?.message || 'Could not queue the check.', { tone: 'error' });
    }
  };

  const onStatus = async (e) => {
    const status = e.target.value;
    try {
      await setStatus({ variables: { id: source.id, status } });
      notify(`Marked ${labelFor(STATUS_LABEL, status).toLowerCase()}.`, { tone: 'success' });
    } catch (err) {
      notify(err?.message || 'Could not change the status.', { tone: 'error' });
    }
  };

  return (
    <Box data-testid="source-actions" sx={{ display: 'flex', flexWrap: 'wrap', gap: 3, alignItems: 'center' }}>
      <Button variant="contained" disableElevation startIcon={<CheckIcon />} onClick={onCheck} disabled={checkState.loading}>
        {checkState.loading ? 'Queuing…' : 'Check now'}
      </Button>
      <Button variant="outlined" color="inherit" startIcon={<EditIcon />} onClick={() => setEditing(true)}>
        Edit
      </Button>
      {isAdmin ? (
        <TextField select size="small" label="Status" value={source.status} onChange={onStatus} disabled={statusState.loading} sx={{ minWidth: 160 }}>
          {SOURCE_STATUSES.map((s) => (
            <MenuItem key={s} value={s}>
              {STATUS_LABEL[s]}
            </MenuItem>
          ))}
        </TextField>
      ) : (
        <Button variant="outlined" color="inherit" startIcon={retired ? <RestoreIcon /> : <RetireIcon />} onClick={onRetire} disabled={statusState.loading}>
          {retired ? 'Bring back' : 'Retire'}
        </Button>
      )}
      {isAdmin ? (
        <InkSwitch
          checked={source.defaultOn}
          onChange={onEveryone}
          disabled={defaultOnState.loading}
          label="On for everyone"
          labelPlacement="end"
          data-testid="default-on"
        />
      ) : null}
      {editing ? <SourceFormDialog open isAdmin={isAdmin} source={source} onClose={() => setEditing(false)} /> : null}
    </Box>
  );
}

/**
 * The reader's own switches, as in the Source sheet: In my paper, I subscribe.
 * `onChanged` once a change has landed (both decide which stories are listed).
 */
function ReaderSwitches({ source, onChanged }) {
  const { notify } = useToast();
  const client = useApolloClient();
  const [setOn, onState] = useMutation(SET_NEWS_SOURCE_ON);
  const [setSubscribed, subState] = useMutation(SET_NEWS_SOURCE_SUBSCRIBED);
  const retired = source.status === 'retired';
  const toggleOn = async (on) => {
    try {
      await setOn({
        variables: { id: source.id, on },
        optimisticResponse: { newsSetSourceOn: { __typename: 'NewsSource', id: source.id, onForMe: on, defaultOn: Boolean(source.defaultOn) } },
      });
      // Which sources a reader sees decides which stories the lists hold.
      resetArticleLists(client.cache);
      onChanged?.();
    } catch {
      notify(`Couldn’t turn ${source.name} ${on ? 'on' : 'off'}. Try again.`, { tone: 'error' });
    }
  };
  const toggleSubscribed = async (on) => {
    try {
      await setSubscribed({
        variables: { id: source.id, on },
        optimisticResponse: { newsSetSourceSubscribed: { __typename: 'NewsSource', id: source.id, subscribedByMe: on } },
      });
      // Free to read keeps or drops this source's stories by it.
      resetArticleLists(client.cache);
      onChanged?.();
    } catch {
      notify('Couldn’t change your subscription. Try again.', { tone: 'error' });
    }
  };
  return (
    <Box data-testid="detail-subscribe" sx={{ borderTop: 1, borderColor: 'divider' }}>
      <SheetSwitch
        testId="detail-in-my-paper"
        label="In my paper"
        help={retired ? 'Retired: nobody’s paper polls it now.' : null}
        checked={source.onForMe}
        onChange={toggleOn}
        disabled={retired || onState.loading}
      />
      <SheetSwitch
        testId="detail-i-subscribe"
        label="I subscribe"
        help={SUBSCRIBE_HELP}
        helpStrong={source.paywalled}
        checked={source.subscribedByMe}
        onChange={toggleSubscribed}
        disabled={(retired && !source.subscribedByMe) || subState.loading}
      />
    </Box>
  );
}

export const RECENT_COUNT = 5;

/** Said under "Recent stories" when the list can't show this source's stories. */
const recentNote = (source, { hiddenPaywalled = 0 } = {}) => {
  if (source.status === 'retired') return `${source.name} is retired, so its stories aren’t listed here.`;
  if (!source.onForMe) return `${source.name} isn’t in your paper, so its stories aren’t listed here. Turn on In my paper to see them.`;
  if (hiddenPaywalled > 0) return `Free to read leaves out ${source.name}’s stories.`;
  return `Nothing from ${source.name} in your paper right now.`;
};

/**
 * The last five headlines from this source, and "More from this source →".
 * Fetched outside the cache: a five-story page would otherwise replace the
 * longer `?source=` list Everything keeps in the same slot. The gateway lists
 * only what is in the reader's paper (a source that is off has none here: a
 * preview would need a gateway argument), so an off source says so instead
 * of looking empty, and `round` refetches when the switches above change it.
 */
function RecentStories({ source, round = 0 }) {
  const prefsQ = useQuery(GET_NEWS_PREFS, { fetchPolicy: 'cache-first' });
  useTryInOrderVersion();
  const opening = openingPrefs(prefsQ.data?.newsPrefs);
  const inPaper = Boolean(source.onForMe) && source.status !== 'retired';
  const { data, loading, error, refetch } = useQuery(GET_NEWS_ARTICLES, {
    variables: { limit: RECENT_COUNT, sourceId: source.id },
    fetchPolicy: 'no-cache',
    skip: !inPaper,
    notifyOnNetworkStatusChange: true,
  });
  const seenRound = useRef(round);
  useEffect(() => {
    if (round === seenRound.current) return;
    seenRound.current = round;
    if (inPaper) refetch().catch(() => {});
  }, [round, inPaper, refetch]);
  const items = inPaper ? (data?.newsArticles?.items ?? []).slice(0, RECENT_COUNT) : [];
  const failed = inPaper && error && !loading;
  const note = !inPaper ? recentNote(source) : data && !items.length && !failed ? recentNote(source, data.newsArticles ?? {}) : null;
  return (
    <Box component="section" aria-labelledby="detail-recent" data-testid="detail-recent">
      <SectionFlag id="detail-recent">Recent stories</SectionFlag>
      {inPaper && loading && !items.length ? <CircularProgress size={20} aria-label="Loading recent stories" sx={{ color: 'text.secondary' }} /> : null}
      {failed ? (
        <Box role="alert" data-testid="detail-recent-error" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 3, rowGap: 2 }}>
          <Typography sx={{ fontStyle: 'italic', color: 'text.secondary' }}>Couldn’t load the recent stories.</Typography>
          <Button variant="outlined" color="inherit" onClick={() => refetch().catch(() => {})}>
            Try again
          </Button>
        </Box>
      ) : null}
      {note ? (
        <Typography data-testid="detail-recent-note" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
          {note}
        </Typography>
      ) : null}
      {items.length ? (
        <Box component="ul" aria-label={`Recent stories from ${source.name}`} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {items.map((a) => {
            const opened = resolveStoryOpen(a, opening);
            return (
              <Box component="li" key={a.id} sx={{ borderBottom: 1, borderColor: 'divider' }}>
                <Link
                  href={opened.url}
                  {...linkTargetProps(opening.openInNewTab)}
                  underline="hover"
                  sx={{
                    display: 'block',
                    minHeight: 44,
                    py: 2,
                    fontFamily: SERIF,
                    fontSize: '1.0625rem',
                    fontWeight: 600,
                    lineHeight: 1.3,
                    color: 'text.primary',
                    '&:visited': { color: 'text.muted' },
                    '&:focus-visible': { outline: '2px solid', outlineOffset: 2 },
                  }}
                >
                  {a.title}
                  <Box component="span" sx={{ display: 'block', mt: 0.5, fontFamily: GOTHIC, fontSize: '0.8125rem', fontWeight: 400, color: 'text.secondary' }}>
                    {relativeTime(a.publishedAt)}
                  </Box>
                </Link>
              </Box>
            );
          })}
        </Box>
      ) : null}
      {inPaper ? (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', pt: 1 }}>
          <Link
            component={RouterLink}
            to={`/everything?source=${encodeURIComponent(source.id)}`}
            data-testid="detail-more-from"
            sx={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, fontFamily: GOTHIC, fontSize: '0.875rem', fontWeight: 700, color: 'text.primary', textDecoration: 'underline', textUnderlineOffset: '0.25em' }}
          >
            More from this source →
          </Link>
        </Box>
      ) : null}
    </Box>
  );
}

/** The reader's own priority for Today; a write drops the cached front page and lists. */
function DetailPriority({ source }) {
  const client = useApolloClient();
  return <PriorityControl source={source} disabled={source.status === 'retired'} onChanged={() => resetArticleLists(client.cache)} sx={{ maxWidth: 480, pb: 0 }} />;
}

export const FEED_DETAILS = 'Feed details';

/**
 * Feeds, Covers, Access, Notes behind one disclosure. Kept mounted (hidden
 * when shut) so the page's own find-in-page and tests still reach them.
 */
function FeedDetails({ source, children }) {
  const needsLook = worstHealth(source.feeds) !== 'ok';
  const [open, setOpen] = useState(needsLook);
  const panelId = `feed-details-${useId().replace(/:/g, '')}`;
  return (
    <Box component="section" data-testid="feed-details" aria-label={FEED_DETAILS} sx={{ mt: 8 }}>
      <ButtonBase
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        data-testid="feed-details-toggle"
        sx={{
          width: '100%',
          minHeight: 44,
          justifyContent: 'space-between',
          borderTop: 2,
          borderColor: 'text.primary',
          pt: 1,
          ...flagSx,
          color: 'text.primary',
          '&:focus-visible': { outline: '2px solid', outlineOffset: 2 },
        }}
      >
        {FEED_DETAILS}
        <ExpandIcon aria-hidden="true" sx={{ fontSize: 20, transition: 'transform 120ms', transform: open ? 'rotate(180deg)' : 'none' }} />
      </ButtonBase>
      <Box id={panelId} hidden={!open} sx={{ display: open ? 'block' : 'none' }}>
        {children}
      </Box>
    </Box>
  );
}

export default function SourceDetailView() {
  const { id } = useParams();
  const { isAdmin } = useViewer();
  const { data, loading, error, refetch } = useQuery(GET_NEWS_SOURCE, { variables: { id }, fetchPolicy: 'cache-and-network' });
  const source = data?.newsSource;
  // Bumped when In my paper / I subscribe lands: Recent stories asks again.
  const [recentRound, setRecentRound] = useState(0);
  // Admins see who added it (the gateway sends addedByName to admins only);
  // the adder sees "you"; everyone else, nothing.
  const addedBy = !source ? null : isAdmin ? (source.addedByName ? `Added by ${source.addedByName}` : null) : source.addedByMe ? 'Added by you' : null;

  if (loading && !data) {
    return (
      <Box sx={{ display: 'grid', placeItems: 'center', py: 12 }}>
        <CircularProgress size={24} aria-label="Loading source" sx={{ color: 'text.secondary' }} />
      </Box>
    );
  }
  if (error && !data) {
    return (
      <Column>
        <Box role="alert" sx={{ py: 10, textAlign: 'center' }}>
          <Typography sx={{ color: 'text.secondary', mb: 3 }}>Couldn’t load this source.</Typography>
          <Button variant="outlined" color="inherit" onClick={() => refetch()}>
            Try again
          </Button>
        </Box>
      </Column>
    );
  }
  if (!source) {
    return (
      <Column>
        <Typography sx={{ py: 10, textAlign: 'center', color: 'text.secondary' }}>
          No such source. <Link component={RouterLink} to="/sources">Back to Sources</Link>
        </Typography>
      </Column>
    );
  }

  return (
    <Column>
      <Box component="header" sx={{ pt: 6, pb: 4, borderBottom: 1, borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center', mb: 2 }}>
          <KindBadge kind={source.kind} />
          <PaywallBadge source={source} />
          {source.status !== 'active' ? (
            <Typography component="span" data-testid="detail-status" sx={{ ...flagSx, color: 'text.secondary' }}>
              {labelFor(STATUS_LABEL, source.status)}
            </Typography>
          ) : null}
        </Box>
        <Typography variant="h2" component="h1" sx={{ fontSize: { xs: '2rem', sm: '2.5rem' } }}>
          {source.name}
        </Typography>
        <Typography sx={{ fontFamily: GOTHIC, fontSize: '0.875rem', color: 'text.secondary', mt: 2 }}>
          {[source.sections.map((s) => labelFor(SECTION_LABEL, s)).join(', '), `${source.articlesLast7d} articles in the last 7 days`].filter(Boolean).join(' · ')}
        </Typography>
        {source.homepage ? (
          <Link href={source.homepage} target="_blank" rel="noopener noreferrer" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, mt: 2, fontFamily: GOTHIC, fontSize: '0.875rem', color: 'text.primary' }}>
            {hostOf(source.homepage)}
            <OpenIcon aria-hidden="true" sx={{ fontSize: 14 }} />
          </Link>
        ) : null}
        {addedBy ? (
          <Typography data-testid="added-by" sx={{ fontFamily: GOTHIC, fontSize: '0.875rem', color: 'text.secondary', mt: 2 }}>
            {addedBy}
          </Typography>
        ) : null}
      </Box>

      <ReaderSwitches source={source} onChanged={() => setRecentRound((n) => n + 1)} />
      <DetailPriority source={source} />
      <RecentStories source={source} round={recentRound} />

      {source.canEdit || isAdmin ? (
        <>
          <SectionFlag>At the desk</SectionFlag>
          <SourceActions source={source} isAdmin={isAdmin} />
        </>
      ) : null}

      <FeedDetails source={source}>
        <SectionFlag>Feeds</SectionFlag>
        {source.feeds.length ? source.feeds.map((f) => <FeedRecord key={f.id} feed={f} />) : <Typography sx={{ color: 'text.secondary' }}>No feeds.</Typography>}

        <SectionFlag>Covers</SectionFlag>
        {source.places.length ? <PlaceChips places={source.places} /> : <Typography sx={{ color: 'text.secondary' }}>No places set.</Typography>}

        <SectionFlag>Access</SectionFlag>
        <Box component="dl" sx={{ m: 0 }}>
          <Fact label="Paywall">{labelFor(PAYWALL_LABEL, source.access.paywall)}</Fact>
          <Fact label="Feed carries">{labelFor(CONTENT_LABEL, source.access.content)}</Fact>
          <Fact label="Blocked domains">{source.blockedDomains.length ? source.blockedDomains.join(', ') : '—'}</Fact>
          {isAdmin || source.pathExclude?.length ? (
            <Fact label="Skips URLs matching">
              {source.pathExclude?.length ? (
                <Box component="ul" data-testid="detail-path-rules" sx={{ listStyle: 'none', m: 0, p: 0 }}>
                  {source.pathExclude.map((p) => (
                    <Box component="li" key={p} sx={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: '0.875rem', overflowWrap: 'anywhere', py: 0.25 }}>
                      {p}
                    </Box>
                  ))}
                </Box>
              ) : (
                '—'
              )}
            </Fact>
          ) : null}
        </Box>

        {source.notes ? (
          <>
            <SectionFlag>Notes</SectionFlag>
            <Typography sx={{ whiteSpace: 'pre-wrap' }}>{source.notes}</Typography>
          </>
        ) : null}
      </FeedDetails>
    </Column>
  );
}
