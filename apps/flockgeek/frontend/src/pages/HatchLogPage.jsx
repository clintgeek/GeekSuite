import React, { useState, useMemo } from "react";
import { useQuery, useMutation } from '@apollo/client';
import { localDateString, utcDateString } from "@geeksuite/utils";
import { Container, Button, Box, TextField, Chip } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import EditIcon from "@mui/icons-material/Edit";
import ResponsiveTable from "../components/primitives/ResponsiveTable";
import { useConfirmDelete } from "../components/primitives/ConfirmDelete";
import LedgerDialog from "../components/primitives/LedgerDialog";
import { useToast } from "@geeksuite/ui";
import { GET_HATCH_EVENTS } from "../graphql/queries";
import { RECORD_HATCH_EVENT, UPDATE_HATCH_EVENT, DELETE_ENTITY } from "../graphql/mutations";
import { formatDay } from "../utils/formatDate";

const HatchLogPage = () => {
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [sortBy, setSortBy] = useState("setDate");
  const [sortOrder, setSortOrder] = useState("desc");
  const [filters, setFilters] = useState({ startDate: "", endDate: "" });
  const { notify } = useToast();

  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState(null);
  const [editFormData, setEditFormData] = useState({ setDate: "", hatchDate: "", eggsSet: "", eggsFertile: "", chicksHatched: "", pullets: "", cockerels: "", notes: "" });
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addFormData, setAddFormData] = useState({ setDate: "", hatchDate: "", eggsSet: "", eggsFertile: "", chicksHatched: "", pullets: "", cockerels: "", notes: "" });

  const { data, loading, error, refetch } = useQuery(GET_HATCH_EVENTS);
  const [confirmDelete, confirmDialog] = useConfirmDelete();

  const refetchList = ['GetHatchEvents'];

  const [recordHatchEvent] = useMutation(RECORD_HATCH_EVENT, {
    refetchQueries: refetchList, awaitRefetchQueries: true,
    onError: (err) => notify(err.message, { tone: 'error' }),
  });

  const [updateHatchEvent] = useMutation(UPDATE_HATCH_EVENT, {
    refetchQueries: refetchList, awaitRefetchQueries: true,
    onCompleted: () => { setEditDialogOpen(false); setEditingEvent(null); },
    onError: (err) => notify(err.message, { tone: 'error' }),
  });

  const [deleteEntity] = useMutation(DELETE_ENTITY, {
    refetchQueries: refetchList,
    onError: (err) => notify(err.message, { tone: 'error' }),
  });

  const allEvents = data?.hatchEvents || [];

  // Going-over 2026-09-05: these compared the gateway's serialized `setDate`
  // — a full ISO instant, `2026-09-05T00:00:00.000Z` — against the `YYYY-MM-DD`
  // an `<input type="date">` produces. Lexicographically the ISO string is
  // always *greater* than the bare day it names, so `End Date = 2026-09-05`
  // dropped every event set on the 5th: the last day of a range was always
  // missing. Read the stored calendar day first, then compare day to day.
  // (EggLogPage already did this via `.substring(0, 10)`.)
  const filtered = useMemo(() => allEvents.filter(e => {
    const day = utcDateString(e.setDate);
    if (filters.startDate && day < filters.startDate) return false;
    if (filters.endDate && day > filters.endDate) return false;
    return true;
  }), [allEvents, filters]);

  const sorted = useMemo(() => [...filtered].sort((a, b) => {
    const av = a[sortBy] ?? ""; const bv = b[sortBy] ?? "";
    const cmp = av < bv ? -1 : av > bv ? 1 : 0;
    return sortOrder === "asc" ? cmp : -cmp;
  }), [filtered, sortBy, sortOrder]);

  const paginated = sorted.slice(page * rowsPerPage, (page + 1) * rowsPerPage);

  const handleSort = (col) => { setSortOrder(sortBy === col && sortOrder === "asc" ? "desc" : "asc"); setSortBy(col); setPage(0); };

  const handleDeleteEvent = (id) => {
    const event = (data?.hatchEvents || []).find((h) => h.id === id);
    confirmDelete({
      title: "Delete this hatch?",
      body: event?.setDate
        ? `The hatch set on ${formatDay(event.setDate)} will be removed, with its counts.`
        : "This hatch will be removed, with its counts.",
      onConfirm: () => deleteEntity({ variables: { type: "hatch_event", id } }),
    });
  };

  const handleEditEvent = (event) => {
    setEditingEvent(event);
    setEditFormData({
      setDate: event.setDate ? utcDateString(event.setDate) : "",
      hatchDate: event.hatchDate ? utcDateString(event.hatchDate) : "",
      eggsSet: event.eggsSet || "", eggsFertile: event.eggsFertile || "",
      chicksHatched: event.chicksHatched || "", pullets: event.pullets || "",
      cockerels: event.cockerels || "", notes: event.notes || ""
    });
    setEditDialogOpen(true);
  };

  const handleSaveEdit = () => {
    if (!editFormData.setDate || !editFormData.eggsSet) { notify("Set date and eggs set are required", { tone: 'error' }); return; }
    updateHatchEvent({ variables: {
      id: editingEvent.id,
      setDate: editFormData.setDate || undefined,
      hatchDate: editFormData.hatchDate || undefined,
      eggsSet: editFormData.eggsSet ? parseInt(editFormData.eggsSet) : undefined,
      eggsFertile: editFormData.eggsFertile ? parseInt(editFormData.eggsFertile) : undefined,
      chicksHatched: editFormData.chicksHatched ? parseInt(editFormData.chicksHatched) : undefined,
      pullets: editFormData.pullets ? parseInt(editFormData.pullets) : undefined,
      cockerels: editFormData.cockerels ? parseInt(editFormData.cockerels) : undefined,
      notes: editFormData.notes || undefined,
    }});
  };

  /**
   * Going-over 2026-09-05 — the Add dialog used to lie.
   *
   * It collects Hatch Date, Fertile Eggs, Chicks Hatched, Pullets and
   * Cockerels, and sent `setDate` / `eggsSet` / `notes`. Everything else the
   * user typed was dropped on the floor and the dialog closed as if it had
   * saved. `hatchDate` was simply an undeclared variable (fixed in
   * `mutations.js`); the four counts have no argument on the gateway's
   * `recordHatchEvent` at all, but `updateHatchEvent` takes every one of
   * them — so the create is followed by an update carrying whatever was
   * filled in, rather than the numbers vanishing.
   */
  const handleSaveAdd = async () => {
    if (!addFormData.setDate || !addFormData.eggsSet) { notify("Set date and eggs set are required", { tone: 'error' }); return; }

    const asCount = (value) => (value === "" || value == null ? undefined : parseInt(value));
    const postHatch = {
      eggsFertile: asCount(addFormData.eggsFertile),
      chicksHatched: asCount(addFormData.chicksHatched),
      pullets: asCount(addFormData.pullets),
      cockerels: asCount(addFormData.cockerels),
    };
    const hasPostHatch = Object.values(postHatch).some((v) => v !== undefined);

    try {
      const result = await recordHatchEvent({ variables: {
        setDate: addFormData.setDate,
        hatchDate: addFormData.hatchDate || undefined,
        eggsSet: parseInt(addFormData.eggsSet),
        notes: addFormData.notes || undefined,
      }});

      const id = result?.data?.recordHatchEvent?.id;
      if (!id) return; // the create failed; its own onError already said so

      if (hasPostHatch) {
        await updateHatchEvent({ variables: { id, ...postHatch } });
      }

      setAddDialogOpen(false);
      setAddFormData({ setDate: "", hatchDate: "", eggsSet: "", eggsFertile: "", chicksHatched: "", pullets: "", cockerels: "", notes: "" });
    } catch (err) {
      // Both mutations carry an `onError`, so Apollo resolves rather than
      // rejects — this is the belt for anything that isn't a GraphQL error.
      notify(err.message || "Couldn't save the hatch event", { tone: 'error' });
    }
  };

  // `hatchDate` is a calendar day stored at UTC midnight, not an instant.
  // Comparing it to `new Date()` flipped the chip to "Hatched" the moment UTC
  // midnight of that day passed — 6pm the *previous* evening in US Central —
  // so a clutch due tomorrow read as already hatched tonight. Compare the
  // stored day against the reader's own day instead. Going-over 2026-09-05.
  const isHatched = (event) =>
    !!event.hatchDate && utcDateString(event.hatchDate) <= localDateString(new Date());
  const hatchSuccessRate = (event) => !event.eggsSet ? 0 : Math.round((event.chicksHatched / event.eggsSet) * 100);
  const asDate = (value) => formatDay(value) || "-";

  /**
   * Ten columns is the widest table in the suite; below `md` `ResponsiveTable`
   * renders each of these rows as a card titled by its set date, with Edit and
   * Delete in a ⋯ sheet rather than as a pair of text buttons.
   */
  const columns = [
    { key: "setDate", label: "Set Date", primary: true, render: (e) => asDate(e.setDate) },
    { key: "hatchDate", label: "Hatch Date", render: (e) => asDate(e.hatchDate) },
    { key: "eggsSet", label: "Eggs Set", render: (e) => e.eggsSet || 0 },
    { key: "eggsFertile", label: "Fertile", render: (e) => e.eggsFertile || 0 },
    { key: "chicksHatched", label: "Hatched", render: (e) => e.chicksHatched || 0 },
    { key: "pullets", label: "Pullets", render: (e) => e.pullets || 0 },
    { key: "cockerels", label: "Cockerels", render: (e) => e.cockerels || 0 },
    { key: "successRate", label: "Success Rate", sortable: false, render: (e) => `${hatchSuccessRate(e)}%` },
    {
      key: "status", label: "Status", sortable: false,
      render: (e) => (
        <Chip label={isHatched(e) ? "Hatched" : "Incubating"} color={isHatched(e) ? "success" : "warning"} size="small" />
      )
    },
    {
      key: "actions", label: "Actions", align: "right", sortable: false, cardHidden: true,
      render: (e) => (
        <>
          <Button startIcon={<EditIcon />} onClick={() => handleEditEvent(e)} sx={{ mr: 1 }}>Edit</Button>
          <Button startIcon={<DeleteIcon />} color="error" onClick={() => handleDeleteEvent(e.id)}>Delete</Button>
        </>
      )
    }
  ];

  /** The phone card's line: eggs set, fertile and hatched with the success
   *  rate, the sexes when known, and whether it is still incubating. */
  const cardSummary = (e) => {
    const hatched = isHatched(e);
    const counts = [
      `${e.eggsSet || 0} set`,
      e.eggsFertile ? `${e.eggsFertile} fertile` : null,
      hatched || e.chicksHatched ? `${e.chicksHatched || 0} hatched (${hatchSuccessRate(e)}%)` : null,
    ].filter(Boolean);
    const sexes = [
      e.pullets ? `${e.pullets} pullet${e.pullets !== 1 ? "s" : ""}` : null,
      e.cockerels ? `${e.cockerels} cockerel${e.cockerels !== 1 ? "s" : ""}` : null,
    ].filter(Boolean);
    return (
      <>
        <Box sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: 1, rowGap: 0.5 }}>
          <Box component="span" sx={{ color: "text.primary" }}>{counts.join(" · ")}</Box>
          <Chip label={hatched ? "Hatched" : "Incubating"} color={hatched ? "success" : "warning"} size="small" />
        </Box>
        {(sexes.length > 0 || e.hatchDate) && (
          <Box sx={{ mt: 0.25 }}>
            {[e.hatchDate ? `Hatch ${asDate(e.hatchDate)}` : null, ...sexes].filter(Boolean).join(" · ")}
          </Box>
        )}
      </>
    );
  };

  const rowActions = (event) => [
    { id: "edit", label: "Edit hatch", icon: <EditIcon />, onClick: () => handleEditEvent(event) },
    { id: "delete", label: "Delete hatch", icon: <DeleteIcon />, color: "error", onClick: () => handleDeleteEvent(event.id) }
  ];

  /** Framed by `ResponsiveTable`: a Paper at `md`+, a sheet below it. */
  const filterFields = (
    <>
      <TextField type="date" label="Start Date" size="small" InputLabelProps={{ shrink: true }} value={filters.startDate}
        onChange={(e) => { setFilters(p => ({ ...p, startDate: e.target.value })); setPage(0); }} />
      <TextField type="date" label="End Date" size="small" InputLabelProps={{ shrink: true }} value={filters.endDate}
        onChange={(e) => { setFilters(p => ({ ...p, endDate: e.target.value })); setPage(0); }} />
    </>
  );

  const numField = (label, key, formData, setForm, required) => (
    <TextField type="number" label={label} fullWidth value={formData[key]} required={required}
      onChange={(e) => setForm(p => ({ ...p, [key]: e.target.value }))} InputLabelProps={{ shrink: true }} />
  );

  return (
    <Container maxWidth="lg" disableGutters sx={{ py: { xs: 0, md: 4 }, px: { xs: 0, md: 2 } }}>
      <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 3 }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setAddFormData({ setDate: "", hatchDate: "", eggsSet: "", eggsFertile: "", chicksHatched: "", pullets: "", cockerels: "", notes: "" }); setAddDialogOpen(true); }}>
          Add Hatch
        </Button>
      </Box>

      <ResponsiveTable
        filters={filterFields}
        filterCount={Object.values(filters).filter(Boolean).length}
        columns={columns}
        cardSummary={cardSummary}
        rows={paginated}
        rowActions={rowActions}
        rowLabel={(e) => `hatch set ${asDate(e.setDate)}`}
        sortBy={sortBy}
        sortOrder={sortOrder}
        onSort={handleSort}
        loading={loading}
        error={error}
        errorTitle="Couldn't load hatch events"
        onRetry={() => refetch()}
        emptyMessage="No hatch events found"
        page={page}
        rowsPerPage={rowsPerPage}
        count={sorted.length}
        onPageChange={(_, p) => setPage(p)}
        onRowsPerPageChange={(e) => { setRowsPerPage(parseInt(e.target.value, 10)); setPage(0); }}
      />

      {/* Edit / Add — one form each, full-screen below `sm` via LedgerDialog.
          The save button lives in the dialog header on a phone, so the form
          carries an id and the button submits it across the DOM. */}
      <LedgerDialog
        open={editDialogOpen}
        onClose={() => setEditDialogOpen(false)}
        title="Edit hatch event"
        secondaryAction={<Button onClick={() => setEditDialogOpen(false)}>Cancel</Button>}
        primaryAction={<Button type="submit" form="hatch-edit-form" variant="contained">Save</Button>}
      >
        <Box
          component="form"
          id="hatch-edit-form"
          onSubmit={(e) => { e.preventDefault(); handleSaveEdit(); }}
          sx={{ display: "grid", gap: 2 }}
        >
          <TextField type="date" label="Set Date" required fullWidth InputLabelProps={{ shrink: true }} value={editFormData.setDate} onChange={(e) => setEditFormData(p => ({ ...p, setDate: e.target.value }))} />
          <TextField type="date" label="Hatch Date" fullWidth InputLabelProps={{ shrink: true }} value={editFormData.hatchDate} onChange={(e) => setEditFormData(p => ({ ...p, hatchDate: e.target.value }))} />
          {numField("Eggs Set", "eggsSet", editFormData, setEditFormData, true)}
          {numField("Fertile Eggs", "eggsFertile", editFormData, setEditFormData, false)}
          {numField("Chicks Hatched", "chicksHatched", editFormData, setEditFormData, false)}
          {numField("Pullets", "pullets", editFormData, setEditFormData, false)}
          {numField("Cockerels", "cockerels", editFormData, setEditFormData, false)}
          <TextField label="Notes" fullWidth multiline rows={3} value={editFormData.notes} onChange={(e) => setEditFormData(p => ({ ...p, notes: e.target.value }))} />
        </Box>
      </LedgerDialog>

      <LedgerDialog
        open={addDialogOpen}
        onClose={() => setAddDialogOpen(false)}
        title="Add hatch event"
        secondaryAction={<Button onClick={() => setAddDialogOpen(false)}>Cancel</Button>}
        primaryAction={<Button type="submit" form="hatch-add-form" variant="contained">Add</Button>}
      >
        <Box
          component="form"
          id="hatch-add-form"
          onSubmit={(e) => { e.preventDefault(); handleSaveAdd(); }}
          sx={{ display: "grid", gap: 2 }}
        >
          <TextField type="date" label="Set Date" required fullWidth InputLabelProps={{ shrink: true }} value={addFormData.setDate} onChange={(e) => setAddFormData(p => ({ ...p, setDate: e.target.value }))} />
          <TextField type="date" label="Hatch Date" fullWidth InputLabelProps={{ shrink: true }} value={addFormData.hatchDate} onChange={(e) => setAddFormData(p => ({ ...p, hatchDate: e.target.value }))} />
          {numField("Eggs Set", "eggsSet", addFormData, setAddFormData, true)}
          {numField("Fertile Eggs", "eggsFertile", addFormData, setAddFormData, false)}
          {numField("Chicks Hatched", "chicksHatched", addFormData, setAddFormData, false)}
          {numField("Pullets", "pullets", addFormData, setAddFormData, false)}
          {numField("Cockerels", "cockerels", addFormData, setAddFormData, false)}
          <TextField label="Notes" fullWidth multiline rows={3} value={addFormData.notes} onChange={(e) => setAddFormData(p => ({ ...p, notes: e.target.value }))} />
        </Box>
      </LedgerDialog>

      {confirmDialog}
    </Container>
  );
};

export default HatchLogPage;
