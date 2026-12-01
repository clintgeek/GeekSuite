import { gql } from '@apollo/client';

/**
 * What a write gives back (5.7, review 2026-11). No `content`: the caller
 * already has the body it just sent, and a sketch's body is megabytes — every
 * autosave used to carry it back down. `onNoteUpdated` writes the sent body
 * into the cached note instead (graphql/cacheUpdates.js).
 */
const NOTE_WRITE_FIELDS = `
            id
            title
            type
            tags
            createdAt
            updatedAt
`;

export const CREATE_NOTE = gql`
    mutation CreateNote($title: String, $content: String!, $type: String, $tags: [String!], $clientId: String) {
        createNote(title: $title, content: $content, type: $type, tags: $tags, clientId: $clientId) {
            ${NOTE_WRITE_FIELDS}
        }
    }
`;

/**
 * A photo note, created WITH its reviewed reading (C6), so it is searchable
 * even if nothing after the create succeeds. Its own document so every other
 * create stays valid against a gateway that predates the argument.
 */
export const CREATE_PHOTO_NOTE = gql`
    mutation CreatePhotoNote($title: String, $content: String!, $type: String, $tags: [String!], $transcriptText: String) {
        createNote(title: $title, content: $content, type: $type, tags: $tags, transcriptText: $transcriptText) {
            ${NOTE_WRITE_FIELDS}
        }
    }
`;

export const UPDATE_NOTE = gql`
    mutation UpdateNote(
        $id: ID!
        $title: String
        $content: String
        $type: String
        $tags: [String!]
        # Labels the history entry this update creates. The gateway's update
        # schema is strict, so an undeclared variable fails the WHOLE mutation
        # — which is how blood pressure nearly lost its logging entirely.
        $changeReason: String
        # The updatedAt this edit was made against (C3). A note changed on
        # another device since then is refused with extensions.code CONFLICT
        # and the server's copy, instead of being silently overwritten.
        $baseUpdatedAt: String
    ) {
        updateNote(
            id: $id
            title: $title
            content: $content
            type: $type
            tags: $tags
            changeReason: $changeReason
            baseUpdatedAt: $baseUpdatedAt
        ) {
            ${NOTE_WRITE_FIELDS}
        }
    }
`;

/** Soft delete (C4, decision D1): the note moves to Recently deleted for 30 days. */
export const DELETE_NOTE = gql`
    mutation DeleteNote($id: ID!) {
        deleteNote(id: $id)
    }
`;

/** Back out of Recently deleted. */
export const RESTORE_NOTE = gql`
    mutation RestoreNote($id: ID!) {
        restoreNote(id: $id) {
            id
            deletedAt
            title
            type
            tags
            pinned
            pinnedAt
            createdAt
            updatedAt
        }
    }
`;

/** Delete forever: only for a note already in Recently deleted. */
export const PURGE_NOTE = gql`
    mutation PurgeNote($id: ID!) {
        purgeNote(id: $id)
    }
`;

export const RENAME_TAG = gql`
    mutation RenameTag($oldTag: String!, $newTag: String!) {
        renameTag(oldTag: $oldTag, newTag: $newTag)
    }
`;

export const DELETE_TAG = gql`
    mutation DeleteTag($tag: String!) {
        deleteTag(tag: $tag)
    }
`;

/**
 * Put a note back to an earlier version.
 *
 * The server snapshots the current state first, so this is itself undoable —
 * restoring to the wrong version is not the thing that finally loses the work.
 */
export const RESTORE_NOTE_VERSION = gql`
    mutation RestoreNoteVersion($versionId: ID!) {
        restoreNoteVersion(versionId: $versionId) {
            id
            title
            content
            type
            tags
            updatedAt
        }
    }
`;

/**
 * Build a document from a pile of scraps.
 *
 * Returns the document and writes NOTHING. Saving it as a new note, or
 * replacing the source, is a separate deliberate act — a compose is lossy by
 * design and must never be what overwrites the only copy of the raw material.
 *
 * `stats.chunksFailed` is the field that matters: a batch that failed means
 * material missing from a document that still looks complete, and the user
 * has to be told before they decide what to do with it.
 */
export const COMPOSE_NOTE = gql`
    mutation ComposeNote($content: String!) {
        composeNote(content: $content) {
            markdown
            stats {
                inputChars
                fragments
                chunks
                chunksFailed
                strategy
                truncated
                degenerate
            }
            provenance {
                source
                reason
                model
                provider
                cached
                callsToday
                cap
            }
        }
    }
`;

/**
 * Read the handwriting in a sketch's exported page (DOCS/HANDWRITING.md §2).
 * `image` is bare base64 (no data: prefix). `source` is optional: `photo` for
 * a photographed notebook page (§3), else a sketch. Changes nothing; a failure is a
 * GraphQL error with `extensions.details`, never an empty `text`.
 */
export const TRANSCRIBE_SKETCH = gql`
    mutation TranscribeSketch($image: String!, $mediaType: String!, $source: String, $noteId: ID) {
        transcribeSketch(image: $image, mediaType: $mediaType, source: $source, noteId: $noteId) {
            text
            provenance {
                source
                reason
                model
                provider
                cached
                callsToday
                cap
            }
        }
    }
`;

/**
 * "Turn into a diagram" (DOCS/HANDWRITING.md): the page as a Mermaid
 * flowchart. Same image as TRANSCRIBE_SKETCH. `previous` + `problem` ask for
 * one repair of a diagram `mermaid.parse` refused. Writes nothing.
 */
export const DIAGRAM_SKETCH = gql`
    mutation DiagramSketch($image: String!, $mediaType: String!, $source: String, $previous: String, $problem: String) {
        diagramSketch(image: $image, mediaType: $mediaType, source: $source, previous: $previous, problem: $problem) {
            mermaid
            repaired
            provenance {
                source
                model
            }
        }
    }
`;

/**
 * Fold-in (DOCS/CONTEXT.md §13): propose how new information fits into an
 * existing Markdown note, as anchored operations the gateway has already
 * checked against the note. Writes NOTHING. Needs the 2026-10-01 gateway.
 */
export const FOLD_IN_PREVIEW = gql`
    mutation FoldInPreview($noteId: ID!, $input: String!) {
        foldInPreview(noteId: $noteId, input: $input) {
            operations {
                id
                type
                why
                heading
                markdown
                anchor
                items
                tableHeaderRow
                cells
                find
                replace
                reason
                afterHeading
                level
                location
                start
                end
                text
            }
            summary
            unplaced
            baseUpdatedAt
            stats {
                inputChars
                noteChars
                strategy
                sectionsTotal
                sectionsSent
                sentChars
                proposed
                valid
                failed
                truncated
                dropped {
                    index
                    type
                    reason
                    detail
                }
            }
            provenance {
                source
                reason
                model
                provider
                cached
                callsToday
                cap
            }
        }
    }
`;

/**
 * Apply the accepted operations. The gateway re-validates every one against
 * the note as it is now, snapshots a version first, and returns its id —
 * `restoreNoteVersion(versionId)` is the Undo.
 */
export const FOLD_IN_APPLY = gql`
    mutation FoldInApply($noteId: ID!, $baseUpdatedAt: String!, $operations: [FoldInOperationInput!]!) {
        foldInApply(noteId: $noteId, baseUpdatedAt: $baseUpdatedAt, operations: $operations) {
            note {
                id
                title
                content
                type
                tags
                createdAt
                updatedAt
            }
            versionId
            applied
        }
    }
`;

// ── Automatic sketch transcription (DOCS/AUTO_TRANSCRIBE_SPEC.md) ──────────
export const SKETCH_TRANSCRIPT_FIELDS = `
    status
    contentHash
    current
    text
    edited
    source
    provider
    model
    at
    retryAt
    error
    errorCode
    sentTaskKeys
    autoEnabled
`;

export const AUTO_TRANSCRIBE_SKETCH = gql`
    mutation AutoTranscribeSketch($noteId: ID!, $image: String!, $mediaType: String!) {
        autoTranscribeSketch(noteId: $noteId, image: $image, mediaType: $mediaType) {
            ${SKETCH_TRANSCRIPT_FIELDS}
        }
    }
`;

export const SAVE_SKETCH_TRANSCRIPT_EDIT = gql`
    mutation SaveSketchTranscriptEdit($noteId: ID!, $text: String!, $forHash: String) {
        saveSketchTranscriptEdit(noteId: $noteId, text: $text, forHash: $forHash) {
            ${SKETCH_TRANSCRIPT_FIELDS}
        }
    }
`;

// ── Journal lines → TodoGeek (DOCS/BUJO_HANDWRITING.md) ────────────────────
// TodoGeek's own createTask, through the same gateway. The input is built by
// TodoGeek's grammar (@geeksuite/task-grammar), so a handwritten line makes
// the task the same line makes typed into TodoGeek's add box.
export const CREATE_TODO_TASK = gql`
    mutation CreateTodoTask(
        $content: String!, $signifier: String, $status: String, $priority: Int, $tags: [String],
        $dueDate: Date, $note: String, $recurrenceRule: String, $private: Boolean,
        $clientId: String
    ) {
        createTask(
            content: $content, signifier: $signifier, status: $status, priority: $priority, tags: $tags,
            dueDate: $dueDate, note: $note, recurrenceRule: $recurrenceRule, private: $private,
            clientId: $clientId
        ) {
            id
            content
        }
    }
`;

export const RECORD_SKETCH_TASKS_SENT = gql`
    mutation RecordSketchTasksSent($noteId: ID!, $keys: [String!]!) {
        recordSketchTasksSent(noteId: $noteId, keys: $keys) {
            ${SKETCH_TRANSCRIPT_FIELDS}
        }
    }
`;
