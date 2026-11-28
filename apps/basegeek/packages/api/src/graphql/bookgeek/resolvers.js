import { Book } from "./models/book.js";
import { Profile } from "./models/profile.js";
import { findBooksFor, countBooksFor, findBookFor, overlayFor, saveReading, splitReaderFields, BookReading } from "./readerBooks.js";
import bookSchemaModule from "@geeksuite/schemas/bookgeek/book";
import AIConfig from "../../models/AIConfig.js";
import mongoose from "mongoose";
import * as library from "./library.js";
import { randomSortKey, pageFacetStage, shapePage, searchRegex } from "@geeksuite/collection/server";
import { SHELF_NAMES, shelfMatch, buildConditions, facetsPipeline, shapeFacets, legacyConditions, searchMatch } from "./filters.js";
import { searchCatalog, recommendCatalog } from "../catalog/catalogSemantic.js";
import {
  validateInput,
  createBookArgsSchema,
  updateBookArgsSchema,
  deleteBookArgsSchema,
  saveBookProfileArgsSchema,
  saveLibraryFilterArgsSchema,
  deleteLibraryFilterArgsSchema,
  addBookShelfArgsSchema,
  removeBookShelfArgsSchema,
  whatNextArgsSchema,
  draftBookMetadataArgsSchema,
  booksFilterArgsSchema,
  bookFacetsArgsSchema,
  bookSearchArgsSchema,
  booksLikeArgsSchema,
  restoreBookArgsSchema,
  deletedBooksArgsSchema,
} from "./validation.js";

// The tag vocabulary (apps/bookgeek/DOCS/TAGS.md). The shared module is
// CommonJS, hence the default import.
const { deriveTagFields, cleanMyTags, mapViewTags } = bookSchemaModule.tagVocabulary;

/**
 * A book's derived tag fields. Stored on every write; for a document written
 * before they existed (until bookgeek's boot migration has run) they are
 * derived from `tags` on read, so the book page never shows a blank.
 */
function derivedTags(parent) {
  if (Array.isArray(parent?.libraryTags) && Array.isArray(parent?.unsortedTags)) {
    return { libraryTags: parent.libraryTags, unsortedTags: parent.unsortedTags };
  }
  return deriveTagFields(parent?.tags);
}

/** A saved view's tag list: its filter's, else its legacy single tag. */
function savedViewTags(view) {
  const filterTags = view?.filter && typeof view.filter === "object" ? view.filter.tags : null;
  if (Array.isArray(filterTags)) return filterTags;
  const legacy = typeof view?.tagFilter === "string" ? view.tagFilter.trim() : "";
  return legacy ? [legacy] : [];
}

// Input validation runs AFTER `requireUser` in every mutation below: an
// anonymous caller must still see `Unauthorized`, never a field-level
// complaint that describes a valid payload for them.
const validateCreateBook = validateInput(createBookArgsSchema);
const validateUpdateBook = validateInput(updateBookArgsSchema);
const validateDeleteBook = validateInput(deleteBookArgsSchema);
const validateSaveBookProfile = validateInput(saveBookProfileArgsSchema);
const validateSaveLibraryFilter = validateInput(saveLibraryFilterArgsSchema);
const validateDeleteLibraryFilter = validateInput(deleteLibraryFilterArgsSchema);
const validateAddBookShelf = validateInput(addBookShelfArgsSchema);
const validateRemoveBookShelf = validateInput(removeBookShelfArgsSchema);
const validateWhatNext = validateInput(whatNextArgsSchema);
const validateBookSearch = validateInput(bookSearchArgsSchema);
const validateBooksLike = validateInput(booksLikeArgsSchema);
const validateDraftBookMetadata = validateInput(draftBookMetadataArgsSchema);
const validateBooksFilter = validateInput(booksFilterArgsSchema);
const validateBookFacets = validateInput(bookFacetsArgsSchema);
const validateRestoreBook = validateInput(restoreBookArgsSchema);
const validateDeletedBooks = validateInput(deletedBooksArgsSchema);

/**
 * How long a deleted book stays in Recently deleted before it is purged.
 * The purge itself is bookgeek's own API (`services/bookTrash.js`): it owns
 * the files, which this gateway cannot reach. Keep the two in step.
 */
export const BOOK_TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const DELETED_BOOKS_DEFAULT_LIMIT = 50;

// Built-in shelves. Users can also define custom shelves (ids prefixed
// "custom-", stored on their bookgeek Profile); those are counted below by
// aggregating whatever other shelf values exist on books. The list and
// `shelfMatch()` (the "unread" rule) live in filters.js, shared with
// `books(filter:)` and `bookFacets`.
const shelfNames = SHELF_NAMES;

function toNumber(value, type = "float") {
  if (value == null || value === "") return null;
  if (typeof value === "number") {
    if (Number.isNaN(value)) return null;
    return type === "int" ? Math.trunc(value) : value;
  }
  const n = Number(value);
  if (Number.isNaN(n)) return null;
  return type === "int" ? Math.trunc(n) : n;
}

/**
 * BookGeek's CATALOG is a deliberately SHARED household library: the Book
 * model carries no owner/userId field, and the standalone bookgeek API serves
 * files and covers without per-book ownership. So the boundary for catalog
 * data is "authenticated household member", not "row owner".
 *
 * What a READER does with a book — shelf, rating, review, dates, progress,
 * "my tags" — is theirs alone (PER_READER_SHELVES_PLAN.md, 2026-10-13): it
 * lives in `BookReading`, and every read below that returns or filters by it
 * goes through `readerOverlay` (readerBooks.js) for the caller. Profile data
 * (Kindle address, secret word, custom shelves, saved filters) is per-user as
 * before. Device baskets stay in the standalone bookgeek API (file work).
 */
function requireUser(user) {
  if (!user?.id) {
    const err = new Error("Unauthorized");
    err.code = "UNAUTHORIZED";
    throw err;
  }
  return user.id;
}

/** Guard Book.findById-style lookups so a malformed id is "not found", not a CastError. */
function validObjectId(id) {
  return typeof id === "string" || id instanceof mongoose.Types.ObjectId
    ? mongoose.isValidObjectId(id)
    : false;
}

/** Valid ids → ObjectIds (aggregate `$match` does not cast strings). */
function toObjectIds(ids) {
  return ids.filter((id) => validObjectId(id)).map((id) => new mongoose.Types.ObjectId(String(id)));
}

function toBool(value) {
  if (value === true || value === 1 || value === "1" || value === "true") {
    return true;
  }
  if (value === false || value === 0 || value === "0" || value === "false") {
    return false;
  }
  return value ?? false;
}


// ---------------------------------------------------------------------------
// Profile helpers. These mirror `apps/bookgeek/api/src/server.js`'s former
// /api/profile/* routes and `deviceBasket.js`'s word rules exactly; the REST
// routes were deleted 2026-09-05 when the web app moved to these resolvers.
// ---------------------------------------------------------------------------

const DEVICE_WORD_PATTERN = /^[a-z][a-z0-9-]{2,23}$/;
const CUSTOM_SHELF_PREFIX = "custom-";
const MAX_CUSTOM_SHELVES = 20;
const MAX_CUSTOM_SHELF_LABEL = 40;

function normalizeDeviceWord(input) {
  return String(input ?? "").trim().toLowerCase();
}

function isValidDeviceWord(input) {
  return DEVICE_WORD_PATTERN.test(normalizeDeviceWord(input));
}

function generateFilterId() {
  return Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
}

function customShelfIdFromLabel(label) {
  const slug = String(label)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${CUSTOM_SHELF_PREFIX}${slug}` : null;
}

/** A user error the client is meant to read: same strings the REST routes sent. */
function userError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function savedFiltersOf(profile) {
  return Array.isArray(profile?.savedFilters) ? profile.savedFilters : [];
}

export const resolvers = {
  Book: {
    id: (parent) => parent._id?.toString(),
    pageCount: (parent) => toNumber(parent.pageCount, "int"),
    readCount: (parent) => toNumber(parent.readCount, "int"),
    rating: (parent) => toNumber(parent.rating, "float"),
    readingProgress: (parent) => toNumber(parent.readingProgress, "float"),
    owned: (parent) => toBool(parent.owned),
    libraryTags: (parent) => derivedTags(parent).libraryTags,
    unsortedTags: (parent) => derivedTags(parent).unsortedTags,
    myTags: (parent) => (Array.isArray(parent.myTags) ? parent.myTags : []),
    // Date fields are passed through raw; the shared Date scalar serializes
    // them safely, coercing strings/numbers to ISO-8601.
    publishedDate: (parent) => parent.publishedDate,
    dateAdded: (parent) => parent.dateAdded,
    dateStarted: (parent) => parent.dateStarted,
    dateFinished: (parent) => parent.dateFinished,
    createdAt: (parent) => parent.createdAt,
    updatedAt: (parent) => parent.updatedAt,
    deletedAt: (parent) => parent.deletedAt ?? null,
    purgeAt: (parent) =>
      parent.deletedAt ? new Date(new Date(parent.deletedAt).getTime() + BOOK_TRASH_RETENTION_MS) : null,
    deleteFilesOnPurge: (parent) => (parent.deletedAt ? Boolean(parent.deleteFilesOnPurge) : null),
  },
  BookSeries: {
    index: (parent) => toNumber(parent.index, "int"),
  },
  BookFile: {
    addedAt: (parent) => parent.addedAt,
    size: (parent) => toNumber(parent.size, "int"),
  },
  Query: {
    books: async (_, args, { user }) => {
      // `q`/`author` reach mongod as regex source, so they are escaped and
      // bounded (filters.js → @geeksuite/collection/server `searchRegex`).
      // Unescaped, ordinary titles broke the whole library page — `Dune
      // (Deluxe` is "Unterminated group", `C++` is "Nothing to repeat" — and a
      // crafted `(a+)+$` was a ReDoS evaluated per document.
      //
      // The flat args (`author`, `tag`, `shelf`, `owned`, `q`) are the pre-C2
      // library's and keep their exact semantics for old tabs; `filter` is the
      // faceted library's BookFilterInput (zod-checked below). Given both,
      // every one narrows.
      const userId = requireUser(user);
      const { page = 1, limit = 50, sort = "title", sortDir = "asc" } = args;
      const { filter: filterInput, seed } = validateBooksFilter({ filter: args.filter, seed: args.seed });
      const pageNum = Math.max(1, page ?? 1);
      const limitNum = Math.max(1, Math.min(100, limit ?? 50));

      const andConds = [
        ...legacyConditions(args),
        ...Object.values(buildConditions(filterInput ?? {})).map((c) => c.match),
      ];

      const filter = andConds.length > 0 ? { $and: andConds } : {};
      const sortKey = (sort || "title").toLowerCase();

      // A seeded shuffle: the same order on every page of one seed, a new one
      // per seed (@geeksuite/collection/server `randomSortKey`).
      if (sortKey === "random") {
        const [result] = await Book.aggregate([
          ...overlayFor(userId),
          { $match: filter },
          { $addFields: { __shuffle: randomSortKey(seed ?? 0) } },
          pageFacetStage({ sort: { __shuffle: 1, _id: 1 }, page: pageNum, limit: limitNum, project: { __shuffle: 0 } }),
        ]);
        const { items, total } = shapePage(result, { page: pageNum, limit: limitNum });
        return { items, total, page: pageNum, pageSize: limitNum };
      }

      const sortObj = {};
      const dir = String(sortDir || "asc").toLowerCase() === "desc" ? -1 : 1;

      switch (sortKey) {
        case "author":
          sortObj["authors.0"] = dir;
          sortObj["title"] = dir;
          break;
        case "rating":
          sortObj["rating"] = dir;
          sortObj["title"] = 1;
          break;
        case "dateadded":
          sortObj["dateAdded"] = dir;
          sortObj["title"] = 1;
          break;
        // The four arms below are the ones the web's sort list (now
        // utils/libraryFilter.js SORT_ORDER) has
        // always offered and this resolver used to `default:` to title — so
        // "Page count ↑" returned an alphabetical list under a toolbar pill
        // that said "Page count ↑". Field names, direction and the
        // title tiebreaker are copied verbatim from bookgeek's own REST
        // `/api/books` (`apps/bookgeek/api/src/server.js`), which handled all
        // eight all along; the two drifted when the read moved to the gateway.
        // Null placement is mongo's default (nulls/missing sort first
        // ascending, last descending) in both, deliberately — matching REST
        // matters more than a nicer ordering that only one of them has.
        case "datefinished":
          sortObj["dateFinished"] = dir;
          sortObj["title"] = 1;
          break;
        case "pagecount":
          sortObj["pageCount"] = dir;
          sortObj["title"] = 1;
          break;
        case "publisheddate":
          sortObj["publishedDate"] = dir;
          sortObj["title"] = 1;
          break;
        case "owned":
          sortObj["owned"] = dir;
          sortObj["title"] = 1;
          break;
        case "title":
        default:
          sortObj["title"] = dir;
          break;
      }

      const skip = (pageNum - 1) * limitNum;
      const [items, total] = await Promise.all([
        findBooksFor(userId, filter, { sort: sortObj, skip, limit: limitNum }),
        countBooksFor(userId, filter),
      ]);

      return {
        items,
        total,
        page: pageNum,
        pageSize: limitNum,
      };
    },
    // Meaning search over the shared library's catalog vectors (MCP_SPEC
    // Stage 1b, D20/D24). Household-shared like `books`: no user narrowing.
    // Keyword rows come from the existing `q` filter, title matches first;
    // the vector half silently drops out when the embeddings service is down.
    bookSearch: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { q, limit } = validateBookSearch(rawArgs ?? {});
      const limitNum = Math.min(50, limit ?? 20);
      const match = searchMatch(q);
      // `searchMatch` reads `myTags`, which is the caller's — so the keyword
      // rows come through the overlay too.
      const rows = await findBooksFor(userId, match || {}, { limit: 200, project: { title: 1 } });
      const titleHit = new RegExp(searchRegex(q), 'i');
      const keywordRows = [
        ...rows.filter((r) => titleHit.test(r.title || '')),
        ...rows.filter((r) => !titleHit.test(r.title || '')),
      ];
      const hits = await searchCatalog({ kind: 'book', scope: 'books', q, keywordRows, limit: limitNum });
      const books = await findBooksFor(userId, {}, { prematch: { _id: { $in: toObjectIds(hits.map((h) => h.id)) } } });
      const byId = new Map(books.map((b) => [String(b._id), b]));
      return { items: hits.filter((h) => byId.has(h.id)).map((h) => ({ book: byId.get(h.id), score: h.score, matchedBy: h.matchedBy })) };
    },
    // "Owned and unread that reads like what I loved" (D22): seeds are the
    // caller's 4★+ books — or likeIds when given — and candidates are owned
    // books never finished, never read, not on the 'read' shelf.
    booksLike: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { likeIds, q, limit } = validateBooksLike(rawArgs ?? {});
      const limitNum = Math.min(25, limit ?? 10);
      let seeds;
      // An explicitly-given likeIds replaces the taste seeds — even an empty
      // array, which is how a caller says "no seeds, just the q".
      if (likeIds != null) {
        const ids = likeIds.filter((v) => validObjectId(v));
        seeds = (await Book.find({ _id: { $in: ids } }, { _id: 1 }).lean()).map((b) => ({ id: String(b._id), weight: 1 }));
      } else {
        // The CALLER's 4★+ books — someone else's taste is not a seed.
        seeds = (await BookReading.find({ userId: String(userId), rating: { $gte: 4 } }, { bookId: 1 }).lean())
          .map((r) => ({ id: String(r.bookId), weight: 1 }));
      }
      // Unread BY THE CALLER: shelf/dateFinished/readCount are overlaid.
      const candidates = await findBooksFor(
        userId,
        {
          shelf: { $ne: 'read' },
          dateFinished: null,
          $or: [{ readCount: 0 }, { readCount: null }, { readCount: { $exists: false } }],
        },
        { prematch: { owned: true, _id: { $nin: toObjectIds(seeds.map((s) => s.id)) } }, project: { _id: 1 } },
      );
      const { items, reason } = await recommendCatalog({
        kind: 'book',
        scope: 'books',
        seeds,
        candidateIds: new Set(candidates.map((c) => String(c._id))),
        q,
        limit: limitNum,
      });
      const lookupIds = [...new Set([...items.map((i) => i.id), ...items.map((i) => i.closestId).filter(Boolean)])];
      const docs = await findBooksFor(userId, {}, { prematch: { _id: { $in: toObjectIds(lookupIds) } } });
      const byId = new Map(docs.map((b) => [String(b._id), b]));
      return {
        reason,
        items: items
          .filter((i) => byId.has(i.id))
          .map((i) => ({
            book: byId.get(i.id),
            score: i.score,
            closestTo: i.closestId ? { id: i.closestId, title: byId.get(i.closestId)?.title ?? null } : null,
          })),
      };
    },
    // Each facet's counts apply every active filter EXCEPT its own
    // (filters.js). Household-shared like `books`: no user narrowing.
    bookFacets: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { filter } = validateBookFacets(rawArgs ?? {});
      const [result] = await Book.aggregate([...overlayFor(userId), ...facetsPipeline(filter ?? {})]);
      return shapeFacets(result, filter ?? {});
    },
    book: async (_, { id }, { user }) => {
      const userId = requireUser(user);
      if (!validObjectId(id)) return null;
      return await findBookFor(userId, id);
    },
    shelves: async (_, __, { user }) => {
      const userId = requireUser(user);
      const [total, owned, otherShelves, ...shelfCounts] = await Promise.all([
        Book.countDocuments({}),
        Book.countDocuments({ owned: true }),
        // Every shelf value that is not a built-in: the caller's custom shelves.
        // Joined to the catalog, as gamegeek's `gameShelves` is: a reading
        // whose book was removed (an orphan from the old REST delete) or is in
        // Recently deleted is not a book on the shelf (SUITE_REVIEW_2026-11 #4).
        BookReading.aggregate([
          { $match: { userId: String(userId), shelf: { $type: "string", $nin: ["", ...shelfNames] } } },
          {
            $lookup: {
              from: Book.collection.name,
              let: { bookId: "$bookId" },
              pipeline: [
                { $match: { $expr: { $eq: ["$_id", "$$bookId"] }, deletedAt: null } },
                { $project: { _id: 1 } },
              ],
              as: "book",
            },
          },
          { $match: { "book.0": { $exists: true } } },
          { $group: { _id: "$shelf", count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ]),
        ...shelfNames.map((name) => countBooksFor(userId, shelfMatch(name))),
      ]);

      const counts = {};
      shelfNames.forEach((n, i) => (counts[n] = shelfCounts[i]));

      return {
        total,
        owned,
        unowned: Math.max(0, total - owned),
        shelves: [
          ...Object.entries(counts).map(([id, count]) => ({ id, count })),
          ...otherShelves.map((s) => ({ id: s._id, count: s.count })),
        ],
      };
    },
    bookProfile: async (_, __, { user }) => {
      const userId = requireUser(user);
      return await Profile.findOne({ userId }).lean();
    },
    libraryFilters: async (_, __, { user }) => {
      const userId = requireUser(user);
      const profile = await Profile.findOne({ userId }, { savedFilters: 1 }).lean();
      return savedFiltersOf(profile);
    },
    bookAiStatus: async (_, __, { user }) => {
      requireUser(user);
      // bookgeek's old /api/ai/status reported on ITS OWN AIGEEK_API_KEY env
      // var — the key it used to call basegeek. Asked at the gateway, the same
      // question is "does basegeek have a usable AI provider", so that is what
      // this counts. No key is read, decrypted, or returned.
      const [configured, enabled] = await Promise.all([
        AIConfig.countDocuments({ apiKey: { $exists: true, $nin: [null, ""] } }),
        AIConfig.countDocuments({ enabled: true }),
      ]);
      return {
        enabled: enabled > 0,
        apiKeyConfigured: configured > 0,
        baseGeekUrl: process.env.BASEGEEK_URL || "https://basegeek.clintgeek.com",
        model: "basegeek-rotation",
        providers: enabled,
      };
    },
    // ── The library assistant (AI idea #4) ──────────────────────────────
    // Both are reads. `whatNext` computes the candidate set and lets the model
    // only rank it; `draftBookMetadata` proposes fields the client shows as a
    // draft and the user saves through `updateBook`. Neither writes. The
    // opt-in switch lives on the caller's `appPreferences.bookgeek`, and when
    // it is off both still answer — with the deterministic fallback.
    whatNext: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { limit, mood } = validateWhatNext(rawArgs);
      const picks = Math.min(library.MAX_PICKS, Math.max(1, limit ?? 5));
      const enabled = await library.libraryAssistantEnabled(userId);
      return await library.whatNext({ userId, limit: picks, enabled, mood });
    },
    // Recently deleted (S-D5). Household-shared like the catalog: anyone in
    // the house can see and restore what anyone deleted.
    deletedBooks: async (_, rawArgs, { user }) => {
      requireUser(user);
      const { limit } = validateDeletedBooks(rawArgs ?? {});
      const n = Math.max(1, Math.min(limit ?? DELETED_BOOKS_DEFAULT_LIMIT, 200));
      return await Book.find({ deletedAt: { $ne: null } })
        .sort({ deletedAt: -1, _id: -1 })
        .limit(n)
        .lean();
    },
    draftBookMetadata: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { bookId } = validateDraftBookMetadata(rawArgs);
      // Same "a malformed id is simply not found" rule the rest of the module
      // follows — but the field is non-null, so it is an error, not a null.
      const book = validObjectId(bookId) ? await findBookFor(userId, bookId) : null;
      if (!book) throw userError("Book not found", "NOT_FOUND");
      const enabled = await library.libraryAssistantEnabled(userId);
      return await library.draftBookMetadata({ userId, book, enabled });
    },
  },
  Mutation: {
    createBook: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { input } = validateCreateBook(rawArgs);
      // The shelf is the creator's; the catalog row carries none.
      const doc = {
        title: input.title,
        authors: input.authors || [],
        isbn: input.isbn,
        owned: input.owned || false,
        dateAdded: new Date(),
        source: "manual",
        // No tags on create, but the derived fields are written anyway so
        // every book carries them (the facet and filters read them stored).
        ...deriveTagFields([]),
      };

      const book = await Book.create(doc);
      await saveReading(userId, book._id, { shelf: input.shelf || "want-to-read" });
      return await findBookFor(userId, book._id);
    },
    updateBook: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { id, input } = validateUpdateBook(rawArgs);
      if (!validObjectId(id)) return null;
      // Catalog fields go to the shared Book; reader fields (shelf, rating,
      // review, dates, progress, myTags) to the CALLER's BookReading only.
      const { catalog, reader } = splitReaderFields(input);
      // `tags` is the import's; a write to it (Add book's Manga/Comic tag) rederives the
      // canonical and Unsorted fields in the same $set. `myTags` is the
      // person's own, stored as typed (trimmed, deduped), never mapped.
      const set = { ...catalog };
      if (Array.isArray(input.tags)) Object.assign(set, deriveTagFields(input.tags));
      else if (input.tags === null) Object.assign(set, deriveTagFields([]));
      if (Array.isArray(input.myTags)) reader.myTags = cleanMyTags(input.myTags);
      else if (input.myTags === null) reader.myTags = [];
      const exists = Object.keys(set).length
        ? await Book.findByIdAndUpdate(id, { $set: set }, { new: true, lean: true })
        : await Book.findById(id, { _id: 1 }).lean();
      if (!exists) return null;
      await saveReading(userId, id, reader);
      return await findBookFor(userId, id);
    },
    // Moves the book to Recently deleted (S-D5, 2026-11-15); it used to
    // remove the row and every reader's BookReading at once. Readings stay
    // while it is in the trash, so a restore brings back everyone's shelf,
    // rating and progress; the purge (bookgeek's api, 30 days on) removes
    // them. `deleteFiles` is remembered for that purge. Deleting a book
    // already in the trash is a no-op that still answers success.
    deleteBook: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { id, deleteFiles } = validateDeleteBook(rawArgs);
      if (!validObjectId(id)) return { success: false, deletedId: id };
      const res = await Book.updateOne(
        { _id: id, deletedAt: null },
        { $set: { deletedAt: new Date(), deletedBy: String(userId), deleteFilesOnPurge: deleteFiles === true } },
        { timestamps: false },
      );
      if (res.matchedCount > 0) return { success: true, deletedId: id };
      const inTrash = await Book.exists({ _id: id, deletedAt: { $ne: null } });
      return { success: Boolean(inTrash), deletedId: id };
    },
    // Back from Recently deleted, as it was. Null when there is no such book
    // (purged, or never existed); a book that is not deleted is returned as is.
    restoreBook: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { id } = validateRestoreBook(rawArgs);
      if (!validObjectId(id)) return null;
      await Book.updateOne(
        { _id: id, deletedAt: { $ne: null } },
        { $unset: { deletedAt: "", deletedBy: "", deleteFilesOnPurge: "" } },
        { timestamps: false },
      );
      return await findBookFor(userId, id);
    },
    saveBookProfile: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { input } = validateSaveBookProfile(rawArgs);

      const set = {};
      const unset = {};
      if (typeof input?.kindleEmail === "string") {
        set.kindleEmail = input.kindleEmail.trim();
      }

      if (typeof input?.deviceWord === "string") {
        const word = normalizeDeviceWord(input.deviceWord);
        if (!word) {
          // Empty string clears the word.
          unset.deviceWord = "";
        } else if (!isValidDeviceWord(word)) {
          throw userError(
            "Secret word must be 3-24 characters, start with a letter, and contain only letters, numbers or hyphens",
            "BAD_USER_INPUT"
          );
        } else {
          const taken = await Profile.findOne(
            { deviceWord: word, userId: { $ne: userId } },
            { _id: 1 }
          ).lean();
          if (taken) throw userError("That word is already taken", "CONFLICT");
          set.deviceWord = word;
        }
      }

      const updateDoc = { $setOnInsert: { userId } };
      if (Object.keys(set).length) updateDoc.$set = set;
      if (Object.keys(unset).length) updateDoc.$unset = unset;

      try {
        return await Profile.findOneAndUpdate({ userId }, updateDoc, {
          upsert: true,
          new: true,
          lean: true,
        });
      } catch (err) {
        // Racing writers can slip past the pre-check; the unique sparse index
        // is the real arbiter.
        if (err && err.code === 11000) {
          throw userError("That word is already taken", "CONFLICT");
        }
        throw err;
      }
    },
    saveLibraryFilter: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { input } = validateSaveLibraryFilter(rawArgs);

      const name = typeof input?.name === "string" ? input.name.trim() : "";
      if (!name) throw userError("Filter name is required", "BAD_USER_INPUT");

      const str = (v, fallback = "") => (typeof v === "string" ? v : fallback);
      const ownedFilterRaw = str(input?.ownedFilter) || "all";
      const ownedFilter =
        ownedFilterRaw === "owned" || ownedFilterRaw === "unowned" ? ownedFilterRaw : "all";

      const preset = {
        id: generateFilterId(),
        name,
        sortBy: str(input?.sortBy) || undefined,
        sortDir: str(input?.sortDir) || "asc",
        searchQuery: str(input?.searchQuery),
        authorFilter: str(input?.authorFilter),
        tagFilter: str(input?.tagFilter),
        shelfFilter: str(input?.shelfFilter) || "all",
        ownedFilter,
        // Backward compatibility: prefer explicit ownedFilter, but also
        // respect a legacy boolean ownedOnly from older clients.
        ownedOnly:
          ownedFilter === "owned" ? true : ownedFilter === "unowned" ? false : !!input?.ownedOnly,
      };
      // The whole BookFilterInput (C2), checked by the same schema as the
      // query's. Views saved without one open through the legacy fields.
      if (input?.filter && typeof input.filter === "object") preset.filter = input.filter;

      const profile = await Profile.findOneAndUpdate(
        { userId },
        { $setOnInsert: { userId }, $push: { savedFilters: preset } },
        { upsert: true, new: true, lean: true }
      );

      return savedFiltersOf(profile);
    },
    deleteLibraryFilter: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { id } = validateDeleteLibraryFilter(rawArgs);

      const profile = await Profile.findOneAndUpdate(
        { userId },
        { $pull: { savedFilters: { id } } },
        { new: true, lean: true }
      );

      return savedFiltersOf(profile);
    },
    addBookShelf: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { label: rawLabel } = validateAddBookShelf(rawArgs);

      const label =
        typeof rawLabel === "string" ? rawLabel.trim().replace(/\s+/g, " ") : "";
      if (!label) throw userError("Shelf name is required", "BAD_USER_INPUT");
      if (label.length > MAX_CUSTOM_SHELF_LABEL) {
        throw userError(
          `Shelf name must be ${MAX_CUSTOM_SHELF_LABEL} characters or fewer`,
          "BAD_USER_INPUT"
        );
      }
      const id = customShelfIdFromLabel(label);
      if (!id) {
        throw userError("Shelf name needs at least one letter or number", "BAD_USER_INPUT");
      }

      const existing = await Profile.findOne({ userId }, { customShelves: 1 }).lean();
      const current = Array.isArray(existing?.customShelves) ? existing.customShelves : [];
      if (current.some((s) => s.id === id)) {
        throw userError("You already have a shelf with that name", "CONFLICT");
      }
      if (current.length >= MAX_CUSTOM_SHELVES) {
        throw userError(
          `You can have up to ${MAX_CUSTOM_SHELVES} custom shelves`,
          "BAD_USER_INPUT"
        );
      }

      return await Profile.findOneAndUpdate(
        { userId },
        { $setOnInsert: { userId }, $push: { customShelves: { id, label } } },
        { upsert: true, new: true, lean: true }
      );
    },
    // Removing a shelf also clears it from the CALLER's books sitting on it —
    // only theirs: a shelf is per reader, and another reader may have a
    // custom shelf with the same slug.
    removeBookShelf: async (_, rawArgs, { user }) => {
      const userId = requireUser(user);
      const { id: rawId } = validateRemoveBookShelf(rawArgs);
      const id = String(rawId || "");
      if (!id.startsWith(CUSTOM_SHELF_PREFIX)) {
        throw userError("Only custom shelves can be removed", "BAD_USER_INPUT");
      }

      const profile = await Profile.findOneAndUpdate(
        { userId },
        { $pull: { customShelves: { id } } },
        { new: true, lean: true }
      );
      const cleared = await BookReading.updateMany({ userId: String(userId), shelf: id }, { $unset: { shelf: "" } });

      return { profile, clearedBooks: cleared?.modifiedCount ?? 0 };
    },
  },
  BookSavedFilter: {
    // Mapped when the view loads, never stored: the saved view keeps what
    // it was saved with, and a later vocabulary change maps it again.
    viewTags: (parent) => mapViewTags(savedViewTags(parent)),
  },
  BookProfile: {
    customShelves: (parent) =>
      Array.isArray(parent?.customShelves) ? parent.customShelves : [],
    savedFilters: (parent) => savedFiltersOf(parent),
    createdAt: (parent) => parent.createdAt,
    updatedAt: (parent) => parent.updatedAt,
  },
};
