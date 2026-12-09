'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getSupabase } from '../../lib/supabase';
import { db } from '../../lib/db';
import { enqueueSyncEvent, getSyncOutboxQueue } from '../../lib/syncOutbox';
import { generateClientUuid, mergeTasksWithOutbox } from '../../lib/offlineMerge';
import { soundFx } from '../../lib/audio';
import {
  CheckCircle2,
  Plus,
  Trash2,
  Check,
  ChevronDown,
  GripVertical,
  Flag,
  CircleDot,
  Sparkles,
  RotateCcw,
} from 'lucide-react';
import { useRankTheme } from '../../hooks/useRankTheme';
import { useAuth } from '../../context/AuthContext';
import { useStudy } from '../../context/StudyContext';
import { useStudyMode } from '../../context/StudyModeContext';
import { getTodoStorageKey, isRealUserAccount } from '../../lib/userCache';
import toast from 'react-hot-toast';
import { parseSmartTasks, isMultiTaskPaste } from '../../lib/smartTaskParser';
import { motion, AnimatePresence } from 'framer-motion';
import { PageHeader, PageEmptyState, HAIRLINE_LIST_CLASS, GOLD_OUTLINE_BTN_CLASS } from '../common/PageShell';
import { hapticTick, hapticMedium, hapticSuccess, hapticWarning } from '../../lib/haptics';

export interface DailyTodo {
  id: string;
  task: string;
  is_completed: boolean;
  priority?: 'low' | 'medium' | 'high';
  subject_id?: string;
  user_id?: string;
  created_at?: string;
}

type TodoUndoAction =
  | { type: 'delete'; items: Array<{ todo: DailyTodo; index: number }> }
  | { type: 'toggle'; id: string; prevCompleted: boolean };

function normalizeTodo(t: any): DailyTodo {
  return {
    id: t.id || `local-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    task: t.task || t.title || '',
    is_completed: Boolean(t.is_completed ?? t.completed),
    priority: t.priority || 'medium',
    subject_id: t.subject_id || undefined,
    user_id: t.user_id,
    created_at: t.created_at || new Date().toISOString(),
  };
}

export function DailyTodoList({ isEmbedded = false }: { isEmbedded?: boolean } = {}) {
  const [todos, setTodos] = useState<DailyTodo[]>([]);
  const [taskInput, setTaskInput] = useState('');
  const [isCompletedOpen, setIsCompletedOpen] = useState(true);
  const { theme } = useRankTheme();
  const { user, isAuthenticated } = useAuth();
  const { subjects, setSelectedSubjectId } = useStudy();
  const { isFocus } = useStudyMode();
  const activeUserId = isAuthenticated && isRealUserAccount(user?.id) ? user.id : 'guest';
  const activeUserIdRef = useRef<string>(activeUserId);
  activeUserIdRef.current = activeUserId;

  const [filter, setFilter] = useState<'all' | 'active' | 'completed' | 'high'>('all');
  const [taskPriority, setTaskPriority] = useState<'low' | 'medium' | 'high'>('medium');
  const [isPriorityDropdownOpen, setIsPriorityDropdownOpen] = useState(false);
  const priorityDropdownRef = useRef<HTMLDivElement>(null);
  const [taskSubjectId, setTaskSubjectId] = useState<string>('none');
  const [isSubjectDropdownOpen, setIsSubjectDropdownOpen] = useState(false);
  const subjectDropdownRef = useRef<HTMLDivElement>(null);
  const [bulkAddFeedback, setBulkAddFeedback] = useState<{ count: number; visible: boolean }>({ count: 0, visible: false });

  // Dismiss custom dropdowns on outside click or Escape key
  useEffect(() => {
    function handleClickOutside(event: MouseEvent | TouchEvent) {
      if (subjectDropdownRef.current && !subjectDropdownRef.current.contains(event.target as Node)) {
        setIsSubjectDropdownOpen(false);
      }
      if (priorityDropdownRef.current && !priorityDropdownRef.current.contains(event.target as Node)) {
        setIsPriorityDropdownOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setIsSubjectDropdownOpen(false);
        setIsPriorityDropdownOpen(false);
      }
    }

    if (isSubjectDropdownOpen || isPriorityDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isSubjectDropdownOpen, isPriorityDropdownOpen]);

  const handleFocusTask = (subjectId?: string) => {
    if (!isFocus && subjectId && subjectId !== 'none') {
      setSelectedSubjectId(subjectId);
    }
    window.dispatchEvent(new CustomEvent('switch_tab', { detail: 'timer' }));
  };

  // Drag and drop reordering states
  const [draggableRowId, setDraggableRowId] = useState<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragOverPosition, setDragOverPosition] = useState<'above' | 'below'>('above');

  const inFlightOpsRef = useRef<number>(0);
  const [undoStack, setUndoStack] = useState<TodoUndoAction[]>([]);
  const undoStackRef = useRef<TodoUndoAction[]>([]);
  undoStackRef.current = undoStack;
  const [undoBanner, setUndoBanner] = useState<{ label: string; action: TodoUndoAction } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showUndoBanner = (label: string, action: TodoUndoAction) => {
    if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    setUndoBanner({ label, action });
    undoTimerRef.current = setTimeout(() => {
      setUndoBanner(null);
      undoTimerRef.current = null;
    }, 3000);
  };

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) clearTimeout(undoTimerRef.current);
    };
  }, []);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleItemDrop = (targetId: string) => {
    const sourceId = draggingId;
    if (!sourceId || sourceId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      setDraggableRowId(null);
      return;
    }

    setTodos(prev => {
      const sourceIndex = prev.findIndex(t => t.id === sourceId);
      const targetIndex = prev.findIndex(t => t.id === targetId);
      if (sourceIndex === -1 || targetIndex === -1) return prev;

      const next = [...prev];
      const [moved] = next.splice(sourceIndex, 1);

      let insertIndex = next.findIndex(t => t.id === targetId);
      if (dragOverPosition === 'below') {
        insertIndex += 1;
      }
      next.splice(insertIndex, 0, moved);

      saveLocal(next);
      soundFx.playReactionPop();
      return next;
    });

    setDraggingId(null);
    setDragOverId(null);
    setDraggableRowId(null);
  };

  // Local storage & Dexie IndexedDB persistence helper scoped strictly by user_id (Offline First)
  const saveLocal = (items: DailyTodo[], targetUserId: string = activeUserIdRef.current) => {
    const uid = targetUserId || 'guest';
    try {
      const scopedItems = items
        .filter((t) => !t.user_id || t.user_id === uid)
        .map((t) => ({ ...t, user_id: uid }));

      localStorage.setItem(getTodoStorageKey(uid), JSON.stringify(scopedItems));
      window.dispatchEvent(new CustomEvent('studypulse_todos_updated', { detail: { userId: uid } }));

      if (typeof window !== 'undefined' && db && db.tasks) {
        const offlineItems = scopedItems.map((t) => ({
          id: t.id,
          user_id: uid,
          task: t.task,
          is_completed: Boolean(t.is_completed),
          priority: (t.priority || 'medium') as 'low' | 'medium' | 'high',
          due_date: (t as any).due_date,
          estimated_minutes: (t as any).estimated_minutes,
          subject_id: t.subject_id || null,
          created_at: t.created_at || new Date().toISOString(),
          updated_at: new Date().toISOString(),
        }));
        db.tasks
          .clear()
          .then(() => (offlineItems.length > 0 ? db.tasks.bulkPut(offlineItems) : undefined))
          .catch(() => {});
      }
    } catch (err) {
      console.warn('Failed to save todos to local storage:', err);
    }
  };

  const enqueueTaskFallback = (
    action: 'create' | 'update' | 'delete',
    payload: Record<string, any>,
    entityId?: string,
    updatedAt?: string,
    targetUserId: string = activeUserIdRef.current
  ) => {
    if (!isRealUserAccount(targetUserId)) return;
    enqueueSyncEvent('task', action, { ...payload, user_id: targetUserId }, entityId, updatedAt).catch(() => {});
  };

  // 1. User-scoped load from Dexie & localStorage + authoritative fetch from Supabase
  useEffect(() => {
    let isCurrentEffect = true;
    const scopedUid = activeUserId;
    inFlightOpsRef.current = 0;

    // Reset immediately on user switch / sign-out so previous account tasks never flash
    setTodos([]);

    const syncFromLocal = (event?: Event) => {
      if (!isCurrentEffect) return;
      const detailUid = (event as CustomEvent<{ userId?: string }> | undefined)?.detail?.userId;
      if (detailUid && detailUid !== scopedUid) return;

      try {
        const saved = localStorage.getItem(getTodoStorageKey(scopedUid));
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) {
            const scoped = parsed
              .filter((t: any) => !t?.user_id || t.user_id === scopedUid)
              .map((t: any) => ({ ...normalizeTodo(t), user_id: scopedUid }));
            queueMicrotask(() => {
              if (isCurrentEffect && activeUserIdRef.current === scopedUid) {
                setTodos(scoped);
              }
            });
          }
        } else {
          queueMicrotask(() => {
            if (isCurrentEffect && activeUserIdRef.current === scopedUid) {
              setTodos([]);
            }
          });
        }
      } catch (err) {
        console.warn('Failed to parse local todos:', err);
      }
    };

    const handleAccountCleared = () => {
      if (!isCurrentEffect) return;
      setTodos([]);
    };

    // Read only tasks belonging to this active user from Dexie first
    if (typeof window !== 'undefined' && db && db.tasks) {
      db.tasks
        .where('user_id')
        .equals(scopedUid)
        .toArray()
        .then((cached) => {
          if (!isCurrentEffect || activeUserIdRef.current !== scopedUid) return;
          if (cached && cached.length > 0) {
            setTodos(cached.map(normalizeTodo));
          }
        })
        .catch(() => {});
    }

    syncFromLocal();
    window.addEventListener('studypulse_todos_updated', syncFromLocal);
    window.addEventListener('studyio:account-cleared', handleAccountCleared);

    // 2. Fetch remote todos from Supabase once per active session
    let lastRemoteFetchAt = 0;
    const fetchRemoteTodos = async (force = false) => {
      if (!isRealUserAccount(scopedUid)) return;
      if (inFlightOpsRef.current > 0) return;
      const now = Date.now();
      if (!force && now - lastRemoteFetchAt < 2500) return;
      lastRemoteFetchAt = now;

      const supabase = getSupabase();
      if (!supabase) return;

      try {
        // Use local session token rather than firing a remote auth.getUser() roundtrip on startup
        const { data: { session } } = await supabase.auth.getSession();
        const sessionUid = session?.user?.id;
        if (!isCurrentEffect || !sessionUid || sessionUid !== scopedUid) {
          return;
        }

        const { data, error } = await supabase
          .from('todos')
          .select('*')
          .eq('user_id', sessionUid)
          .order('created_at', { ascending: true });

        if (error) {
          console.error(error);
          return;
        }

        // Avoid overwriting if user switched or a mutation started while in-flight
        if (!isCurrentEffect || activeUserIdRef.current !== sessionUid || inFlightOpsRef.current > 0) {
          return;
        }

        if (data) {
          const remoteTodos = data.map((row) => ({ ...normalizeTodo(row), user_id: sessionUid }));
          const outboxEvents = await getSyncOutboxQueue().catch(() => []);
          if (!isCurrentEffect || activeUserIdRef.current !== sessionUid || inFlightOpsRef.current > 0) {
            return;
          }
          setTodos((prev) => {
            const merged = mergeTasksWithOutbox<DailyTodo>(remoteTodos, prev, outboxEvents, sessionUid);
            saveLocal(merged, sessionUid);
            return merged;
          });
        }
      } catch (err) {
        console.error(err);
      }
    };

    fetchRemoteTodos();

    const handleAfterReconnectSync = () => {
      if (isCurrentEffect) {
        void fetchRemoteTodos(true);
      }
    };
    window.addEventListener('studyio:sync-pull-after-push', handleAfterReconnectSync);

    // Listen to Supabase auth state changes (e.g. login/logout) to refresh or clear list
    const supabase = getSupabase();
    if (supabase) {
      const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
        if (!isCurrentEffect) return;
        if (event === 'SIGNED_OUT' || !session?.user) {
          setTodos([]);
          return;
        }
        if (event !== 'INITIAL_SESSION' && session.user.id === scopedUid) {
          fetchRemoteTodos();
        }
      });
      return () => {
        isCurrentEffect = false;
        subscription.unsubscribe();
        window.removeEventListener('studypulse_todos_updated', syncFromLocal);
        window.removeEventListener('studyio:account-cleared', handleAccountCleared);
        window.removeEventListener('studyio:sync-pull-after-push', handleAfterReconnectSync);
      };
    }

    return () => {
      isCurrentEffect = false;
      window.removeEventListener('studypulse_todos_updated', syncFromLocal);
      window.removeEventListener('studyio:account-cleared', handleAccountCleared);
      window.removeEventListener('studyio:sync-pull-after-push', handleAfterReconnectSync);
    };
  }, [activeUserId]);

  // 3a. Bulk Add Tasks: Optimistic batch update + Supabase batch insert + UUID replacement
  const handleBulkAddTasks = async (taskTitles: string[]) => {
    if (!taskTitles || taskTitles.length === 0) return;

    const opUid = activeUserIdRef.current;
    inFlightOpsRef.current += 1;
    const now = Date.now();

    const optimisticItems: DailyTodo[] = taskTitles.map((task, idx) => ({
      id: generateClientUuid(),
      task,
      is_completed: false,
      priority: taskPriority,
      subject_id: taskSubjectId === 'none' ? undefined : taskSubjectId,
      user_id: opUid,
      created_at: new Date(now + idx * 50).toISOString(),
    }));

    // Immediately update local state and fallback localStorage in a single batch
    setTodos(prev => {
      const updated = [...prev, ...optimisticItems];
      saveLocal(updated, opUid);
      return updated;
    });

    setTaskInput('');
    hapticMedium();
    soundFx.playReactionPop();
    setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    // Show temporary feedback indicator
    setBulkAddFeedback({
      count: taskTitles.length,
      visible: true,
    });
    setTimeout(() => {
      setBulkAddFeedback(prev => ({ ...prev, visible: false }));
    }, 4500);

    // Toast UX feedback
    toast.success(`Added ${taskTitles.length} task${taskTitles.length === 1 ? '' : 's'} to your list`, {
      icon: '✨',
      style: {
        borderRadius: '12px',
        background: 'var(--surface, #1e293b)',
        color: 'var(--text, #ffffff)',
        border: '1px solid var(--border, rgba(255, 255, 255, 0.1))',
        fontSize: '13px',
        fontWeight: '600',
        boxShadow: '0 4px 16px rgba(0, 0, 0, 0.4)',
      },
      duration: 3500,
    });

    const supabase = getSupabase();
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      optimisticItems.forEach((item) => {
        enqueueTaskFallback('create', item, item.id, item.created_at, opUid);
      });
      inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
      return;
    }

    try {
      const { data: { user: authUser }, error: userError } = await supabase.auth.getUser();
      if (userError || !authUser || authUser.id !== opUid) {
        if (!authUser && isRealUserAccount(opUid)) {
          optimisticItems.forEach((item) => {
            enqueueTaskFallback('create', item, item.id, item.created_at, opUid);
          });
        }
        inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
        return;
      }

      const rows = optimisticItems.map(item => ({
        id: item.id,
        task: item.task,
        is_completed: false,
        user_id: authUser.id,
        priority: item.priority,
        subject_id: item.subject_id || null,
        created_at: item.created_at,
      }));

      const { data, error } = await supabase
        .from('todos')
        .insert(rows)
        .select();

      if (error) {
        console.error('Supabase bulk insert error:', error);
        optimisticItems.forEach((item) => {
          enqueueTaskFallback('create', item, item.id, item.created_at, opUid);
        });
      } else if (data && Array.isArray(data) && activeUserIdRef.current === authUser.id) {
        const realTodos = data.map(normalizeTodo);
        const tempIdSet = new Set(optimisticItems.map(item => item.id));

        setTodos(prev => {
          const updated = prev.map(t => {
            if (!tempIdSet.has(t.id)) return t;
            const match = realTodos.find(r => r.task === t.task);
            return match ? { ...t, id: match.id, user_id: match.user_id } : t;
          });
          saveLocal(updated, authUser.id);
          return updated;
        });
      }
    } catch (err) {
      console.error('Supabase bulk insert exception:', err);
      optimisticItems.forEach((item) => {
        enqueueTaskFallback('create', item, item.id, item.created_at, opUid);
      });
    } finally {
      inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
    }
  };

  // 3b. Intercept Multi-line Paste (onPaste)
  const handleInputPaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    const clipboardText = e.clipboardData.getData('text');
    if (!clipboardText) return;

    if (isMultiTaskPaste(clipboardText)) {
      const parsedTasks = parseSmartTasks(clipboardText);
      if (parsedTasks.length > 1) {
        e.preventDefault();
        await handleBulkAddTasks(parsedTasks);
        return;
      } else if (parsedTasks.length === 1 && clipboardText.includes('\n')) {
        // Prevent raw newline block in single-line input, insert cleaned task title
        e.preventDefault();
        setTaskInput(parsedTasks[0]);
        return;
      }
    }
  };

  // 3c. Add Task: Supports single task or multi-line/smart split submission
  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawInput = taskInput.trim();
    if (!rawInput) return;

    // Check if the input contains multiple tasks (e.g. pasted or typed with markers or newlines)
    const parsedTasks = parseSmartTasks(rawInput);
    if (parsedTasks.length > 1) {
      await handleBulkAddTasks(parsedTasks);
      return;
    }

    const newTaskText = parsedTasks.length === 1 ? parsedTasks[0] : rawInput;

    const opUid = activeUserIdRef.current;
    inFlightOpsRef.current += 1;

    const tempId = generateClientUuid();
    const optimisticItem: DailyTodo = {
      id: tempId,
      task: newTaskText,
      is_completed: false,
      priority: taskPriority,
      subject_id: taskSubjectId === 'none' ? undefined : taskSubjectId,
      user_id: opUid,
      created_at: new Date().toISOString(),
    };

    // Immediately update local state and fallback localStorage
    setTodos(prev => {
      const updated = [...prev, optimisticItem];
      saveLocal(updated, opUid);
      return updated;
    });

    hapticMedium();
    setTaskInput('');
    // Retain input focus across mobile and desktop so the keyboard remains open
    // for rapid entry until the user explicitly dismisses it or presses the back button.
    setTimeout(() => {
      inputRef.current?.focus();
    }, 10);

    const supabase = getSupabase();
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      enqueueTaskFallback('create', optimisticItem, optimisticItem.id, optimisticItem.created_at, opUid);
      inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
      return;
    }

    try {
      const { data: { user: authUser }, error: userError } = await supabase.auth.getUser();
      if (userError || !authUser || authUser.id !== opUid) {
        if (!authUser && isRealUserAccount(opUid)) {
          enqueueTaskFallback('create', optimisticItem, optimisticItem.id, optimisticItem.created_at, opUid);
        }
        inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
        return;
      }

      const { data, error } = await supabase
        .from('todos')
        .insert({ 
          id: tempId,
          task: newTaskText, 
          is_completed: false, 
          user_id: authUser.id,
          priority: taskPriority,
          subject_id: taskSubjectId === 'none' ? null : taskSubjectId,
          created_at: optimisticItem.created_at,
        })
        .select()
        .single();

      if (error) {
        console.error(error);
        enqueueTaskFallback('create', optimisticItem, optimisticItem.id, optimisticItem.created_at, opUid);
      } else if (data && activeUserIdRef.current === authUser.id) {
        setTodos(prev => {
          const updated = prev.map(t => (t.id === tempId ? normalizeTodo(data) : t));
          saveLocal(updated, authUser.id);
          return updated;
        });
      }
    } catch (err) {
      console.error(err);
      enqueueTaskFallback('create', optimisticItem, optimisticItem.id, optimisticItem.created_at, opUid);
    } finally {
      inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
    }
  };

  // 4. Toggle Task Completion
  const handleToggleTask = async (id: string, currentCompleted: boolean) => {
    const nextCompleted = !currentCompleted;
    if (nextCompleted) {
      hapticSuccess();
      soundFx.playReactionPop();
    } else {
      hapticTick();
    }

    const opUid = activeUserIdRef.current;
    setUndoStack(prev => [...prev.slice(-19), { type: 'toggle', id, prevCompleted: currentCompleted }]);
    inFlightOpsRef.current += 1;

    // Immediate local state update without lag
    setTodos(prev => {
      const updated = prev.map(t => (t.id === id ? { ...t, is_completed: nextCompleted } : t));
      saveLocal(updated, opUid);
      return updated;
    });

    const updatedAt = new Date().toISOString();
    const supabase = getSupabase();
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      enqueueTaskFallback('update', { id, is_completed: nextCompleted }, id, updatedAt, opUid);
    } else if (!id.startsWith('temp-') && !id.startsWith('local-')) {
      try {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser && authUser.id === opUid) {
          const { error } = await supabase
            .from('todos')
            .update({ is_completed: nextCompleted })
            .eq('id', id)
            .eq('user_id', authUser.id);

          if (error) {
            console.error(error);
            enqueueTaskFallback('update', { id, is_completed: nextCompleted }, id, updatedAt, opUid);
          }
        }
      } catch (err) {
        console.error(err);
        enqueueTaskFallback('update', { id, is_completed: nextCompleted }, id, updatedAt, opUid);
      }
    }

    inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
  };

  // 5. Delete Task
  const handleDeleteTask = async (id: string) => {
    const opUid = activeUserIdRef.current;
    const deletedIndex = todos.findIndex(t => t.id === id);
    const deletedItem = deletedIndex >= 0 ? todos[deletedIndex] : null;
    if (deletedItem) {
      const entry: TodoUndoAction = { type: 'delete', items: [{ todo: deletedItem, index: deletedIndex }] };
      setUndoStack(prev => [...prev.slice(-19), entry]);
      showUndoBanner('Task deleted', entry);
    }

    hapticWarning();
    inFlightOpsRef.current += 1;

    // Immediate local update
    setTodos(prev => {
      const updated = prev.filter(t => t.id !== id);
      saveLocal(updated, opUid);
      return updated;
    });

    const deletedAt = new Date().toISOString();
    const supabase = getSupabase();
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      enqueueTaskFallback('delete', { id }, id, deletedAt, opUid);
    } else if (!id.startsWith('temp-') && !id.startsWith('local-')) {
      try {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser && authUser.id === opUid) {
          const { error } = await supabase
            .from('todos')
            .delete()
            .eq('id', id)
            .eq('user_id', authUser.id);

          if (error) {
            console.error(error);
            enqueueTaskFallback('delete', { id }, id, deletedAt, opUid);
          }
        }
      } catch (err) {
        console.error(err);
        enqueueTaskFallback('delete', { id }, id, deletedAt, opUid);
      }
    }

    inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
  };

  // 6. In-place Edit of Task Text
  const handleUpdateTaskText = async (id: string, newText: string) => {
    const opUid = activeUserIdRef.current;
    setTodos(prev => {
      const updated = prev.map(t => (t.id === id ? { ...t, task: newText } : t));
      saveLocal(updated, opUid);
      return updated;
    });

    const updatedAt = new Date().toISOString();
    const supabase = getSupabase();
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      enqueueTaskFallback('update', { id, task: newText }, id, updatedAt, opUid);
    } else if (!id.startsWith('temp-') && !id.startsWith('local-')) {
      try {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser && authUser.id === opUid) {
          const { error } = await supabase
            .from('todos')
            .update({ task: newText })
            .eq('id', id)
            .eq('user_id', authUser.id);
          if (error) {
            console.error(error);
            enqueueTaskFallback('update', { id, task: newText }, id, updatedAt, opUid);
          }
        }
      } catch (err) {
        console.error(err);
        enqueueTaskFallback('update', { id, task: newText }, id, updatedAt, opUid);
      }
    }
  };

  // 7. Clear All Completed Tasks
  const handleClearCompleted = async () => {
    const opUid = activeUserIdRef.current;
    const clearedItems = todos
      .map((t, index) => ({ todo: t, index }))
      .filter(entry => entry.todo.is_completed);
    if (clearedItems.length === 0) return;

    const undoEntry: TodoUndoAction = { type: 'delete', items: clearedItems };
    setUndoStack(prev => [...prev.slice(-19), undoEntry]);
    showUndoBanner(`Cleared ${clearedItems.length} completed`, undoEntry);

    hapticWarning();
    inFlightOpsRef.current += 1;
    const completedIds: string[] = clearedItems.map(c => c.todo.id);

    setTodos(prev => {
      const active = prev.filter(t => !t.is_completed);
      saveLocal(active, opUid);
      return active;
    });

    const deletedAt = new Date().toISOString();
    const supabase = getSupabase();
    if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      completedIds.forEach((id) => {
        enqueueTaskFallback('delete', { id }, id, deletedAt, opUid);
      });
    } else {
      try {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser && authUser.id === opUid) {
          for (const id of completedIds) {
            if (!id.startsWith('temp-') && !id.startsWith('local-')) {
              const { error } = await supabase
                .from('todos')
                .delete()
                .eq('id', id)
                .eq('user_id', authUser.id);
              if (error) {
                enqueueTaskFallback('delete', { id }, id, deletedAt, opUid);
              }
            }
          }
        }
      } catch (err) {
        console.error(err);
        completedIds.forEach((id) => {
          enqueueTaskFallback('delete', { id }, id, deletedAt, opUid);
        });
      }
    }

    inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
  };

  // 8. Undo Last Todo Action (Delete, Clear Completed, or Toggle)
  const handleUndo = async (specificAction?: TodoUndoAction) => {
    const stack = undoStackRef.current;
    const action = specificAction || stack[stack.length - 1];
    if (!action) return;

    hapticMedium();
    setUndoStack(prev => {
      if (specificAction) {
        const idx = prev.lastIndexOf(specificAction);
        if (idx >= 0) return [...prev.slice(0, idx), ...prev.slice(idx + 1)];
        return prev;
      }
      return prev.slice(0, -1);
    });

    const opUid = activeUserIdRef.current;

    if (action.type === 'toggle') {
      inFlightOpsRef.current += 1;
      setTodos(prev => {
        const updated = prev.map(t => (t.id === action.id ? { ...t, is_completed: action.prevCompleted } : t));
        saveLocal(updated, opUid);
        return updated;
      });
      const updatedAt = new Date().toISOString();
      const supabase = getSupabase();
      if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        enqueueTaskFallback('update', { id: action.id, is_completed: action.prevCompleted }, action.id, updatedAt, opUid);
      } else if (!action.id.startsWith('temp-') && !action.id.startsWith('local-')) {
        try {
          const { data: { user: authUser } } = await supabase.auth.getUser();
          if (authUser && authUser.id === opUid) {
            const { error } = await supabase
              .from('todos')
              .update({ is_completed: action.prevCompleted })
              .eq('id', action.id)
              .eq('user_id', authUser.id);
            if (error) {
              enqueueTaskFallback('update', { id: action.id, is_completed: action.prevCompleted }, action.id, updatedAt, opUid);
            }
          }
        } catch {
          enqueueTaskFallback('update', { id: action.id, is_completed: action.prevCompleted }, action.id, updatedAt, opUid);
        }
      }
      inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
      return;
    }

    // Restore deleted task(s) at their original positions
    const restoredPairs = action.items.map(({ todo, index }) => ({
      index,
      tempId: `temp-undo-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      todo,
    }));

    setTodos(prev => {
      const next = [...prev];
      const sorted = [...restoredPairs].sort((a, b) => a.index - b.index);
      for (const pair of sorted) {
        const exists = next.some(t => t.id === pair.todo.id);
        if (!exists) {
          const insertAt = Math.min(Math.max(0, pair.index), next.length);
          next.splice(insertAt, 0, { ...pair.todo, id: pair.tempId });
        }
      }
      saveLocal(next, opUid);
      return next;
    });

    inFlightOpsRef.current += 1;
    const supabase = getSupabase();
    for (const pair of restoredPairs) {
      const payload = {
        task: pair.todo.task,
        is_completed: pair.todo.is_completed,
        priority: pair.todo.priority || 'medium',
        subject_id: pair.todo.subject_id || null,
        created_at: pair.todo.created_at || new Date().toISOString(),
      };
      if (!supabase || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        enqueueTaskFallback('create', { ...pair.todo, id: pair.tempId }, pair.tempId, payload.created_at, opUid);
        continue;
      }
      try {
        const { data: { user: authUser } } = await supabase.auth.getUser();
        if (authUser && authUser.id === opUid) {
          const { data, error } = await supabase
            .from('todos')
            .insert({ ...payload, user_id: authUser.id })
            .select()
            .single();
          if (error) {
            enqueueTaskFallback('create', { ...pair.todo, id: pair.tempId }, pair.tempId, payload.created_at, opUid);
          } else if (data && activeUserIdRef.current === authUser.id) {
            setTodos(prev => {
              const updated = prev.map(t => (t.id === pair.tempId ? normalizeTodo(data) : t));
              saveLocal(updated, authUser.id);
              return updated;
            });
          }
        }
      } catch {
        enqueueTaskFallback('create', { ...pair.todo, id: pair.tempId }, pair.tempId, payload.created_at, opUid);
      }
    }
    inFlightOpsRef.current = Math.max(0, inFlightOpsRef.current - 1);
  };

  const completedTodos = todos.filter(t => t.is_completed);
  const progressPercent = todos.length > 0 ? Math.round((completedTodos.length / todos.length) * 100) : 0;

  const filteredTodos = todos.filter(t => {
    if (filter === 'active') return !t.is_completed;
    if (filter === 'completed') return t.is_completed;
    if (filter === 'high') return t.priority === 'high';
    return true;
  });

  const displayActiveTodos = filteredTodos.filter(t => !t.is_completed);
  const displayCompletedTodos = filteredTodos.filter(t => t.is_completed);

  const currentSubject = subjects.find(s => s.id === taskSubjectId);
  const currentSubjectName = taskSubjectId === 'none' || !currentSubject ? 'General' : currentSubject.name;
  const currentSubjectColor = currentSubject?.color || (taskSubjectId === 'none' ? '#71717a' : '#10B981');

  const handleSelectSubject = (id: string) => {
    hapticTick();
    setTaskSubjectId(id);
    setIsSubjectDropdownOpen(false);
  };

  return (
    <div className="space-y-6 relative flex flex-col w-full">
      <div className="space-y-4">
        <PageHeader
          title="Tasks"
          subtitle={
            <>
              <span className="font-mono text-white/85 font-semibold">{completedTodos.length}</span>
              <span> of </span>
              <span className="font-mono">{todos.length}</span>
              <span> done</span>
            </>
          }
          actions={
            <div className="flex items-center gap-2 overflow-x-auto no-scrollbar [mask-image:linear-gradient(to_right,black_88%,transparent)] sm:[mask-image:none] pr-4 sm:pr-0">
              {(['all', 'active', 'completed', 'high'] as const).map(f => {
                const isSelected = filter === f;
                const label =
                  f === 'high' ? 'High priority' : f.charAt(0).toUpperCase() + f.slice(1);
                return (
                  <button
                    type="button"
                    key={f}
                    onClick={() => {
                      hapticTick();
                      setFilter(f);
                    }}
                    className={`h-[34px] px-3.5 rounded-full text-[14px] font-sans font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                      isSelected
                        ? 'bg-[#E8C46A]/[0.08] border border-[#E8C46A]/55 text-[#E8C46A]'
                        : 'bg-white/[0.04] border border-white/[0.1] text-white/70 hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          }
        />

        {/* Slim 4px Gold Progress Bar */}
        {todos.length > 0 && (
          <div className="h-1 w-full rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full bg-[#E6C15A] transition-[width] duration-250 ease-out motion-reduce:transition-none"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        )}
      </div>

      {/* Add Field (52px pill input, no outer card) */}
      <form
        onSubmit={handleAddTask}
        className={`flex flex-col md:flex-row md:items-center gap-2.5 relative ${
          isSubjectDropdownOpen || isPriorityDropdownOpen ? 'z-30' : 'z-20'
        }`}
      >
        <div className="flex-1 h-[52px] px-4 rounded-full bg-white/[0.04] border border-white/[0.1] focus-within:border-[#E8C46A]/60 focus-within:bg-white/[0.06] transition-colors duration-150 flex items-center gap-3">
          <Plus className="w-4 h-4 text-white/50 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={taskInput}
            onChange={e => setTaskInput(e.target.value)}
            onPaste={handleInputPaste}
            placeholder="Add a task, or paste a list to add many at once."
            aria-label="Add a task, or paste a list to add many at once"
            className="w-full bg-transparent text-[15px] text-white placeholder:text-white/45 focus:outline-none font-sans"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Priority Dropdown */}
          <div
            className="relative"
            ref={priorityDropdownRef}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                hapticTick();
                setIsPriorityDropdownOpen(prev => !prev);
                setIsSubjectDropdownOpen(false);
              }}
              className="h-[34px] px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[13px] font-medium text-white/80 hover:text-white transition-colors duration-150 cursor-pointer select-none inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
              aria-haspopup="listbox"
              aria-expanded={isPriorityDropdownOpen}
              title="Select task priority"
            >
              <Flag
                className={`w-3.5 h-3.5 shrink-0 ${
                  taskPriority === 'high'
                    ? 'text-[#E6C15A] fill-[#E6C15A]/25'
                    : taskPriority === 'medium'
                    ? 'text-white/60'
                    : 'text-white/40'
                }`}
              />
              <span className="capitalize">{taskPriority}</span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-white/50 shrink-0 transition-transform duration-150 ${
                  isPriorityDropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <AnimatePresence>
              {isPriorityDropdownOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  onMouseDown={(e) => e.stopPropagation()}
                  onTouchStart={(e) => e.stopPropagation()}
                  className="absolute left-0 top-full mt-1.5 z-50 min-w-[130px] rounded-xl bg-[#0c0c0e]/95 backdrop-blur-xl border border-white/10 shadow-2xl shadow-black/80 p-1.5 select-none pointer-events-auto"
                  role="listbox"
                >
                  {(['low', 'medium', 'high'] as const).map((p) => {
                    const isSelected = taskPriority === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          hapticTick();
                          setTaskPriority(p);
                          setIsPriorityDropdownOpen(false);
                        }}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          hapticTick();
                          setTaskPriority(p);
                          setIsPriorityDropdownOpen(false);
                        }}
                        className={`w-full rounded-lg px-3 py-2 text-xs tracking-wide transition-colors flex items-center justify-between text-left cursor-pointer ${
                          isSelected
                            ? p === 'high'
                              ? 'bg-rose-500/15 border border-rose-500/25 text-rose-200 font-semibold'
                              : p === 'medium'
                              ? 'bg-[#FF8A00]/20 border border-[#FF8A00]/40 text-[#FFC480] font-semibold'
                              : 'bg-white/15 border border-white/30 text-white font-semibold'
                            : p === 'high'
                            ? 'text-rose-300 hover:text-white hover:bg-rose-500/10'
                            : p === 'medium'
                            ? 'text-[#FFB054] hover:text-white hover:bg-[#FF8A00]/15'
                            : 'text-white/80 hover:text-white hover:bg-white/[0.08]'
                        }`}
                        role="option"
                        aria-selected={isSelected}
                      >
                        <div className="flex items-center gap-2">
                          <Flag
                            className={`w-3.5 h-3.5 ${
                              p === 'high'
                                ? 'text-rose-400 fill-rose-400/20'
                                : p === 'medium'
                                ? 'text-[#FF8A00] fill-[#FF8A00]/25'
                                : 'text-white fill-white/20'
                            }`}
                          />
                          <span className={`capitalize ${p === 'medium' ? 'text-[#FFB054]' : p === 'high' ? 'text-rose-300' : 'text-white'}`}>
                            {p}
                          </span>
                        </div>
                        {isSelected && (
                          <Check className={`w-3.5 h-3.5 shrink-0 ml-2 ${p === 'medium' ? 'text-[#FF8A00]' : p === 'high' ? 'text-rose-400' : 'text-white'}`} />
                        )}
                      </button>
                    );
                  })}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Custom Subject Dropdown (hidden in Focus mode) */}
          {!isFocus && (
            <div
              className="relative"
              ref={subjectDropdownRef}
              onMouseDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  setIsSubjectDropdownOpen(prev => !prev);
                  setIsPriorityDropdownOpen(false);
                }}
                className="h-[34px] px-3 rounded-full bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-[13px] font-medium text-white/80 hover:text-white transition-colors duration-150 cursor-pointer select-none inline-flex items-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                aria-haspopup="listbox"
                aria-expanded={isSubjectDropdownOpen}
                title="Select study subject"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: currentSubjectColor }}
                />
                <span className="truncate max-w-[105px] sm:max-w-[140px] text-[13px]">
                  {currentSubjectName}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-white/50 shrink-0 transition-transform duration-150 ${
                    isSubjectDropdownOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <AnimatePresence>
                {isSubjectDropdownOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: -4, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: -4, scale: 0.98 }}
                    transition={{ duration: 0.15, ease: 'easeOut' }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onTouchStart={(e) => e.stopPropagation()}
                    className="absolute left-0 top-full mt-1.5 z-50 min-w-[180px] max-w-[260px] rounded-xl bg-[#0c0c0e]/95 backdrop-blur-xl border border-white/10 shadow-2xl shadow-black/80 p-1.5 select-none pointer-events-auto"
                    role="listbox"
                  >
                    <div className="max-h-60 overflow-y-auto space-y-0.5 scrollbar-thin scrollbar-thumb-white/10">
                      {/* Option: General */}
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSelectSubject('none');
                        }}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleSelectSubject('none');
                        }}
                        className={`w-full rounded-lg px-3 py-2 text-xs tracking-wide transition-colors flex items-center justify-between text-left cursor-pointer ${
                          taskSubjectId === 'none'
                            ? 'bg-white/[0.1] text-white font-semibold'
                            : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                        }`}
                        role="option"
                        aria-selected={taskSubjectId === 'none'}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <span className="w-2 h-2 rounded-full shrink-0 bg-zinc-500" />
                          <span className="truncate">General</span>
                        </div>
                        {taskSubjectId === 'none' && (
                          <Check className="w-3.5 h-3.5 text-white shrink-0 ml-2" />
                        )}
                      </button>

                      {/* User Subjects */}
                      {subjects.map(s => {
                        const isSelected = taskSubjectId === s.id;
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleSelectSubject(s.id);
                            }}
                            onClick={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleSelectSubject(s.id);
                            }}
                            className={`w-full rounded-lg px-3 py-2 text-xs tracking-wide transition-colors flex items-center justify-between text-left cursor-pointer ${
                              isSelected
                                ? 'bg-white/[0.1] text-white font-semibold'
                                : 'text-zinc-400 hover:text-white hover:bg-white/[0.06]'
                            }`}
                            role="option"
                            aria-selected={isSelected}
                          >
                            <div className="flex items-center gap-2 truncate">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: s.color || '#10B981' }}
                              />
                              <span className="truncate">{s.name}</span>
                            </div>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 text-white shrink-0 ml-2" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Submit Button */}
          <button
            type="submit"
            disabled={!taskInput.trim()}
            onMouseDown={(e) => {
              // Prevent mouse/touch event from stealing focus from the input field
              e.preventDefault();
            }}
            className={`${GOLD_OUTLINE_BTN_CLASS} !h-10 md:!h-9 !px-4 ml-auto md:ml-0 disabled:opacity-40 disabled:cursor-not-allowed`}
          >
            <span>Add</span>
          </button>
        </div>
      </form>

      {/* Bulk Add Feedback Banner */}
      {bulkAddFeedback.visible && (
        <div className="flex items-center justify-between px-3.5 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-hud-mono tracking-wider animate-in fade-in slide-in-from-top-2 duration-200 shadow-sm relative z-10">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-amber-400 shrink-0 animate-pulse" />
            <span>
              Added <strong>{bulkAddFeedback.count}</strong> task{bulkAddFeedback.count === 1 ? '' : 's'} from your list!
            </span>
          </div>
          <button
            type="button"
            onClick={() => setBulkAddFeedback(prev => ({ ...prev, visible: false }))}
            className="text-amber-400/70 hover:text-amber-300 p-0.5 cursor-pointer text-xs"
          >
            ✕
          </button>
        </div>
      )}

      {/* Main Task List Container */}
      <div className="flex flex-col gap-4 pr-1 sm:pr-2 select-none relative z-10">
        {/* Empty States */}
        {displayActiveTodos.length === 0 && displayCompletedTodos.length === 0 && filter === 'all' && (
          <PageEmptyState
            icon={
              <svg className="w-20 h-20 text-[#E6C15A]" viewBox="0 0 80 80" fill="none" aria-hidden="true">
                <circle cx="40" cy="40" r="24" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.6" />
                <path d="M30 40L37 47L51 33" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            }
            title="No tasks yet"
            description="Add an objective above to begin your session."
          />
        )}

        {displayActiveTodos.length === 0 && filter !== 'all' && displayCompletedTodos.length === 0 && (
          <PageEmptyState
            icon={
              <svg className="w-20 h-20 text-[#E6C15A]" viewBox="0 0 80 80" fill="none" aria-hidden="true">
                <circle cx="40" cy="40" r="24" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.6" />
                <path d="M30 40L37 47L51 33" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            }
            title="No matching tasks"
            description="No tasks match the current filter."
          />
        )}

        {/* Active (Uncompleted) Tasks */}
        {displayActiveTodos.length > 0 && (
          <div className={HAIRLINE_LIST_CLASS}>
            <AnimatePresence initial={false}>
              {displayActiveTodos.map((item, idx) => {
                const matchedSub = !isFocus && item.subject_id ? subjects.find(s => s.id === item.subject_id) : undefined;
                const showMeta = Boolean(matchedSub || item.priority === 'high' || item.priority === 'low');
                const staggerDelay = idx < 10 ? `${idx * 30}ms` : '0ms';

                return (
                  <motion.div
                    key={item.id}
                    layout="position"
                    initial={false}
                    exit={{ opacity: 0, height: 0, overflow: 'hidden' }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                    style={{ animationDelay: staggerDelay }}
                    className="animate-room-row-in"
                  >
                    <div
                      data-todo-id={item.id}
                      draggable={draggableRowId === item.id}
                      onDragStart={e => {
                        if (
                          (e.target as HTMLElement).tagName === 'INPUT' ||
                          (e.target as HTMLElement).tagName === 'BUTTON' ||
                          (e.target as HTMLElement).tagName === 'SELECT' ||
                          (e.target as HTMLElement).closest('button')
                        ) {
                          e.preventDefault();
                          return;
                        }
                        setDraggingId(item.id);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', item.id);
                      }}
                      onDragOver={e => {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (draggingId && draggingId !== item.id) {
                          setDragOverId(item.id);
                          const rect = e.currentTarget.getBoundingClientRect();
                          const offset = e.clientY - rect.top;
                          setDragOverPosition(offset < rect.height / 2 ? 'above' : 'below');
                        }
                      }}
                      onDragLeave={e => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                          if (dragOverId === item.id) setDragOverId(null);
                        }
                      }}
                      onDrop={e => {
                        e.preventDefault();
                        handleItemDrop(item.id);
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOverId(null);
                        setDraggableRowId(null);
                      }}
                      className={`group flex items-center gap-2.5 min-h-[64px] py-3 px-2 -mx-2 rounded-xl hover:bg-white/[0.04] active:bg-white/[0.06] transition-colors duration-150 motion-reduce:transition-none relative ${
                        draggingId === item.id
                          ? 'opacity-35'
                          : dragOverId === item.id
                          ? dragOverPosition === 'above'
                            ? 'border-t-2 border-t-[#E6C15A]'
                            : 'border-b-2 border-b-[#E6C15A]'
                          : ''
                      }`}
                    >
                      {/* Drag Handle (hover on desktop, faint grip on mobile) */}
                      <div
                        role="button"
                        aria-label="Drag to reorder"
                        title="Drag to reorder"
                        draggable={true}
                        onMouseEnter={() => setDraggableRowId(item.id)}
                        onMouseLeave={() => {
                          if (!draggingId) setDraggableRowId(null);
                        }}
                        onDragStart={e => {
                          setDraggingId(item.id);
                          setDraggableRowId(item.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData('text/plain', item.id);
                        }}
                        onTouchStart={() => {
                          setDraggingId(item.id);
                        }}
                        onTouchMove={e => {
                          const touch = e.touches[0];
                          const targetElem = document.elementFromPoint(touch.clientX, touch.clientY);
                          const rowElem = targetElem?.closest('[data-todo-id]');
                          if (rowElem) {
                            const targetId = rowElem.getAttribute('data-todo-id');
                            if (targetId && targetId !== item.id) {
                              setDragOverId(targetId);
                              const rect = rowElem.getBoundingClientRect();
                              setDragOverPosition(touch.clientY - rect.top < rect.height / 2 ? 'above' : 'below');
                            }
                          }
                        }}
                        onTouchEnd={() => {
                          if (dragOverId && draggingId && dragOverId !== draggingId) {
                            handleItemDrop(dragOverId);
                          } else {
                            setDraggingId(null);
                            setDragOverId(null);
                            setDraggableRowId(null);
                          }
                        }}
                        className="w-8 h-9 -ml-1 rounded-lg cursor-grab active:cursor-grabbing text-white/35 hover:text-white/80 opacity-40 md:opacity-0 md:group-hover:opacity-100 transition-opacity duration-150 flex items-center justify-center shrink-0"
                      >
                        <GripVertical className="w-4 h-4" />
                      </div>

                      {/* 22px Round Checkbox */}
                      <button
                        type="button"
                        onClick={() => handleToggleTask(item.id, item.is_completed)}
                        aria-label={`Mark "${item.task}" complete`}
                        className="w-[22px] h-[22px] rounded-full border-[1.5px] border-white/30 hover:border-[#E8C46A] hover:bg-[#E8C46A]/10 transition-[background-color,border-color,transform] duration-200 motion-reduce:transition-none flex items-center justify-center shrink-0 cursor-pointer active:scale-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                      />

                      {/* Title + Optional Meta */}
                      <div className="flex-1 min-w-0 flex flex-col justify-center">
                        <input
                          type="text"
                          value={item.task}
                          onChange={e => handleUpdateTaskText(item.id, e.target.value)}
                          aria-label="Edit task title"
                          className="w-full bg-transparent text-[16px] text-white font-normal focus:outline-none leading-snug font-sans truncate focus:text-clip"
                        />
                        {showMeta && (
                          <div className="flex items-center gap-3 mt-1 flex-wrap text-[13px] text-white/60">
                            {matchedSub && (
                              <span className="inline-flex items-center gap-1.5 truncate max-w-[160px]">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: matchedSub.color || '#10B981' }}
                                  aria-hidden="true"
                                />
                                <span className="truncate">{matchedSub.name}</span>
                              </span>
                            )}
                            {item.priority === 'high' && (
                              <span className="inline-flex items-center gap-1 text-[#E8C46A] font-medium">
                                <Flag className="w-3 h-3 text-[#E8C46A] fill-[#E8C46A]/25" aria-hidden="true" />
                                <span>High priority</span>
                              </span>
                            )}
                            {item.priority === 'low' && (
                              <span className="inline-flex items-center gap-1 text-white/50">
                                <span>Low</span>
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      {/* Quiet Action Buttons */}
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleFocusTask(item.subject_id)}
                          title="Focus on this task"
                          aria-label="Focus on this task"
                          className="w-11 h-11 md:w-9 md:h-9 rounded-xl text-white/50 hover:text-[#E8C46A] hover:bg-white/[0.06] transition-colors duration-150 cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                        >
                          <CircleDot className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteTask(item.id)}
                          title="Delete task"
                          aria-label="Delete task"
                          className="w-11 h-11 md:w-9 md:h-9 rounded-xl text-white/50 hover:text-rose-400 hover:bg-rose-500/10 transition-colors duration-150 cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}

        {/* Completed Items */}
        {displayCompletedTodos.length > 0 && (
          <div className="pt-4 mt-2 border-t border-white/[0.08]">
            <div className="flex items-center justify-between mb-2">
              <button
                type="button"
                onClick={() => setIsCompletedOpen(!isCompletedOpen)}
                className="flex items-center gap-1.5 text-[14px] font-medium text-white/65 hover:text-white transition-colors cursor-pointer select-none"
              >
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-200 ${isCompletedOpen ? '' : '-rotate-90'}`}
                />
                <span>Completed (<span className="font-mono">{displayCompletedTodos.length}</span>)</span>
              </button>
              <button
                type="button"
                onClick={handleClearCompleted}
                className="text-[13px] font-medium text-white/50 hover:text-rose-400 transition-colors cursor-pointer px-2.5 py-1 rounded-lg hover:bg-rose-500/10"
              >
                Clear all
              </button>
            </div>

            {isCompletedOpen && (
              <div className={`${HAIRLINE_LIST_CLASS} pb-3`}>
                {displayCompletedTodos.map(item => (
                  <div
                    key={item.id}
                    className="group flex items-center gap-2.5 min-h-[64px] py-3 px-2 -mx-2 rounded-xl hover:bg-white/[0.04] active:bg-white/[0.06] transition-colors duration-150 motion-reduce:transition-none"
                  >
                    <div className="w-8 shrink-0" />
                    {/* 22px Round Checked Box */}
                    <button
                      type="button"
                      onClick={() => handleToggleTask(item.id, item.is_completed)}
                      aria-label={`Mark "${item.task}" incomplete`}
                      className="w-[22px] h-[22px] rounded-full bg-[#E8C46A] border-[1.5px] border-[#E8C46A] text-[#0A0A0B] flex items-center justify-center transition-[background-color,border-color,transform] duration-200 motion-reduce:transition-none cursor-pointer active:scale-90 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[2.75]" />
                    </button>
                    {/* Strikethrough Content */}
                    <div className="flex-1 min-w-0">
                      <span className="block text-[16px] text-white/40 line-through leading-snug font-sans line-clamp-2">
                        {item.task}
                      </span>
                    </div>
                    {/* Delete */}
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(item.id)}
                      title="Delete task"
                      aria-label="Delete task"
                      className="w-11 h-11 md:w-9 md:h-9 rounded-xl text-white/50 hover:text-rose-400 hover:bg-rose-500/10 transition-colors duration-150 cursor-pointer flex items-center justify-center shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Floating Nav Clearance Spacer (Ensures the last task never hides behind the mobile bottom bar) */}
      <div className="h-36 sm:h-40 md:h-12 w-full shrink-0 pointer-events-none" aria-hidden="true" />

      {/* Bottom Floating Undo Bar (auto-dismisses after 3s) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {undoBanner && (
              <motion.div
                initial={{ opacity: 0, y: 16, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.96 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+88px)] md:bottom-6 left-1/2 -translate-x-1/2 z-[140] flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-[#141417]/95 backdrop-blur-md border border-white/15 shadow-2xl text-xs text-white whitespace-nowrap"
              >
                <span className="text-white/85 font-medium">{undoBanner.label}</span>
                <button
                  type="button"
                  onClick={() => {
                    if (undoTimerRef.current) {
                      clearTimeout(undoTimerRef.current);
                      undoTimerRef.current = null;
                    }
                    const actionToRun = undoBanner.action;
                    setUndoBanner(null);
                    void handleUndo(actionToRun);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white hover:bg-zinc-200 text-black font-hud font-bold uppercase tracking-wider text-[10px] flex items-center gap-1 cursor-pointer active:scale-95 transition-all"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Undo</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}
