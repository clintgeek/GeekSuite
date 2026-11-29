/**
 * `/thing/:id` — a thing's page. A PAGE on every size (since 2026-09-29),
 * not a sheet over the library: on a phone, a photo STRIP on
 * top (not a giant hero) so the name, the tape breadcrumb, the actions and
 * the first details are above the fold; at md+, the photo and the header
 * side by side, the sections in two columns below. Back returns to wherever
 * you came from (the library with its filters, a Where level, Attention).
 *
 * The query reads through the cache first (cachePolicies: Query.thing), so a
 * card tap paints the name and cover at once and the rest fills in.
 *
 * Everything under the header is keyed by the thing's id, so a revealed
 * serial re-masks the moment you move to another thing (or leave the page).
 *
 * Where it is: the header's unit-tag breadcrumb (House › Garage › Van)
 * and "Move to…"; a location or container also lists what's Inside (its
 * unit's door rolls up onto it), with Add here. A place with no photo yet
 * leads with its fleet-livery mural instead of an empty photo slot, and the
 * mural carries the page's heading.
 *
 * A place's page (2026-11-29): on a phone a location or container leads with
 * Inside; a location drops Claim readiness and Value (it isn't inventory) and
 * the empty Details / Dates / Accessories / Documents sections.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Box, Button, CircularProgress, useMediaQuery } from '@mui/material';
import { useQuery } from '@apollo/client';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { GeekEmptyState, useToast } from '@geeksuite/ui';
import { GET_THING } from '../../graphql/queries';
import { useThingActions } from '../../hooks/useThingActions';
import { useVocabulary } from '../../hooks/useThingMeta';
import { useUploads } from '../../hooks/useUploads';
import { isNotMemberError, reportNotMember } from '../../membership';
import BoxMark from '../../components/BoxMark';
import { captionForKind } from '../../components/UnitTag';
import TruckMural from '../../components/TruckMural';
import { MoveSheet } from '../../components/WherePicker';
import { useScrollRoot } from '../../components/AppMain';
import { useTitleWhenScrolledPast } from '../../components/pageTitle';
import { goBack } from '../../utils/goBack';
import { labelsPath } from '../../utils/labelUrl';
import { thingPath } from '../../components/navConfig';
import EditThingDialog from '../edit/EditThingDialog';
import ActionBar, { ACTION_BAR_PX } from './ActionBar';
import AddFileSheet from './AddFileSheet';
import ContainsSection from './ContainsSection';
import { isParentKind, kindOf, showsContents } from '../../utils/where';
import DatesSection from './DatesSection';
import DetailHeader from './DetailHeader';
import DetailsSection from './DetailsSection';
import DocumentsSection from './DocumentsSection';
import Gallery from './Gallery';
import MoreSheet from './MoreSheet';
import NotesSection from './NotesSection';
import ReadinessPanel from './ReadinessPanel';
import RelationshipsSection from './RelationshipsSection';
import ValueSection from './ValueSection';
import { ThingAttic } from '../attic/AtticAttention';

export function ThingDetailBody({ thing, onPanel, onFix, uploads, onRetry, atticSlot = null }) {
  const photoUploads = uploads.filter((u) => u.kind === 'photo');
  const docUploads = uploads.filter((u) => u.kind === 'document');
  const edit = (focus) => () => onPanel('edit', focus);
  const kind = kindOf(thing);
  const mural = isParentKind(kind) && !(thing.photos ?? []).length && !photoUploads.length;
  const { pathname } = useLocation();
  const scrollRoot = useScrollRoot();
  const [heading, setHeading] = useState(null);
  const articleRef = useRef(null);
  useEffect(() => {
    setHeading(articleRef.current?.querySelector('#thing-name') ?? null);
  }, [mural, thing.id]);
  const phone = useMediaQuery((t) => t.breakpoints.down('md'), { noSsr: true });
  // A location (a house, a room, a shelf) is not inventory (THINGGEEK_PLAN
  // "Containment"): no claim readiness or value — they read "everything is on
  // file" for a room — and no empty fill-me-in sections. What it holds comes
  // first. Anything it does have (a date, a document, an accessory) still shows,
  // and Edit / the action bar still reach every section.
  const isLocation = kind === 'location';
  const contains = showsContents(thing) ? <ContainsSection thing={thing} /> : null;
  const details = !isLocation || (thing.fields ?? []).length ? <DetailsSection thing={thing} onEdit={edit('details')} /> : null;
  const dates = !isLocation || (thing.dates ?? []).length ? <DatesSection dates={thing.dates ?? []} onEdit={edit('dates')} /> : null;
  const relationships = !isLocation || (thing.relationships ?? []).length ? <RelationshipsSection relationships={thing.relationships ?? []} onEdit={edit('relationships')} /> : null;
  const notes = <NotesSection notes={thing.notes} onEdit={edit('notes')} />;
  const readiness = isLocation ? null : <ReadinessPanel thing={thing} onFix={onFix} />;
  const value = isLocation ? null : <ValueSection thing={thing} onEdit={edit('value')} />;
  const documents =
    !isLocation || (thing.documents ?? []).length || docUploads.length ? (
      <DocumentsSection documents={thing.documents ?? []} uploads={docUploads} onAdd={() => onPanel('document')} onRetry={onRetry} />
    ) : null;
  // A place (location or container) is opened to see what is in it: Inside leads on a phone.
  const insideFirst = isParentKind(kind);
  // Once the name has scrolled under the pinned action bar, the top bar names the thing.
  // Only a phone pins the bar; on a desktop the name just has to leave the top.
  useTitleWhenScrolledPast(pathname, thing.name, heading, scrollRoot, phone ? ACTION_BAR_PX : 0);
  return (
    <Box component="article" ref={articleRef} aria-labelledby="thing-name" data-testid="thing-page" sx={{ maxWidth: 1120, mx: 'auto', px: { xs: 0, md: 3 }, pt: { xs: 0, md: 3 } }}>
      {/* display:contents on a phone (this box and the column inside it), so the
          action bar's sticky box is the whole article and it pins as you scroll. */}
      <Box sx={{ display: { xs: 'contents', md: 'grid' }, gridTemplateColumns: { md: 'minmax(0, 1fr) minmax(0, 1fr)' }, gap: mural ? 2 : 3, alignItems: 'stretch' }}>
        {mural ? (
          <TruckMural
            name={thing.name}
            typeName={thing.type?.name}
            caption={captionForKind(kind)}
            headingProps={{ component: 'h1', id: 'thing-name', 'data-testid': 'thing-name' }}
            sx={{ gridColumn: { md: '1 / -1' } }}
          />
        ) : (
          <Gallery thing={thing} uploads={photoUploads} onAddPhoto={() => onPanel('photo')} onRetry={onRetry} />
        )}
        <Box sx={{ display: { xs: 'contents', md: 'flex' }, flexDirection: 'column', justifyContent: 'flex-end', gap: 1.5, minWidth: 0, gridColumn: mural ? { md: '1 / -1' } : undefined }}>
          <DetailHeader thing={thing} onMove={() => onPanel('move')} showName={!mural} />
          <ActionBar onEdit={edit()} onAddPhoto={() => onPanel('photo')} onAddDocument={() => onPanel('document')} onMore={() => onPanel('more')} />
        </Box>
      </Box>
      <Box
        key={thing.id}
        sx={{
          display: 'grid',
          // A location has no insurance column, so a desk shows it as one column too.
          gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: isLocation ? 'minmax(0, 1fr)' : 'minmax(0, 1.15fr) minmax(0, 1fr)' },
          alignItems: 'start',
          gap: 1.5,
          px: { xs: 1.5, md: 0 },
          pt: { xs: 1.5, md: 3 },
          pb: 'calc(24px + env(safe-area-inset-bottom))',
        }}
      >
        {phone ? (
          // Phone: one column. A place leads with what is inside it; a thing, with the
          // insurance payoff (readiness, value, receipts) right under the action bar.
          <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
            {insideFirst ? contains : null}
            {readiness}
            {value}
            {documents}
            {insideFirst ? null : contains}
            {details}
            {dates}
            {relationships}
            {notes}
            {atticSlot}
          </Box>
        ) : (
          <>
            <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
              {contains}
              {details}
              {dates}
              {relationships}
              {notes}
            </Box>
            <Box sx={{ display: 'grid', gap: 1.5, minWidth: 0 }}>
              {readiness}
              {value}
              {documents}
              {atticSlot}
            </Box>
          </>
        )}
      </Box>
    </Box>
  );
}

/**
 * The trash toast's Undo. It renders inside the router (the toast stack lives
 * in the shell), so it can see where the reader is when it is tapped: on the
 * page the trash left them on (the first one after the thing's), or elsewhere.
 */
function TrashUndoButton({ trashedFrom, onUndo }) {
  const { pathname } = useLocation();
  const landed = useRef(null);
  useEffect(() => {
    if (landed.current === null && pathname !== trashedFrom) landed.current = pathname;
  }, [pathname, trashedFrom]);
  return (
    <Button color="inherit" size="small" onClick={() => onUndo(landed.current === null || landed.current === pathname)} sx={{ fontWeight: 800, minHeight: 44, minWidth: 44 }}>
      Undo
    </Button>
  );
}

export default function ThingDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { notify, dismiss } = useToast();
  const vocab = useVocabulary();
  const { trashThing, restoreThing } = useThingActions();
  const uploads = useUploads(id);
  const [panel, setPanel] = useState(null); // edit | photo | document | more | move
  const [panelArg, setPanelArg] = useState(null);
  const cameraRef = useRef(null);
  const cameraRole = useRef('overview');

  const { data, loading, error, refetch } = useQuery(GET_THING, {
    variables: { id },
    fetchPolicy: 'cache-and-network',
    returnPartialData: true,
    onError: (err) => isNotMemberError(err) && reportNotMember(),
  });
  const thing = data?.thing ?? null;
  const complete = Boolean(thing && thing.fields);

  const close = () => goBack(navigate, location);
  const openPanel = (name, arg = null) => {
    setPanelArg(arg);
    setPanel(name);
  };
  const closePanel = () => setPanel(null);

  const enqueue = (file) => {
    uploads.enqueue(id, file);
    notify(file.kind === 'photo' ? 'Uploading the photo…' : 'Uploading the document…', { tone: 'info' });
  };

  // One-tap fixes: the camera opens straight away with the role already set.
  const takePhoto = (role) => {
    cameraRole.current = role;
    cameraRef.current?.click();
  };
  const onFix = (key) => {
    if (key === 'photo') takePhoto('overview');
    else if (key === 'id-plate') takePhoto('id-plate');
    else if (key === 'receipt') openPanel('document', 'receipt');
    else if (key === 'serial') openPanel('edit', 'details');
    else if (key === 'value') openPanel('edit', 'value');
  };

  // The Trash keeps it for trashDays, so this is reversible (suite rule): act at
  // once, leave the page, and offer Undo, which restores it and comes back here —
  // unless the reader has gone on somewhere else meanwhile (an Add half-typed, say):
  // then it says it is back, with Open, and leaves them where they are.
  const moveToTrash = async () => {
    const { id: thingId, name } = thing;
    const inside = thing.contentsCount ?? 0;
    const trashedFrom = location.pathname;
    try {
      await trashThing(thingId);
    } catch (err) {
      notify(err?.message || `Couldn't move ${name} to the Trash.`, { tone: 'error' });
      return;
    }
    let toastId = null;
    const undo = async (stillThere) => {
      dismiss(toastId);
      try {
        await restoreThing(thingId);
      } catch (err) {
        notify(err?.message || `Couldn't bring ${name} back. It's in the Trash.`, { tone: 'error' });
        return;
      }
      if (stillThere) {
        notify(`${name} is back.`, { tone: 'success' });
        navigate(thingPath(thingId));
        return;
      }
      let backId = null;
      backId = notify(`${name} is back.`, {
        tone: 'success',
        action: (
          <Button
            color="inherit"
            size="small"
            onClick={() => {
              dismiss(backId);
              navigate(thingPath(thingId));
            }}
            sx={{ fontWeight: 800, minHeight: 44, minWidth: 44 }}
          >
            Open
          </Button>
        ),
      });
    };
    const stays = inside ? ` ${inside === 1 ? 'The 1 thing inside stays put' : `The ${inside} things inside stay put`}.` : '';
    toastId = notify(`${name} is in the Trash for ${vocab.trashDays} days.${stays}`, {
      tone: 'success',
      duration: 8000,
      action: <TrashUndoButton trashedFrom={trashedFrom} onUndo={undo} />,
    });
    close();
  };

  let content;
  if (!complete && loading) {
    content = (
      <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 320 }}>
        <CircularProgress size={28} aria-label="Loading" />
      </Box>
    );
  } else if (!thing || !complete) {
    content = (
      <GeekEmptyState
        icon={<BoxMark size={48} />}
        title={error ? "This didn't load" : 'Not in the inventory'}
        description={error ? 'The server did not answer. Try again in a moment.' : "This thing isn't in the household's library — it may be in the Trash."}
        action={
          <Box sx={{ display: 'flex', gap: 1, justifyContent: 'center', flexWrap: 'wrap' }}>
            {error ? (
              <Button variant="outlined" onClick={() => refetch()} sx={{ color: 'text.primary' }}>
                Try again
              </Button>
            ) : (
              <Button variant="outlined" onClick={() => navigate('/trash')} sx={{ color: 'text.primary' }}>
                Open the Trash
              </Button>
            )}
            <Button variant="contained" onClick={() => navigate('/')}>
              Back to your things
            </Button>
          </Box>
        }
        sx={{ py: 8 }}
      />
    );
  } else {
    content = <ThingDetailBody thing={thing} onPanel={openPanel} onFix={onFix} uploads={uploads.items} onRetry={uploads.retry} atticSlot={<ThingAttic thingId={thing.id} />} />;
  }

  return (
    <>
      {content}

      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-hidden="true"
        tabIndex={-1}
        data-testid="fix-camera-input"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) enqueue({ file, kind: 'photo', role: cameraRole.current });
        }}
      />

      {complete ? (
        <>
          <EditThingDialog open={panel === 'edit'} onClose={closePanel} thing={thing} focus={panelArg} />
          <MoveSheet open={panel === 'move'} onClose={closePanel} thing={thing} />
          <AddFileSheet
            open={panel === 'photo'}
            kind="photo"
            initialRole={panelArg}
            roles={vocab.photoRoles}
            thingName={thing.name}
            onClose={closePanel}
            onFile={enqueue}
          />
          <AddFileSheet
            open={panel === 'document'}
            kind="document"
            initialRole={panelArg}
            roles={vocab.documentRoles}
            thingName={thing.name}
            onClose={closePanel}
            onFile={enqueue}
          />
          <MoreSheet
            open={panel === 'more'}
            onClose={closePanel}
            title={thing.name}
            trashDays={vocab.trashDays}
            onEdit={() => openPanel('edit')}
            onPrintLabel={() => navigate(labelsPath(thing.id))}
            onReport={() => navigate('/insurance')}
            onTrash={moveToTrash}
          />
        </>
      ) : null}
    </>
  );
}
