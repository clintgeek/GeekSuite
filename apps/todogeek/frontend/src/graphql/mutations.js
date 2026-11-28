import { gql } from '@apollo/client';
import { TASK_FAMILY } from './queries';

// Both select the full card/apply shape (TEMPLATE_FIELDS). They used to return
// `{ id, name }`, which TemplateContext then spliced into its list — so a newly
// created template had no `content` and applying it created nothing, and an
// edited one lost its body until the next page load.

export const CREATE_TASK = gql`
  mutation CreateTask($content: String!, $signifier: String, $status: String, $priority: Int, $tags: [String], $dueDate: Date, $createdAt: Date, $updatedAt: Date, $note: String, $recurrenceRule: String, $collectionId: ID, $private: Boolean, $clientId: String, $hasDueTime: Boolean, $timeZone: String) {
    createTask(content: $content, signifier: $signifier, status: $status, priority: $priority, tags: $tags, dueDate: $dueDate, createdAt: $createdAt, updatedAt: $updatedAt, note: $note, recurrenceRule: $recurrenceRule, collectionId: $collectionId, private: $private, clientId: $clientId, hasDueTime: $hasDueTime, timeZone: $timeZone) {
      id
      content
      signifier
      status
      priority
      note
      tags
      dueDate
      originalDate
      originalDueDate
      migratedFrom
      migratedTo
      isBacklog
      blockedReason
      private
      hasDueTime
      timeZone
      blockedAt
      taskType
      recurrencePattern
      recurrenceRule
      seriesId
      isSeriesMaster
      collectionId
      createdAt
      updatedAt
      ...TaskFamily
    }
  }
  ${TASK_FAMILY}
`;

export const UPDATE_TASK = gql`
  mutation UpdateTask($id: ID!, $input: UpdateTaskInput!, $editScope: EditScope) {
    updateTask(id: $id, input: $input, editScope: $editScope) {
      id
      content
      signifier
      status
      priority
      note
      tags
      dueDate
      originalDate
      originalDueDate
      migratedFrom
      migratedTo
      isBacklog
      blockedReason
      private
      hasDueTime
      timeZone
      blockedAt
      taskType
      recurrencePattern
      recurrenceRule
      seriesId
      isSeriesMaster
      collectionId
      createdAt
      updatedAt
      ...TaskFamily
    }
  }
  ${TASK_FAMILY}
`;

export const DELETE_TASK = gql`
  mutation DeleteTask($id: ID!, $editScope: EditScope) {
    deleteTask(id: $id, editScope: $editScope) {
      success
      message
    }
  }
`;

export const UPDATE_TASK_STATUS = gql`
  mutation UpdateTaskStatus($id: ID!, $status: String!, $editScope: EditScope) {
    updateTaskStatus(id: $id, status: $status, editScope: $editScope) {
      id
      content
      signifier
      status
      completedAt
      cancelledAt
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
      createdAt
      updatedAt
      ...TaskFamily
    }
  }
  ${TASK_FAMILY}
`;

export const SAVE_DAILY_TASK_ORDER = gql`
  mutation SaveDailyTaskOrder($dateKey: String!, $orderedTaskIds: [ID!]!) {
    saveDailyTaskOrder(dateKey: $dateKey, orderedTaskIds: $orderedTaskIds) {
      success
      updatedAt
    }
  }
`;

export const SAVE_PUSH_SUBSCRIPTION = gql`
  mutation SavePushSubscription($input: PushSubscriptionInput!) {
    savePushSubscription(input: $input) {
      id
      endpoint
    }
  }
`;

export const REMOVE_PUSH_SUBSCRIPTION = gql`
  mutation RemovePushSubscription($endpoint: String!) {
    removePushSubscription(endpoint: $endpoint) {
      success
    }
  }
`;
