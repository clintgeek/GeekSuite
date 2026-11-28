import { gql } from 'graphql-tag';

export const typeDefs = gql`

  type Task {
    id: ID!
    content: String!
    signifier: String
    status: String
    priority: Int
    note: String
    tags: [String]
    dueDate: Date
    """
    True when \`dueDate\` carries a time of day, false when it is a date only.
    Always a boolean. Rows written before the field existed are read with the
    legacy rule (a dueDate at exactly UTC midnight is date-only) — which is
    wrong for a task timed at 6 pm US-Central, and why the flag exists.
    """
    hasDueTime: Boolean
    "The IANA zone a repeating series keeps its wall-clock time in, or null."
    timeZone: String
    originalDate: Date
    migratedFrom: String
    migratedTo: String
    isBacklog: Boolean
    taskType: String
    recurrencePattern: String @deprecated(reason: "Legacy recurrence enum. Use recurrenceRule (RRULE) — tasks created with recurrencePattern are translated server-side and this field is left as 'none'.")
    recurrenceRule: String
    seriesId: String
    isSeriesMaster: Boolean
    originalDueDate: Date
    """
    The entry this one is a step of, when it is a step of something. Carries
    enough to caption a row that is showing up on its own in the log.
    """
    parentTask: Task
    """
    This entry's steps, in the order the writer put them in. Empty for the
    overwhelming majority of entries, and resolved lazily, so asking for it in
    a log view costs nothing for the tasks that have none.
    """
    subtasks: [Task!]!
    "How many steps this entry has. Cheap — it is the stored list's length."
    subtaskCount: Int!
    "How many of those steps are done."
    completedSubtaskCount: Int!
    completedAt: Date
    cancelledAt: Date
    "Why this task is parked, when it is blocked. Null otherwise; 280 chars max."
    blockedReason: String
    "When the task was parked. Non-null exactly while status is 'blocked'."
    blockedAt: Date
    """
    The owner marked this task private: the desktop UI hides its words until
    clicked, and its reminder push says "Private task due" instead of them.
    Always a boolean (false for tasks written before the field existed).
    """
    private: Boolean
    collectionId: ID
    createdAt: Date
    updatedAt: Date
  }

  enum EditScope {
    THIS_INSTANCE
    ALL_INSTANCES
    FUTURE_INSTANCES
  }

  """
  A browser registered to receive task reminders. One row per device; the push
  service's \`endpoint\` URL is the device's identity.
  """
  type PushSubscription {
    id: ID!
    endpoint: String!
    userAgent: String
    createdAt: Date
  }

  input PushSubscriptionKeysInput {
    p256dh: String!
    auth: String!
  }

  "The shape \`PushSubscription#toJSON()\` produces in the browser, plus a UA."
  input PushSubscriptionInput {
    endpoint: String!
    keys: PushSubscriptionKeysInput!
    userAgent: String
  }

  input UpdateTaskInput {
    content: String
    signifier: String
    status: String
    priority: Int
    note: String
    tags: [String]
    dueDate: Date
    isBacklog: Boolean
    recurrencePattern: String @deprecated(reason: "Legacy recurrence enum — translated to recurrenceRule server-side. Send recurrenceRule instead.")
    recurrenceRule: String
    "Set to file this task into a collection, or null to take it out of one."
    collectionId: ID
    "Mark the task private (true) or not (false). null is read as false."
    private: Boolean
    """
    Does \`dueDate\` carry a time? Omitted (or null) while \`dueDate\` is sent:
    derived with the legacy rule (UTC midnight = date only).
    """
    hasDueTime: Boolean
    "IANA zone for a repeating series' wall-clock time (America/Chicago)."
    timeZone: String
  }

  type Query {
    tasks(status: String, tags: [String]): [Task!]!
    task(id: ID!): Task
    # \`tzOffsetMinutes\` is the CALLER'S UTC offset FOR THE REQUESTED DATE, in
    # JavaScript's sign convention (minutes west of UTC, so US-Central summer
    # is 300). Per-date, not per-now, so the browser resolves its own DST
    # instead of the server guessing.
    #
    # Without it these fall back to UTC calendar days, which is right for a
    # date-only \`dueDate\` and wrong for one carrying a TIME: a task due 8pm
    # US-Central is stored 01:00Z the next day and appeared on tomorrow's
    # page, while its reminder fired at 8pm and linked to a page that did not
    # contain it. Omitting the argument is still valid and still behaves the
    # old way.
    dailyTasks(date: String, tzOffsetMinutes: Int): [Task!]!
    weeklyTasks(date: String, tzOffsetMinutes: Int): [Task!]!
    monthlyTasks(startDate: String, endDate: String, tzOffsetMinutes: Int): [Task!]!
    allTasks: [Task!]!
    """
    The caller's manual task order for one LOCAL day (\`yyyy-MM-dd\`), as
    saved by saveDailyTaskOrder — real task ids and \`virtual_<masterId>_<epochMs>\`
    occurrence ids, in order. Empty when nothing was saved for that day.
    """
    dailyTaskOrder(dateKey: String!): [ID!]!
    taskTags: [TagCount!]!
    tasksByTag(tag: String!): [Task!]!
    """
    The server's VAPID application server key, base64url-encoded — what the
    browser needs to call \`pushManager.subscribe\`. Null when reminders are not
    configured on this deployment, which the client reads as "unsupported".
    """
    pushVapidKey: String
    "Every push subscription (device) the caller has registered."
    pushSubscriptions: [PushSubscription!]!
  }

  type Mutation {
    """
    \`clientId\` makes the create idempotent: a second createTask from the same
    user with the same clientId returns the task the first one made, with no
    error and no duplicate (a retried request, a double Enter, NoteGeek's
    "Send tasks" re-run). \`hasDueTime\` says whether \`dueDate\` carries a
    time; omitted, it is derived with the legacy UTC-midnight rule.
    \`status: "completed"\` stamps \`completedAt\` (and "cancelled",
    \`cancelledAt\`). The RRULE must repeat daily at most, with sane COUNT and
    INTERVAL — anything that would expand to more than ~one row a day is a
    BAD_USER_INPUT error.

    Recurrence is expressed as \`recurrenceRule\` — an RRULE string of the form
    \`DTSTART:20260315T090000Z\\nRRULE:FREQ=WEEKLY\`. A task created with one
    becomes a series master and its occurrences are expanded per view window.
    \`recurrencePattern\` is accepted for backward compatibility only and is
    translated to an equivalent RRULE at create time.
    """
    createTask(content: String!, signifier: String, status: String, priority: Int, tags: [String], dueDate: Date, createdAt: Date, updatedAt: Date, note: String, recurrencePattern: String @deprecated(reason: "Legacy recurrence enum — translated to recurrenceRule server-side. Send recurrenceRule instead."), recurrenceRule: String, isSeriesMaster: Boolean @deprecated(reason: "Ignored. A task is a series master exactly when it carries a recurrenceRule."), collectionId: ID, private: Boolean, clientId: String, hasDueTime: Boolean, timeZone: String): Task!
    updateTask(id: ID!, input: UpdateTaskInput!, editScope: EditScope): Task!
    deleteTask(id: ID!, editScope: EditScope): DeleteResponse!
    """
    Change a task's status. On a repeating series MASTER (the row createTask
    returns for a repeating task) this is refused (BAD_USER_INPUT) unless
    \`editScope\` is ALL_INSTANCES: ticking "vitamins (daily)" straight after
    adding it used to complete the whole series. Occurrences
    (\`virtual_…\` ids and their override rows) are unaffected by editScope.
    """
    updateTaskStatus(id: ID!, status: String!, editScope: EditScope): Task!
    saveDailyTaskOrder(dateKey: String!, orderedTaskIds: [ID!]!): SaveOrderResponse!
    updateTodoPreferences(theme: String!): JSON!
    """
    Register (or refresh) this browser for task reminders. Keyed by endpoint,
    so calling it repeatedly from the same device is idempotent.
    """
    savePushSubscription(input: PushSubscriptionInput!): PushSubscription!
    "Unregister one device. Returns false when the endpoint was not the caller's."
    removePushSubscription(endpoint: String!): DeleteResponse!
  }
`;
