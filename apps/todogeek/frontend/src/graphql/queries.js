import { gql } from '@apollo/client';

/**
 * TASK_FAMILY — the parent/child link, selected as one piece so the task list
 * query and every task mutation payload agree on its shape.
 *
 * Two rules are baked in:
 *   - A child is selected in full, because an expanded row renders it as a
 *     real entry (content, signifier, priority, tags, its own due date) and
 *     the `2/5` chip counts statuses out of this same array.
 *   - A child selects no `subtasks` of its own. Nesting stops at one level in
 *     the gateway, and a self-referential fragment would not terminate.
 *
 * Selecting it on a mutation payload is what keeps the normalised cache
 * honest: a completed child comes back inside its parent's array, so every
 * cached copy of that parent updates itself.
 */
export const TASK_FAMILY = gql`
  fragment TaskFamily on Task {
    parentTask {
      id
      content
      status
    }
    subtasks {
      id
      content
      signifier
      status
      priority
      note
      tags
      dueDate
      originalDate
      taskType
      completedAt
      cancelledAt
      createdAt
      updatedAt
    }
  }
`;

export const GET_ALL_TASKS = gql`
  query GetAllTasks {
    allTasks {
      id
      content
      signifier
      status
      priority
      note
      tags
      dueDate
      originalDate
      migratedFrom
      migratedTo
      isBacklog
      blockedReason
      private
      hasDueTime
      blockedAt
      taskType
      collectionId
      recurrenceRule
      seriesId
      isSeriesMaster
      completedAt
      cancelledAt
      createdAt
      updatedAt
      ...TaskFamily
    }
  }
  ${TASK_FAMILY}
`;

export const GET_PUSH_VAPID_KEY = gql`
  query GetPushVapidKey {
    pushVapidKey
  }
`;

/**
 * Today's manual order for one LOCAL day (`yyyy-MM-dd`) — real task ids and
 * `virtual_<seriesId>_<epochMs>` occurrence ids, Today block then Anytime
 * block (utils/manualOrder.js). Written by SAVE_DAILY_TASK_ORDER, whose
 * `update` rewrites this root field (hooks/useDailyOrder.js).
 */
export const GET_DAILY_TASK_ORDER = gql`
  query GetDailyTaskOrder($dateKey: String!) {
    dailyTaskOrder(dateKey: $dateKey)
  }
`;
