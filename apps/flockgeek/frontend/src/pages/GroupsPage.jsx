import React, { useState, useMemo } from "react";
import { useQuery, useMutation } from '@apollo/client';
import { localDateString, utcDateString } from "@geeksuite/utils";
import {
  Container, Paper, Button, Box, Typography, CircularProgress,
  TextField, MenuItem, Chip, FormControl, InputLabel, Select, Accordion,
  AccordionSummary, AccordionDetails, List, ListItem, ListItemText,
  IconButton, Stack
} from "@mui/material";
import { GeekEmptyState, GeekErrorState, GeekSlashHint, slashFocusProps, useToast } from "@geeksuite/ui";
import LedgerDialog from "../components/primitives/LedgerDialog";
import { useConfirmDelete } from "../components/primitives/ConfirmDelete";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/DeleteOutline";
import EditIcon from "@mui/icons-material/EditOutlined";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { GET_FLOCK_GROUPS, GET_GROUP_MEMBERSHIPS } from "../graphql/queries";
import { CREATE_FLOCK_GROUP, UPDATE_FLOCK_GROUP, DELETE_ENTITY } from "../graphql/mutations";
import { formatDay } from "../utils/formatDate";

const emptyForm = { name: "", purpose: "", type: "", startDate: "", endDate: "", description: "", notes: "" };
const purposeOptions = ["layer_flock", "breeder_flock", "meat_flock", "brooder", "other"];
const getPurposeLabel = (purpose) => purpose ? purpose.replace(/_/g, " ") : "";
const getPurposeColor = (purpose) => ({ layer_flock: "primary", breeder_flock: "info", meat_flock: "warning", brooder: "success" }[purpose] ?? "default");

// `startDate`/`endDate` are calendar days stored at UTC midnight, not instants.
// Comparing them to `new Date()` shifted the whole window by a day for anyone
// west of UTC: a group starting tomorrow read as Active from 6pm tonight
// (US Central), and a group ending today read as ended since 6pm yesterday.
// Compare the stored days against the reader's own day, inclusive at both
// ends — a group is active on its start day and on its end day.
// Going-over 2026-09-05.
//
// Overnight pass 2026-11-29: every running group wore an "Active" chip, so the
// one that mattered (a group that has ended) was a grey chip among green
// ones. Now only the exceptions are marked: "Ended", or "Not started".
const groupState = (group) => {
  const today = localDateString(new Date());
  const start = group.startDate ? utcDateString(group.startDate) : "";
  const end = group.endDate ? utcDateString(group.endDate) : "";
  if (!start || start > today) return "upcoming";
  if (end && end < today) return "ended";
  return "active";
};
const stateLabel = { upcoming: "Not started", ended: "Ended" };

/** Search and the purpose filter earn their space only on a long list. */
const FILTER_THRESHOLD = 6;

const GroupsPage = () => {
  const [filters, setFilters] = useState({ purpose: "", q: "" });
  const [expandedGroup, setExpandedGroup] = useState(null);
  const { notify } = useToast();

  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState(null);
  const [editFormData, setEditFormData] = useState(emptyForm);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [addFormData, setAddFormData] = useState(emptyForm);

  const { data: groupsData, loading, error, refetch } = useQuery(GET_FLOCK_GROUPS);
  const { data: membershipsData } = useQuery(GET_GROUP_MEMBERSHIPS, { variables: { activeOnly: true } });

  const allGroups = groupsData?.flockGroups || [];
  const [confirmDelete, confirmDialog] = useConfirmDelete();
  const allMemberships = membershipsData?.groupMemberships || [];

  const refetchList = ['GetFlockGroups'];

  const [createFlockGroup] = useMutation(CREATE_FLOCK_GROUP, {
    refetchQueries: refetchList, awaitRefetchQueries: true,
    onCompleted: () => { setAddDialogOpen(false); setAddFormData(emptyForm); },
    onError: (err) => notify(err.message, { tone: 'error' }),
  });

  const [updateFlockGroup] = useMutation(UPDATE_FLOCK_GROUP, {
    refetchQueries: refetchList, awaitRefetchQueries: true,
    onCompleted: () => { setEditDialogOpen(false); setEditingGroup(null); },
    onError: (err) => notify(err.message, { tone: 'error' }),
  });

  const [deleteEntity] = useMutation(DELETE_ENTITY, {
    refetchQueries: refetchList,
    onError: (err) => notify(err.message, { tone: 'error' }),
  });

  const groups = useMemo(() => allGroups.filter(g => {
    if (filters.purpose && g.purpose !== filters.purpose) return false;
    if (filters.q && !g.name?.toLowerCase().includes(filters.q.toLowerCase())) return false;
    return true;
  }), [allGroups, filters]);

  const membershipsByGroup = useMemo(() => {
    const grouped = {};
    for (const g of allGroups) grouped[g.id] = [];
    for (const m of allMemberships) {
      if (m.groupId && grouped[m.groupId]) grouped[m.groupId].push(m);
    }
    return grouped;
  }, [allGroups, allMemberships]);

  const handleDelete = (id, e) => {
    e?.stopPropagation();
    const group = allGroups.find((g) => g.id === id);
    confirmDelete({
      title: "Delete this group?",
      body: `${group?.name || "This group"} will be removed. The birds in it stay in your flock.`,
      onConfirm: () => deleteEntity({ variables: { type: "group", id } }),
    });
  };

  const handleEdit = (group, e) => {
    e?.stopPropagation();
    setEditingGroup(group);
    setEditFormData({
      name: group.name || "",
      purpose: group.purpose || "",
      type: group.type || "",
      startDate: group.startDate ? utcDateString(group.startDate) : "",
      endDate: group.endDate ? utcDateString(group.endDate) : "",
      description: group.description || "",
      notes: group.notes || "",
    });
    setEditDialogOpen(true);
  };

  const handleSaveEdit = () => {
    if (!editFormData.name) { notify("Name is required", { tone: 'error' }); return; }
    updateFlockGroup({ variables: {
      id: editingGroup.id,
      name: editFormData.name,
      purpose: editFormData.purpose || undefined,
      type: editFormData.type || undefined,
      startDate: editFormData.startDate || undefined,
      endDate: editFormData.endDate || undefined,
      description: editFormData.description || undefined,
      notes: editFormData.notes || undefined,
    }});
  };

  const handleSaveAdd = () => {
    if (!addFormData.name || !addFormData.startDate) { notify("Name and start date are required", { tone: 'error' }); return; }
    createFlockGroup({ variables: {
      name: addFormData.name,
      purpose: addFormData.purpose || undefined,
      type: addFormData.type || undefined,
      startDate: addFormData.startDate,
      endDate: addFormData.endDate || undefined,
      description: addFormData.description || undefined,
      notes: addFormData.notes || undefined,
    }});
  };

  const formFields = (formData, setForm, idPrefix) => (
    <>
      <TextField label="Name" required fullWidth value={formData.name} onChange={(e) => setForm(p => ({ ...p, name: e.target.value }))} />
      <FormControl fullWidth>
        <InputLabel id={`${idPrefix}-purpose-label`}>Purpose</InputLabel>
        <Select labelId={`${idPrefix}-purpose-label`} value={formData.purpose} label="Purpose" onChange={(e) => setForm(p => ({ ...p, purpose: e.target.value }))}>
          {purposeOptions.map((p) => <MenuItem key={p} value={p}>{getPurposeLabel(p)}</MenuItem>)}
        </Select>
      </FormControl>
      <TextField label="Type" fullWidth value={formData.type} onChange={(e) => setForm(p => ({ ...p, type: e.target.value }))} />
      <TextField type="date" label="Start Date" fullWidth InputLabelProps={{ shrink: true }} value={formData.startDate} onChange={(e) => setForm(p => ({ ...p, startDate: e.target.value }))} />
      <TextField type="date" label="End Date" fullWidth InputLabelProps={{ shrink: true }} value={formData.endDate} onChange={(e) => setForm(p => ({ ...p, endDate: e.target.value }))} />
      <TextField label="Description" fullWidth multiline rows={2} value={formData.description} onChange={(e) => setForm(p => ({ ...p, description: e.target.value }))} />
      <TextField label="Notes" fullWidth multiline rows={2} value={formData.notes} onChange={(e) => setForm(p => ({ ...p, notes: e.target.value }))} />
    </>
  );

  return (
    <Container maxWidth="lg" disableGutters sx={{ py: { xs: 0, md: 4 }, px: { xs: 0, md: 2 } }}>
      <Box sx={{ display: "flex", justifyContent: "flex-end", mb: 3 }}>
        <Button variant="contained" startIcon={<AddIcon />}
          onClick={() => { setAddFormData({ ...emptyForm, startDate: localDateString(new Date()) }); setAddDialogOpen(true); }}>
          Add Group
        </Button>
      </Box>

      {(allGroups.length > FILTER_THRESHOLD || filters.q || filters.purpose) && (
      <Paper sx={{ p: 2, mb: 3 }}>
        <Box sx={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 2 }}>
          <TextField label="Search" size="small" {...slashFocusProps(20)} InputProps={{ endAdornment: <GeekSlashHint /> }} placeholder="Group name" value={filters.q}
            onChange={(e) => setFilters(p => ({ ...p, q: e.target.value }))} />
          <TextField select label="Purpose" size="small" value={filters.purpose}
            onChange={(e) => setFilters(p => ({ ...p, purpose: e.target.value }))}>
            <MenuItem value="">All Purposes</MenuItem>
            {purposeOptions.map((p) => <MenuItem key={p} value={p}>{getPurposeLabel(p)}</MenuItem>)}
          </TextField>
        </Box>
      </Paper>
      )}

      {error ? (
        <GeekErrorState
          title="Couldn't load groups"
          error={error}
          onRetry={() => refetch()}
        />
      ) : loading ? (
        <Box sx={{ display: "flex", justifyContent: "center", p: 4 }}><CircularProgress /></Box>
      ) : groups.length === 0 ? (
        <Paper sx={{ p: 2 }}><GeekEmptyState compact title="No groups found" /></Paper>
      ) : (
        <Paper sx={{ overflow: 'hidden' }}>
          {groups.map((group) => {
            const members = membershipsByGroup[group.id] || [];
            const state = groupState(group);
            return (
              // Edit/Delete used to live inside `AccordionSummary`, which MUI
              // renders as its own `role="button"` — a screen reader can't
              // tab into a button nested inside another button (axe:
              // nested-interactive). They're a flex sibling of the
              // `Accordion` now, so the summary's only interactive role is
              // expand/collapse, and both buttons stay reachable and tappable.
              <Box key={group.id} sx={{ display: 'flex', alignItems: 'stretch', '&:not(:last-child)': { borderBottom: 1, borderColor: 'divider' } }}>
                <Accordion expanded={expandedGroup === group.id}
                  onChange={(_, isExpanded) => setExpandedGroup(isExpanded ? group.id : null)}
                  disableGutters elevation={0} square
                  sx={{ flex: 1, minWidth: 0, '&:before': { display: 'none' } }}>
                  <AccordionSummary expandIcon={<ExpandMoreIcon />}
                    sx={{ '& .MuiAccordionSummary-content': { alignItems: 'center', gap: 0, my: 0 } }}>
                    {/* Five fixed tracks in 390px was four squeezed columns and
                        a clipped action pair; below `md` the row stacks. */}
                    <Box sx={{
                      display: 'grid',
                      gridTemplateColumns: { xs: '1fr auto', md: '1fr 110px 70px 70px' },
                      alignItems: 'center', width: '100%', gap: { xs: 1, md: 2 }, pr: 1
                    }}>
                      <Typography variant="subtitle1" sx={{ fontWeight: 600, gridColumn: { xs: '1 / -1', md: 'auto' } }}>{group.name}</Typography>
                      <Chip label={getPurposeLabel(group.purpose)} color={getPurposeColor(group.purpose)} size="small" sx={{ justifySelf: 'start' }} />
                      <Typography variant="body2" sx={{ color: 'text.secondary', textAlign: { xs: 'left', md: 'right' }, justifySelf: { xs: 'end', md: 'stretch' }, gridColumn: { xs: '2', md: 'auto' } }}>{members.length} bird{members.length !== 1 ? 's' : ''}</Typography>
                      {state !== "active" ? (
                        <Chip label={stateLabel[state]} size="small" variant="outlined" sx={{ justifySelf: 'start' }} />
                      ) : <Box aria-hidden="true" sx={{ display: { xs: 'none', md: 'block' } }} />}
                    </Box>
                  </AccordionSummary>
                  <AccordionDetails>
                    {group.description && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{group.description}</Typography>}
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                      {group.startDate ? formatDay(group.startDate) : "No start"}
                      {" → "}
                      {group.endDate ? formatDay(group.endDate) : "Ongoing"}
                    </Typography>
                    {members.length === 0 ? (
                      <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic' }}>No birds in this group</Typography>
                    ) : (
                      <List dense disablePadding>
                        {members.map((m) => {
                          const bird = m.bird;
                          return (
                            <ListItem key={m.id} disableGutters>
                              <ListItemText
                                primary={bird?.name || bird?.tagId || `Bird ${bird?.id?.slice?.(-6) || '?'}`}
                                secondary={[bird?.species, bird?.breed, bird?.sex, m.role].filter(Boolean).join(' • ')}
                              />
                            </ListItem>
                          );
                        })}
                      </List>
                    )}
                    {group.notes && <Typography variant="caption" color="text.secondary" sx={{ mt: 2, display: 'block' }}>Notes: {group.notes}</Typography>}
                  </AccordionDetails>
                </Accordion>
                <Stack direction="row" spacing={0.5} sx={{ alignItems: 'flex-start', flexShrink: 0, py: 1, pr: 1.5 }}>
                  <IconButton aria-label={`Edit ${group.name}`} onClick={(e) => handleEdit(group, e)} sx={{ width: 44, height: 44, color: 'text.secondary' }}><EditIcon fontSize="small" /></IconButton>
                  <IconButton aria-label={`Delete ${group.name}`} onClick={(e) => handleDelete(group.id, e)} sx={{ width: 44, height: 44, color: 'text.secondary', '&:hover': { color: 'error.main' } }}><DeleteIcon fontSize="small" /></IconButton>
                </Stack>
              </Box>
            );
          })}
        </Paper>
      )}

      {/* Edit / Add — full-screen below `sm`; the header's save button submits
          the body's form by id. */}
      <LedgerDialog
        open={editDialogOpen}
        onClose={() => setEditDialogOpen(false)}
        title="Edit group"
        secondaryAction={<Button onClick={() => setEditDialogOpen(false)}>Cancel</Button>}
        primaryAction={<Button type="submit" form="group-edit-form" variant="contained">Save</Button>}
      >
        <Box
          component="form"
          id="group-edit-form"
          onSubmit={(e) => { e.preventDefault(); handleSaveEdit(); }}
          sx={{ display: "flex", flexDirection: "column", gap: 2 }}
        >
          {formFields(editFormData, setEditFormData, 'group-edit')}
        </Box>
      </LedgerDialog>

      <LedgerDialog
        open={addDialogOpen}
        onClose={() => setAddDialogOpen(false)}
        title="Add new group"
        secondaryAction={<Button onClick={() => setAddDialogOpen(false)}>Cancel</Button>}
        primaryAction={
          <Button type="submit" form="group-add-form" variant="contained" disabled={!addFormData.name || !addFormData.purpose}>Add Group</Button>
        }
      >
        <Box
          component="form"
          id="group-add-form"
          onSubmit={(e) => { e.preventDefault(); handleSaveAdd(); }}
          sx={{ display: "flex", flexDirection: "column", gap: 2 }}
        >
          {formFields(addFormData, setAddFormData, 'group-add')}
        </Box>
      </LedgerDialog>

      {confirmDialog}
    </Container>
  );
};

export default GroupsPage;
