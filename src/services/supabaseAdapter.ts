import { getSupabaseClient, isSupabaseConfigured } from '../supabaseClient';
import type {
  AnnouncementItem,
  CallSession,
  ExpenseEntry,
  MemberProfile,
  TaskItem,
} from '../types';

export type ActiveDataBackend = 'supabase' | 'firebase';

/**
 * Returns the active database backend. Automatically switches to 'supabase'
 * as soon as VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are configured.
 */
export function getActiveDataBackend(): ActiveDataBackend {
  return isSupabaseConfigured() ? 'supabase' : 'firebase';
}

export interface SupabaseOrgSummary {
  members: MemberProfile[];
  tasks: TaskItem[];
  expenses: ExpenseEntry[];
  announcements: AnnouncementItem[];
  recentCalls: CallSession[];
}

export async function fetchOrgTasksFromSupabase(orgId: string): Promise<TaskItem[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('org_tasks')
    .select(
      'id, board_id, column_key, title, description, priority, done, progress, due, reminder_minutes, assignee_uid, assignee_name'
    )
    .eq('org_id', orgId)
    .order('created_at', { ascending: false })
    .limit(200);

  if (error || !data) {
    throw new Error('Could not load tasks from Supabase.');
  }

  return data.map((row) => ({
    id: row.id as string,
    boardId: (row.board_id as string) || undefined,
    column: (row.column_key as TaskItem['column']) || 'todo',
    title: row.title as string,
    description: (row.description as string) || '',
    priority: (row.priority as TaskItem['priority']) || 'medium',
    done: Boolean(row.done),
    progress: Number(row.progress) || 0,
    due: (row.due as string) || '',
    reminderMinutes:
      row.reminder_minutes !== null && row.reminder_minutes !== undefined
        ? Number(row.reminder_minutes)
        : undefined,
    assigneeUid: (row.assignee_uid as string) || undefined,
    assigneeName: (row.assignee_name as string) || 'Unassigned',
  }));
}

export async function upsertOrgTaskInSupabase(
  orgId: string,
  task: TaskItem,
  createdByUid?: string
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured yet.');

  const { error } = await supabase.from('org_tasks').upsert({
    id: task.id,
    org_id: orgId,
    board_id: task.boardId || null,
    column_key: task.column || (task.done ? 'done' : 'todo'),
    title: task.title,
    description: task.description || '',
    priority: task.priority || 'medium',
    done: Boolean(task.done),
    progress: task.progress ?? (task.done ? 100 : 0),
    due: task.due || '',
    reminder_minutes: task.reminderMinutes ?? null,
    assignee_uid: task.assigneeUid || null,
    assignee_name: task.assigneeName || 'Unassigned',
    created_by: createdByUid || null,
  });

  if (error) {
    throw new Error('Could not save task to Supabase.');
  }
}

export async function deleteOrgTaskInSupabase(orgId: string, taskId: string): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured yet.');

  const { error } = await supabase
    .from('org_tasks')
    .delete()
    .eq('org_id', orgId)
    .eq('id', taskId);

  if (error) {
    throw new Error('Could not delete task from Supabase.');
  }
}

export async function fetchOrgFinanceFromSupabase(orgId: string): Promise<ExpenseEntry[]> {
  const supabase = getSupabaseClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('org_finance_entries')
    .select('id, label, amount, kind, category, entry_date')
    .eq('org_id', orgId)
    .order('entry_date', { ascending: false })
    .limit(300);

  if (error || !data) {
    throw new Error('Could not load finance records from Supabase.');
  }

  return data.map((row) => ({
    id: row.id as string,
    label: row.label as string,
    amount: Number(row.amount) || 0,
    kind: row.kind === 'income' ? 'income' : 'expense',
    category: (row.category as string) || 'General',
    date: (row.entry_date as string) || '',
  }));
}

export async function upsertOrgFinanceInSupabase(
  orgId: string,
  entry: ExpenseEntry,
  currency = 'UGX',
  createdByUid?: string
): Promise<void> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase is not configured yet.');

  const { error } = await supabase.from('org_finance_entries').upsert({
    id: entry.id,
    org_id: orgId,
    label: entry.label,
    amount: Number(entry.amount) || 0,
    kind: entry.kind,
    category: entry.category || 'General',
    entry_date: entry.date,
    currency,
    created_by: createdByUid || null,
  });

  if (error) {
    throw new Error('Could not save finance entry to Supabase.');
  }
}

export function subscribeOrgTasksRealtime(
  orgId: string,
  onChange: () => void
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};

  const channel = supabase
    .channel(`org-tasks-${orgId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'org_tasks',
        filter: `org_id=eq.${orgId}`,
      },
      () => onChange()
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}

export function subscribeOrgMessagesRealtime(
  groupId: string,
  onInsert: (payload: Record<string, unknown>) => void
): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => {};

  const channel = supabase
    .channel(`group-msg-${groupId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'org_group_messages',
        filter: `group_id=eq.${groupId}`,
      },
      (event) => onInsert(event.new as Record<string, unknown>)
    )
    .subscribe();

  return () => {
    void supabase.removeChannel(channel);
  };
}
