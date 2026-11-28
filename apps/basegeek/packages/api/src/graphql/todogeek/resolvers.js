import { format } from 'date-fns';
import { GraphQLError } from 'graphql';
import taskService from './services/taskService.js';
import reminderService, { effectiveHasDueTime } from './services/reminderService.js';
import { normalizeTags } from '@geeksuite/tags';
import { spellingsOf } from '../shared/tagSpellings.js';
import {
  validateInput,
  createTaskSchema,
  updateTaskArgsSchema,
  saveDailyTaskOrderArgsSchema,
  dailyTaskOrderArgsSchema,
} from './validation.js';

const validateCreateTask = validateInput(createTaskSchema);
const validateUpdateTask = validateInput(updateTaskArgsSchema);
const validateSaveDailyTaskOrder = validateInput(saveDailyTaskOrderArgsSchema);
const validateDailyTaskOrder = validateInput(dailyTaskOrderArgsSchema);

/** Every stored spelling of any of `tags`, for `$in` (`shared/tagSpellings.js`). */
async function spellingsOfAll(Model, scope, tags) {
  const lists = await Promise.all(tags.map((t) => spellingsOf(Model, scope, t)));
  return [...new Set(lists.flat())];
}

/**
 * The service layer throws transport-agnostic errors tagged with a `code`;
 * a caller-error (a transition the task's state does not allow) becomes a
 * 400-style GraphQLError so the client's `handleApiError` can tell it apart
 * from a server fault. Anything else propagates untouched.
 */
function rethrowUserError(err) {
  if (err?.code === 'BAD_USER_INPUT') {
    throw new GraphQLError(err.message, {
      extensions: { code: 'BAD_USER_INPUT', http: { status: err.status ?? 400 } },
    });
  }
  throw err;
}

/**
 * The signed-in user's id for a TASK query, or an UNAUTHENTICATED error.
 *
 * These queries used to answer an anonymous caller with `[]` and HTTP 200, so
 * an expired session (or an anonymous fall-through) looked exactly like
 * "Nothing due today" — a list that had quietly emptied itself. The shared
 * Apollo error link reads UNAUTHENTICATED as "refresh the session once, then
 * sign in again", which is what should happen. (Plan item 1.12.)
 */
function requireTaskReader(context) {
  const userId = context.user?.id;
  if (!userId) {
    throw new GraphQLError('Unauthorized: sign in to read tasks', {
      extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
    });
  }
  return userId;
}

export const resolvers = {
  Query: {
    tasks: async (_, { status, tags }, context) => {
      const userId = requireTaskReader(context);
      const filter = { createdBy: userId };
      if (status) filter.status = status;
      const { default: Task } = await import('./models/Task.js');
      // Any of the tags, in the suite standard — and any legacy spelling of
      // them still stored (`geekSuite` for `geek-suite`) until the migration.
      if (tags && tags.length > 0) filter.tags = { $in: await spellingsOfAll(Task, { createdBy: userId }, tags) };
      return Task.find(filter).sort({ originalDate: -1 });
    },
    task: async (_, { id }, context) => {
      const userId = requireTaskReader(context);
      return taskService.getTaskById(id, userId);
    },
    // The caller's manual order for one local day (Today's drag-to-reorder).
    // Signed out reads as "no order", like dailyTasks.
    dailyTaskOrder: async (_, rawArgs, context) => {
      const userId = requireTaskReader(context);
      const { dateKey } = validateDailyTaskOrder(rawArgs);
      return taskService.getDailyOrder({ userId, dateKey });
    },
    dailyTasks: async (_, { date, tzOffsetMinutes = null }, context) => {
      const userId = requireTaskReader(context);
      const dateStr = date || format(new Date(), 'yyyy-MM-dd');
      return taskService.getTasksForDateRange({ userId, startDate: dateStr, endDate: dateStr, viewType: 'daily', tzOffsetMinutes });
    },
    weeklyTasks: async (_, { date, tzOffsetMinutes = null }, context) => {
      const userId = requireTaskReader(context);
      const dateStr = date || format(new Date(), 'yyyy-MM-dd');
      return taskService.getTasksForDateRange({ userId, startDate: dateStr, endDate: dateStr, viewType: 'weekly', tzOffsetMinutes });
    },
    monthlyTasks: async (_, { startDate, endDate, tzOffsetMinutes = null }, context) => {
      const userId = requireTaskReader(context);
      const sDate = startDate || format(new Date(), 'yyyy-MM-dd');
      const eDate = endDate || format(new Date(), 'yyyy-MM-dd');
      return taskService.getTasksForDateRange({ userId, startDate: sDate, endDate: eDate, viewType: 'monthly', tzOffsetMinutes });
    },
    allTasks: async (_, __, context) => {
      const userId = requireTaskReader(context);
      return taskService.getTasksForDateRange({ userId, startDate: new Date(), endDate: new Date(), viewType: 'all' });
    },
    taskTags: async (_, __, context) => {
      const userId = requireTaskReader(context);
      return taskService.getTagsForUser(userId);
    },
    tasksByTag: async (_, { tag }, context) => {
      const userId = requireTaskReader(context);
      return taskService.getTasksByTags(userId, [tag]);
    },

    // Auth-gated even though the key is public: an unauthenticated caller has
    // nothing to subscribe with, and the client reads null as "reminders off".
    pushVapidKey: (_, __, context) => {
      const userId = context.user?.id;
      if (!userId) return null;
      return reminderService.vapidPublicKey();
    },
    pushSubscriptions: async (_, __, context) => {
      const userId = context.user?.id;
      if (!userId) return [];
      return reminderService.listSubscriptions(userId);
    },
  },

  Mutation: {
    createTask: async (_, rawArgs, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      const args = validateCreateTask(rawArgs);
      const taskData = { ...args, createdBy: userId };
      if (args.createdAt) taskData.createdAt = new Date(args.createdAt);
      if (args.dueDate) taskData.dueDate = new Date(args.dueDate);
      if (args.updatedAt) taskData.updatedAt = new Date(args.updatedAt);
      try {
        return await taskService.createTask(taskData);
      } catch (err) {
        return rethrowUserError(err);
      }
    },
    updateTask: async (_, rawArgs, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      const { id, input, editScope } = validateUpdateTask(rawArgs);
      // Sanitize: only pass fields that exist on the Task schema.
      // taskType is a virtual, createdAt/updatedAt/createdBy are managed server-side.
      const { taskType, createdAt, updatedAt, createdBy, __typename, ...safeInput } = input || {};
      let task;
      try {
        task = await taskService.updateTask(id, safeInput, editScope, userId);
      } catch (err) {
        rethrowUserError(err);
      }
      if (!task) throw new Error('Task not found');
      return task;
    },

    // Add preference sync mutation if needed, or stick to the central /api/users/preferences
    updateTodoPreferences: async (_, { theme }, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      
      const { User } = await import('../../models/user.js');
      const user = await User.findByIdAndUpdate(userId, { $set: { 'preferences.theme': theme } }, { new: true });
      return user.preferences;
    },
    deleteTask: async (_, { id, editScope }, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      let result;
      try {
        result = await taskService.deleteTask(id, editScope, userId);
      } catch (err) {
        rethrowUserError(err);
      }
      if (!result) throw new Error('Task not found');
      return { success: true, message: 'Task deleted successfully' };
    },
    updateTaskStatus: async (_, { id, status, editScope = null }, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      let task;
      try {
        task = await taskService.updateTaskStatus(id, status, userId, editScope);
      } catch (err) {
        rethrowUserError(err);
      }
      if (!task) throw new Error('Task not found');
      return task;
    },
    saveDailyTaskOrder: async (_, rawArgs, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      const { dateKey, orderedTaskIds } = validateSaveDailyTaskOrder(rawArgs);
      let doc;
      try {
        doc = await taskService.saveDailyOrder({ userId, dateKey, orderedTaskIds });
      } catch (err) {
        return rethrowUserError(err);
      }
      return { success: true, updatedAt: doc.updatedAt.toISOString() };
    },

    savePushSubscription: async (_, { input }, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      return reminderService.saveSubscription(input, userId);
    },
    removePushSubscription: async (_, { endpoint }, context) => {
      const userId = context.user?.id;
      if (!userId) throw new Error('Unauthorized');
      const removed = await reminderService.removeSubscription(endpoint, userId);
      return {
        success: removed,
        message: removed ? 'Push subscription removed' : 'No such push subscription',
      };
    },
  },

  Task: {
    id: (task) => task._id ? task._id.toString() : task.id?.toString(),
    collectionId: (task) => (task.collectionId ? task.collectionId.toString() : null),
    // A row from before the field existed, or a lean/virtual object without
    // it, is simply not private.
    private: (task) => task.private === true,
    // Contract C2: the stored flag, or the legacy UTC-midnight rule for a row
    // without one. Always a boolean.
    hasDueTime: (task) => effectiveHasDueTime(task),
    timeZone: (task) => task.timeZone || null,
    // Read in the suite standard, so a task tagged before it (`geekSuite`)
    // shows — and is next saved as — `geek-suite` even before the migration.
    tags: (task) => (Array.isArray(task.tags) ? normalizeTags(task.tags) : task.tags),
    // Both sides of the parent/child link are resolved lazily and from the
    // stored `subtasks` array, which is the order of record. A list view that
    // does not select them pays nothing; one that does pays a single extra
    // query per task that actually HAS children (the array is empty for
    // almost every entry, and an empty array short-circuits before any I/O).
    subtasks: async (task, _, context) => {
      const userId = context.user?.id;
      if (!userId) return [];
      return taskService.getSubtasks(task, userId);
    },
    subtaskCount: (task) => (Array.isArray(task.subtasks) ? task.subtasks.length : 0),
    completedSubtaskCount: async (task, _, context) => {
      const userId = context.user?.id;
      if (!userId) return 0;
      const children = await taskService.getSubtasks(task, userId);
      return children.filter((c) => c.status === 'completed').length;
    },
    parentTask: async (task, _, context) => {
      const userId = context.user?.id;
      if (!userId) return null;
      return taskService.getParentTask(task, userId);
    },
  },
  PushSubscription: { id: (sub) => (sub._id ? sub._id.toString() : sub.id?.toString()) },
};
