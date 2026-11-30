import type { REMINDER_OPTIONS, SHOPPING_CATEGORIES } from "./constants";
import type { MEAL_TYPES } from './constants';

export type UserRole = 'parent' | 'child';
export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  profile_id: string | null;
  currency: string;
  language: string;
  week_start_day: number | null;
  avatar_url: string | null;
  disabled_modules: string[];
  guardian_ids: string[];
}

export interface Family {
  id: string;
  name: string;
  createdAt: string;
}
export interface FamilyAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  profile_id: string | null;
  guardian_ids: string[];
}
export interface MemberInviteLink {
  link: string;
  expires_at: string;
}

export interface FamilyMember {
  id: string;
  name: string;
  role: string;
  color: string;
  birthdate: string | null;
  allergies: string[];
  medications: string[];
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  notes: string | null;
  avatar_url: string | null;
  created_at: string;
  linked_user_id: string | null;
  has_login: boolean;
  updated_at: string;
}

export interface CreateFamilyMemberInput {
  name: string;
  role?: string;
  birthdate?: string;
  color?: string;
  allergies?: string[];
  medications?: string[];
  emergency_contact_name?: string;
  emergency_contact_phone?: string;
  notes?: string;
}

export type UpdateFamilyMemberInput = Partial<CreateFamilyMemberInput>;

export interface Task {
  id: string;
  user_id: string | null;
  family_id: string | null;
  title: string;
  description: string | null;
  is_completed: boolean;
  due_date: string | null;
  frequency: string | null;
  priority: string | null;
  completed_at: string | null;
  points: number;
  assigned_to: string | null;
  pending_approval: boolean;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  hidden_from: string[];
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  due_date?: string;
  frequency?: string;
  priority?: string;
  points?: number;
  assigned_to?: string | null;
  hidden_from?: string[];
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  is_completed?: boolean;
  due_date?: string;
  frequency?: string;
  priority?: string;
  points?: number;
  assigned_to?: string | null;
  hidden_from?: string[];
}

export interface TaskStatistics {
  total: number;
  completed: number;
  pending: number;
  completionRate: number;
  byPriority: {
    High: number;
    Medium: number;
    Low: number;
  };
}

export interface ShoppingItem {
  id: string;
  name: string;
  quantity: number;
  unit: string | null;
  price: number | null;
  category: (typeof SHOPPING_CATEGORIES)[number];
  notes: string | null;
  checked: boolean;
  created_at: string;
  created_by: string | null;
  hidden_from: string[];
}

export interface Appointment {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  start_time: string;
  end_time: string;
  member_id: string | null;
  color: string;
  reminder_minutes: (typeof REMINDER_OPTIONS)[number] | null;
  created_by: string | null;
  hidden_from: string[];
}


export interface MealPlan {
  id: string;
  date: string;
  meal_type: (typeof MEAL_TYPES)[number];
  custom_meal: string | null;
  notes: string | null;
  created_at: string;
  created_by: string | null;
  hidden_from: string[];
}

export interface CreateMealPlanInput {
  date: string;
  meal_type: (typeof MEAL_TYPES)[number];
  custom_meal?: string;
  notes?: string;
  hidden_from?: string[];
}

export type UpdateMealPlanInput = Partial<CreateMealPlanInput>;

export type BudgetEntryType = 'expense' | 'income';

export interface BudgetTransaction {
  id: string;
  type: BudgetEntryType;
  amount: number;
  category: string;
  description: string | null;
  date: string;
  created_at: string;
	owner_id: string;
}

export interface CreateBudgetTransactionInput {
  type: BudgetEntryType;
  amount: number;
  category: string;
  description?: string;
  date?: string;
}

export interface BudgetCategorySummary {
  category: string;
  spent: number;
  limit: number | null;
}

export interface BudgetSummary {
  month: string;
  income: number;
  expenses: number;
  balance: number;
  byCategory: BudgetCategorySummary[];
  allowance: number | null;	
}

export interface Note {
  id: string;
  title: string;
  content: string;
  is_private: boolean;
  author_id: string;
  author_name: string | null;
  is_mine: boolean;
  created_at: string;
  updated_at: string;
  hidden_from: string[];
}

export interface NoteInput {
  title: string;
  content: string;
  is_private: boolean;
  hidden_from?: string[];
}

export type RewardTransactionType = 'earned' | 'redeemed' | 'adjusted';

export interface RewardMemberSummary {
  id: string;
  name: string;
  color: string;
  role: string;
  balance: number;
  earned: number;
  redeemed: number;
}

export interface RewardPendingTask {
  id: string;
  title: string;
  points: number;
  assigned_to: string | null;
  member_name: string | null;
}

export interface RewardsSummary {
  members: RewardMemberSummary[];
  pending: RewardPendingTask[];
}

export interface RewardTransaction {
  id: string;
  member_id: string;
  member_name: string | null;
  task_id: string | null;
  points: number;
  type: RewardTransactionType;
  note: string | null;
  created_at: string;
}

export interface Guardianship {
  guardian_id: string;
  child_id: string;
}

export interface BudgetProposal {
  id: string;
  kind: 'allowance' | 'join';
  subject_id: string;
  subject_name: string | null;
  amount: number | null;
  proposed_by: string;
  proposed_by_name: string | null;
  expires_at: string;
  approved_by: string[];
}

export interface BudgetGroupMember {
  user_id: string;
  name: string;
  share_entries: boolean;
  leaves_at: string | null;
}

export interface BudgetGroupInfo {
  group: { id: string; name: string | null };
  membership: { share_entries: boolean; leaves_at: string | null };
  members: BudgetGroupMember[];
  pending: BudgetProposal[];
}

export interface BudgetGroupSummary {
  month: string;
  income: number;
  expenses: number;
  balance: number;
  shared_entries: (BudgetTransaction & { owner_name: string })[] | null;
}