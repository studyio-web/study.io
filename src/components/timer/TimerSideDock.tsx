'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  CheckSquare,
  Square,
  Plus,
  Trash2,
  PanelLeftClose,
  PanelLeftOpen,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import { getTodoStorageKey, isRealUserAccount } from '@/lib/userCache';
import { enqueueSyncEvent } from '@/lib/syncOutbox';
import { generateClientUuid } from '@/lib/offlineMerge';
import { hapticTick, hapticMedium } from '@/lib/haptics';

interface DockTodoItem {
  id: string;
  task: string;
  is_completed: boolean;
  priority?: 'low' | 'medium' | 'high';
  user_id?: string;
  created_at?: string;
}

interface DistractionNote {
  id: string;
  text: string;
  createdAt: string;
}

const DOCK_VISIBLE_KEY = 'studyio_timer_side_dock_visible';

export function TimerSideDock() {
  const { user, isAuthenticated } = useAuth();
  const activeUid = isAuthenticated && isRealUserAccount(user?.id) ? user!.id : 'guest';

  const [isVisible, setIsVisible] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      const saved = localStorage.getItem(DOCK_VISIBLE_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });

  const [todos, setTodos] = useState<DockTodoItem[]>([]);
  const [newTask, setNewTask] = useState('');

  const [distractions, setDistractions] = useState<DistractionNote[]>([]);
  const [newDistraction, setNewDistraction] = useState('');

  const toggleVisibility = useCallback(() => {
    hapticTick();
    setIsVisible((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(DOCK_VISIBLE_KEY, String(next));
      } catch {}
      return next;
    });
  }, []);

  // Load & subscribe to DailyTodoList updates
  const loadTodos = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(getTodoStorageKey(activeUid));
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setTodos(
            parsed.map((t: any) => ({
              id: t.id,
              task: t.task || t.title || '',
              is_completed: Boolean(t.is_completed ?? t.completed),
              priority: t.priority || 'medium',
              user_id: t.user_id || activeUid,
              created_at: t.created_at || new Date().toISOString(),
            }))
          );
          return;
        }
      }
      setTodos([]);
    } catch {
      setTodos([]);
    }
  }, [activeUid]);

  useEffect(() => {
    loadTodos();
    const onUpdated = () => loadTodos();
    window.addEventListener('studypulse_todos_updated', onUpdated);
    return () => window.removeEventListener('studypulse_todos_updated', onUpdated);
  }, [loadTodos]);

  // Load distraction pad notes per user
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(`studyio_distraction_pad_${activeUid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setDistractions(parsed);
          return;
        }
      }
      setDistractions([]);
    } catch {
      setDistractions([]);
    }
  }, [activeUid]);

  const persistTodos = useCallback(
    (next: DockTodoItem[]) => {
      setTodos(next);
      try {
        localStorage.setItem(getTodoStorageKey(activeUid), JSON.stringify(next));
        window.dispatchEvent(
          new CustomEvent('studypulse_todos_updated', { detail: { userId: activeUid } })
        );
      } catch {}
    },
    [activeUid]
  );

  const handleAddTodo = (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTask.trim();
    if (!title) return;

    hapticMedium();
    const nowIso = new Date().toISOString();
    const item: DockTodoItem = {
      id: generateClientUuid(),
      task: title,
      is_completed: false,
      priority: 'medium',
      user_id: activeUid,
      created_at: nowIso,
    };

    persistTodos([...todos, item]);
    setNewTask('');

    if (isRealUserAccount(activeUid)) {
      enqueueSyncEvent(
        'task',
        'create',
        { ...item, user_id: activeUid },
        item.id,
        nowIso
      ).catch(() => {});
    }
  };

  const handleToggleTodo = (id: string) => {
    hapticTick();
    const nowIso = new Date().toISOString();
    let toggledItem: DockTodoItem | undefined;
    const next = todos.map((t) => {
      if (t.id === id) {
        toggledItem = { ...t, is_completed: !t.is_completed };
        return toggledItem;
      }
      return t;
    });
    persistTodos(next);

    if (toggledItem && isRealUserAccount(activeUid)) {
      enqueueSyncEvent(
        'task',
        'update',
        { is_completed: toggledItem.is_completed, user_id: activeUid },
        id,
        nowIso
      ).catch(() => {});
    }
  };

  const handleDeleteTodo = (id: string) => {
    hapticTick();
    persistTodos(todos.filter((t) => t.id !== id));
    if (isRealUserAccount(activeUid)) {
      enqueueSyncEvent('task', 'delete', { user_id: activeUid }, id).catch(() => {});
    }
  };

  const persistDistractions = useCallback(
    (next: DistractionNote[]) => {
      setDistractions(next);
      try {
        localStorage.setItem(`studyio_distraction_pad_${activeUid}`, JSON.stringify(next));
      } catch {}
    },
    [activeUid]
  );

  const handleAddDistraction = (e: React.FormEvent) => {
    e.preventDefault();
    const text = newDistraction.trim();
    if (!text) return;
    hapticTick();
    const item: DistractionNote = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      text,
      createdAt: new Date().toISOString(),
    };
    persistDistractions([item, ...distractions]);
    setNewDistraction('');
  };

  const handleRemoveDistraction = (id: string) => {
    hapticTick();
    persistDistractions(distractions.filter((d) => d.id !== id));
  };

  const activeTodos = todos.filter((t) => !t.is_completed);
  const completedCount = todos.length - activeTodos.length;

  if (!isVisible) {
    return (
      <div className="hidden lg:flex fixed left-5 top-24 z-20">
        <button
          type="button"
          onClick={toggleVisibility}
          className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs font-hud font-bold uppercase tracking-wider text-[var(--text-dim)] hover:text-[var(--text)] hover:border-[var(--border-strong)] shadow-card transition-all cursor-pointer active:scale-95"
          title="Show To-Do List & Distraction Pad"
        >
          <PanelLeftOpen className="w-4 h-4 text-[var(--accent)]" />
          <span>Tasks &amp; Pad</span>
        </button>
      </div>
    );
  }

  return (
    <aside
      aria-label="Focus Tasks and Distraction Pad"
      className="hidden lg:flex flex-col gap-3 fixed left-5 top-24 bottom-6 w-[285px] xl:w-[315px] z-20 pointer-events-auto"
    >
      {/* Card 1: To-Do List */}
      <div className="flex-1 min-h-0 flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border)] shadow-card overflow-hidden">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <CheckSquare className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
            <span className="text-xs font-hud font-bold uppercase tracking-wider text-[var(--text)]">
              To Do List
            </span>
            <span className="text-[10px] font-mono text-[var(--text-muted)]">
              {completedCount}/{todos.length}
            </span>
          </div>
          <button
            type="button"
            onClick={toggleVisibility}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-[var(--text)] hover:bg-fg/[0.06] transition-colors cursor-pointer"
            title="Hide side panel"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
            <span>Hide</span>
          </button>
        </div>

        <form
          onSubmit={handleAddTodo}
          className="flex items-center gap-1.5 px-3 py-2 border-b border-[var(--border)] shrink-0"
        >
          <input
            type="text"
            value={newTask}
            onChange={(e) => setNewTask(e.target.value)}
            placeholder="Add a task..."
            className="flex-1 min-w-0 bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={!newTask.trim()}
            className="p-1.5 rounded-lg bg-[var(--accent)] text-[var(--accent-contrast)] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-opacity"
            aria-label="Add task"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar p-2 space-y-1">
          {todos.length === 0 ? (
            <p className="text-[11px] text-[var(--text-faint)] text-center py-6 px-2">
              No tasks yet. Add one above to stay on track.
            </p>
          ) : (
            todos.map((item) => (
              <div
                key={item.id}
                className="group flex items-center gap-2 px-2 py-1.5 rounded-xl hover:bg-fg/[0.04] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => handleToggleTodo(item.id)}
                  className="text-[var(--text-muted)] hover:text-[var(--accent)] shrink-0 cursor-pointer"
                  aria-label={item.is_completed ? 'Mark incomplete' : 'Mark complete'}
                >
                  {item.is_completed ? (
                    <CheckSquare className="w-4 h-4 text-[var(--accent)]" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
                <span
                  className={`flex-1 min-w-0 text-xs truncate ${
                    item.is_completed
                      ? 'line-through text-[var(--text-faint)]'
                      : 'text-[var(--text)]'
                  }`}
                  title={item.task}
                >
                  {item.task}
                </span>
                <button
                  type="button"
                  onClick={() => handleDeleteTodo(item.id)}
                  className="opacity-0 group-hover:opacity-100 p-1 rounded-md text-[var(--text-faint)] hover:text-rose-400 transition-all cursor-pointer"
                  aria-label="Delete task"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Card 2: Distraction Pad */}
      <div className="h-[42%] min-h-[180px] flex flex-col rounded-2xl bg-[var(--surface)] border border-[var(--border)] shadow-card overflow-hidden shrink-0">
        <div className="flex items-center justify-between px-3.5 py-2.5 border-b border-[var(--border)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span className="text-xs font-hud font-bold uppercase tracking-wider text-[var(--text)]">
              Distraction Pad
            </span>
          </div>
          {distractions.length > 0 && (
            <button
              type="button"
              onClick={() => persistDistractions([])}
              className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] hover:text-rose-400 transition-colors cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        <form
          onSubmit={handleAddDistraction}
          className="flex items-center gap-1.5 px-3 py-2 border-b border-[var(--border)] shrink-0"
        >
          <input
            type="text"
            value={newDistraction}
            onChange={(e) => setNewDistraction(e.target.value)}
            placeholder="Park a random thought..."
            className="flex-1 min-w-0 bg-[var(--surface-2)] border border-[var(--border)] rounded-lg px-2.5 py-1.5 text-xs text-[var(--text)] placeholder:text-[var(--text-faint)] focus:outline-none focus:border-amber-400/60"
          />
          <button
            type="submit"
            disabled={!newDistraction.trim()}
            className="p-1.5 rounded-lg bg-amber-400/15 border border-amber-400/35 text-amber-300 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed transition-opacity"
            aria-label="Park distraction"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>

        <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar p-2 space-y-1">
          {distractions.length === 0 ? (
            <p className="text-[11px] text-[var(--text-faint)] text-center py-5 px-2 leading-relaxed">
              Offload distracting thoughts here so you stay locked into your session.
            </p>
          ) : (
            distractions.map((note) => (
              <div
                key={note.id}
                className="group flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-[var(--surface-2)]/60 border border-[var(--border)]"
              >
                <span className="text-xs text-[var(--text-dim)] leading-snug break-words flex-1 min-w-0">
                  {note.text}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveDistraction(note.id)}
                  className="opacity-0 group-hover:opacity-100 p-0.5 text-[var(--text-faint)] hover:text-rose-400 transition-all cursor-pointer shrink-0"
                  aria-label="Remove note"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
