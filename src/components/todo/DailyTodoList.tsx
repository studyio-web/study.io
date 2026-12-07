'use client';

import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { getSupabase } from '../../lib/supabase';
import { db } from '../../lib/db';
import { enqueueSyncEvent, getSyncOutboxQueue } from '../../lib/syncOutbox';
import { generateClientUuid, mergeTasksWithOutbox } from '../../lib/offlineMerge';
import { soundFx } from '../../lib/audio';
import confetti from 'canvas-confetti';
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
      confetti({
        particleCount: 25,
        spread: 45,
        origin: { y: 0.6 },
      });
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
    <div className="space-y-4 sm:space-y-6 relative flex flex-col w-full">
      {/* HUD Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[var(--border)] relative z-10">
        <div>
          <h2 className="text-lg sm:text-xl font-hud font-bold tracking-widest uppercase text-[var(--text)] drop-shadow-md">
            TO DO LIST
          </h2>
          <div className="text-xs text-[var(--text-dim)] font-mono tracking-wider mt-0.5">
            <span className="text-[var(--accent)] font-bold">{completedTodos.length}</span> / {todos.length} COMPLETED
          </div>
        </div>

        {/* Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
          {(['all', 'active', 'completed', 'high'] as const).map(f => (
            <button
              type="button"
              key={f}
              onClick={() => {
                hapticTick();
                setFilter(f);
              }}
              className={`px-3 py-1.5 rounded-lg font-hud-mono text-[10px] sm:text-xs font-bold tracking-wider uppercase transition-all whitespace-nowrap cursor-pointer shadow-card ${
                filter === f
                  ? 'bg-[var(--accent)] text-[var(--accent-contrast)] shadow-[0_0_15px_var(--glow)]'
                  : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-[var(--surface-2)]'
              }`}
            >
              {f === 'high' ? 'High Priority' : f}
            </button>
          ))}
        </div>
      </div>

      {/* Progress Bar */}
      {todos.length > 0 && (
        <div className="h-1.5 w-full rounded-full bg-[var(--surface-2)] overflow-hidden border border-[var(--border)] relative z-10 shadow-inner">
          <div
            className="h-full rounded-full transition-all duration-700 ease-out shadow-[0_0_10px_var(--glow)]"
            style={{
              width: `${progressPercent}%`,
              backgroundColor: 'var(--accent)',
            }}
          />
        </div>
      )}

      {/* Quick Add Bar */}
      <form
        onSubmit={handleAddTask}
        className={`flex flex-col sm:flex-row items-stretch sm:items-center gap-3 p-3 sm:p-4 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-card focus-within:border-[var(--accent)] focus-within:ring-1 focus-within:ring-[var(--accent)]/30 transition-all relative ${
          isSubjectDropdownOpen || isPriorityDropdownOpen ? 'z-30' : 'z-20'
        }`}
      >
        <div className="flex-1 flex items-center gap-3 px-1">
          <Plus className="w-5 h-5 text-[var(--text-dim)] flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={taskInput}
            onChange={e => setTaskInput(e.target.value)}
            onPaste={handleInputPaste}
            placeholder="Add mission objective... (or paste multi-line list)"
            className="w-full bg-transparent text-sm sm:text-base text-[var(--text)] placeholder:text-[var(--text-faint)] focus:outline-none font-sans py-1"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 pl-2 sm:pl-0 sm:border-l sm:border-fg/10 pt-2 sm:pt-0 border-t border-fg/10 sm:border-t-0">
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
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg sm:rounded-xl border text-xs font-medium tracking-wider uppercase transition-all cursor-pointer select-none active:scale-95 ${
                taskPriority === 'high'
                  ? 'bg-rose-500/10 hover:bg-rose-500/15 border-rose-500/30 text-rose-300'
                  : taskPriority === 'medium'
                  ? 'bg-[#FF8A00]/15 hover:bg-[#FF8A00]/20 border-[#FF8A00]/40 text-[#FFB054]'
                  : 'bg-white/10 hover:bg-white/15 border-white/30 text-white'
              }`}
              aria-haspopup="listbox"
              aria-expanded={isPriorityDropdownOpen}
              title="Select task priority"
            >
              <Flag
                className={`w-3.5 h-3.5 shrink-0 transition-colors ${
                  taskPriority === 'high'
                    ? 'text-rose-400 fill-rose-400/20'
                    : taskPriority === 'medium'
                    ? 'text-[#FF8A00] fill-[#FF8A00]/25'
                    : 'text-white fill-white/20'
                }`}
              />
              <span className="text-xs capitalize font-medium text-white">
                {taskPriority}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 shrink-0 transition-transform duration-200 ${
                  taskPriority === 'high'
                    ? 'text-rose-400'
                    : taskPriority === 'medium'
                    ? 'text-[#FF9E2C]'
                    : 'text-white/80'
                } ${isPriorityDropdownOpen ? 'rotate-180' : ''}`}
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
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg sm:rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/10 text-xs font-medium tracking-wide text-zinc-200 transition-all cursor-pointer select-none active:scale-95"
                aria-haspopup="listbox"
                aria-expanded={isSubjectDropdownOpen}
                title="Select study subject"
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0 shadow-xs"
                  style={{ backgroundColor: currentSubjectColor }}
                />
                <span className="truncate max-w-[105px] sm:max-w-[140px] text-xs">
                  {currentSubjectName}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-zinc-400 shrink-0 transition-transform duration-200 ${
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
            className="ml-auto sm:ml-2 px-4 py-1.5 text-xs font-hud-mono font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 active:scale-95 hover:brightness-110 shadow-sm"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
          >
            ADD <span className="hidden sm:inline font-sans text-[10px] opacity-60 ml-1">⏎</span>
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
          <div className="m-auto flex flex-col items-center justify-center text-center py-12 opacity-60">
            <div className="w-16 h-16 rounded-full border border-dashed border-fg/20 flex items-center justify-center mb-4 bg-fg/[0.02]">
              <CheckCircle2 className="w-8 h-8 text-[var(--text-dim)]" />
            </div>
            <p className="text-[var(--text-dim)] font-hud-mono font-bold tracking-widest uppercase">No Active Directives</p>
            <p className="text-xs text-[var(--text-faint)] mt-2 font-sans">Add an objective above to begin your mission.</p>
          </div>
        )}

        {displayActiveTodos.length === 0 && filter !== 'all' && displayCompletedTodos.length === 0 && (
          <div className="text-center py-8 text-[var(--text-faint)] font-hud-mono text-xs uppercase tracking-wider">
            No tasks match the current filter.
          </div>
        )}

        {/* Active (Uncompleted) Tasks */}
        {displayActiveTodos.length > 0 && (
          <div className="space-y-1.5">
            {displayActiveTodos.map(item => (
              <div
                key={item.id}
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
                className={`group flex items-center gap-3 px-3 py-2.5 sm:py-3 rounded-xl transition-all duration-200 relative overflow-hidden bg-[var(--surface)] border border-[var(--border)] hover:bg-[var(--surface-2)] hover:border-[var(--border-strong)] shadow-card ${
                  draggingId === item.id
                    ? 'opacity-30 border-dashed !border-[var(--accent)]/50'
                    : dragOverId === item.id
                    ? dragOverPosition === 'above'
                      ? 'border-t-2 !border-t-[var(--accent)]'
                      : 'border-b-2 !border-b-[var(--accent)]'
                    : ''
                }`}
              >
                {/* Priority Left-Border Indicator (High, Medium & Low Priority) */}
                {item.priority === 'high' ? (
                  <div className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.6)]" />
                ) : item.priority === 'medium' ? (
                  <div className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl bg-[#FF8A00] shadow-[0_0_8px_rgba(255,138,0,0.6)]" />
                ) : item.priority === 'low' ? (
                  <div className="absolute left-0 top-0 bottom-0 w-1 rounded-l-xl bg-white shadow-[0_0_8px_rgba(255,255,255,0.6)]" />
                ) : null}

                {/* Grip Drag Handle */}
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
                  className="p-1.5 -ml-1 rounded cursor-grab active:cursor-grabbing text-[var(--text-faint)] hover:text-[var(--text)] opacity-40 group-hover:opacity-100 transition-all hover:bg-fg/[0.08] flex-shrink-0"
                >
                  <GripVertical className="w-4 h-4" />
                </div>

                {/* Cyberpunk Checkbox */}
                <button
                  type="button"
                  onClick={() => handleToggleTask(item.id, item.is_completed)}
                  aria-label="Mark task complete"
                  className="w-5 h-5 sm:w-6 sm:h-6 rounded-md border-2 border-[var(--border-strong)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] transition-all flex items-center justify-center flex-shrink-0 cursor-pointer active:scale-90 shadow-inner"
                />

                {/* Content */}
                <div className="flex-1 min-w-0 flex flex-col justify-center">
                  <input
                    type="text"
                    value={item.task}
                    onChange={e => handleUpdateTaskText(item.id, e.target.value)}
                    className="w-full bg-transparent text-[13px] sm:text-[15px] text-fg/95 font-medium focus:text-[var(--text)] focus:outline-none py-0.5 tracking-wide leading-relaxed font-sans placeholder:text-fg/30"
                  />
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    {!isFocus && item.subject_id && subjects.find(s => s.id === item.subject_id) && (
                      <span className="px-1.5 py-0.5 rounded bg-fg/10 text-fg/70 text-[10px] font-hud-mono tracking-wide border border-fg/5 truncate max-w-[120px]">
                        {subjects.find(s => s.id === item.subject_id)?.name}
                      </span>
                    )}
                    {item.priority === 'high' ? (
                      <span className="text-[9px] font-black text-rose-400 font-hud-mono tracking-wider uppercase flex items-center gap-1">
                        <Flag className="w-2.5 h-2.5 fill-rose-400/20" /> HIGH PRIORITY
                      </span>
                    ) : item.priority === 'medium' ? (
                      <span className="text-[9px] font-black text-[#FF9E2C] font-hud-mono tracking-wider uppercase flex items-center gap-1">
                        <Flag className="w-2.5 h-2.5 text-[#FF8A00] fill-[#FF8A00]/25" /> MEDIUM
                      </span>
                    ) : item.priority === 'low' ? (
                      <span className="text-[9px] font-black text-white font-hud-mono tracking-wider uppercase flex items-center gap-1">
                        <Flag className="w-2.5 h-2.5 text-white fill-white/20" /> LOW
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Action Menu */}
                <div className="opacity-100 flex items-center gap-1 transition-opacity pl-2 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => handleFocusTask(item.subject_id)}
                    title="Focus this task"
                    className="p-1.5 rounded-lg text-emerald-500/70 hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors cursor-pointer flex-shrink-0"
                  >
                    <CircleDot className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteTask(item.id)}
                    title="Delete item"
                    className="p-1.5 rounded-lg text-[var(--text-faint)] hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer flex-shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Completed Items */}
        {displayCompletedTodos.length > 0 && (
          <div className="pt-4 mt-2 border-t border-fg/[0.05]">
            <div className="flex items-center justify-between mb-3">
              <button
                type="button"
                onClick={() => setIsCompletedOpen(!isCompletedOpen)}
                className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer select-none uppercase tracking-widest font-hud-mono"
              >
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-300 ${isCompletedOpen ? '' : '-rotate-90'}`}
                />
                <span>COMPLETED ({displayCompletedTodos.length})</span>
              </button>
              <button
                type="button"
                onClick={handleClearCompleted}
                className="font-hud-mono text-[10px] uppercase font-bold text-[var(--text-faint)] hover:text-rose-400 transition-colors cursor-pointer tracking-wider px-2 py-1 rounded hover:bg-rose-500/10"
              >
                CLEAR ALL
              </button>
            </div>

            {isCompletedOpen && (
              <div className="space-y-1 pb-3">
                {displayCompletedTodos.map(item => (
                  <div
                    key={item.id}
                    className="group flex items-center gap-3 px-3 py-2 rounded-xl hover:bg-[var(--surface-2)] transition-colors bg-[var(--surface)]/50 border border-transparent shadow-card relative overflow-hidden"
                  >
                    <div className="w-4 flex-shrink-0" />
                    {/* Checked Box */}
                    <button
                      type="button"
                      onClick={() => handleToggleTask(item.id, item.is_completed)}
                      aria-label="Mark task incomplete"
                      className="w-5 h-5 sm:w-6 sm:h-6 rounded-md flex items-center justify-center transition-all cursor-pointer shadow-[0_0_10px_var(--glow)] active:scale-95 flex-shrink-0 z-10"
                      style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </button>
                    {/* Strikethrough Content */}
                    <div className="flex-1 min-w-0 opacity-40 group-hover:opacity-60 transition-opacity z-10">
                      <span className="block text-xs sm:text-[14px] text-[var(--text)] line-through py-0.5 tracking-wide leading-relaxed font-sans truncate">
                        {item.task}
                      </span>
                    </div>
                    {/* Delete */}
                    <button
                      type="button"
                      onClick={() => handleDeleteTask(item.id)}
                      title="Delete item"
                      className="opacity-80 group-hover:opacity-100 text-[var(--text-faint)] hover:text-rose-500 p-1.5 transition-all cursor-pointer flex-shrink-0 rounded-lg hover:bg-rose-500/10 z-10"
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
