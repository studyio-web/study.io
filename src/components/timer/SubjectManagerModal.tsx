'use client';

import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useStudy } from '../../context/StudyContext';
import { useAuth } from '../../context/AuthContext';
import { Subject } from '../../types';
import {
  X,
  Plus,
  Edit2,
  Trash2,
  BookOpen,
  Check,
  Palette,
  AlertTriangle,
  Loader2,
  ArrowUpDown,
  ChevronUp,
  ChevronDown,
  GripVertical,
} from 'lucide-react';
import { createPortal } from 'react-dom';

interface SubjectManagerModalProps {
  isOpen?: boolean;
  onClose: () => void;
  subjects?: Subject[];
}

const COLOR_PRESETS = [
  '#10B981', // Emerald
  '#5A6B6A', // Muted Teal-Gray
  '#8B5CF6', // Purple
  '#EC4899', // Pink
  '#F59E0B', // Amber
  '#06B6D4', // Cyan
  '#EF4444', // Red
  '#14B8A6', // Teal
  '#F97316', // Orange
  '#6366F1', // Indigo
];

export function SubjectManagerModal({ isOpen = true, onClose, subjects: propsSubjects }: SubjectManagerModalProps) {
  const { user } = useAuth();
  const { subjects: contextSubjects = [], addSubject, updateSubject, deleteSubject, reorderSubjects } = useStudy();

  // 2. Fallback State & Schema Defense inside SubjectManager
  const rawSubjects = propsSubjects ?? contextSubjects;
  const subjectsList = Array.isArray(rawSubjects) ? rawSubjects : [];
  const activeSubjects = subjectsList.filter(s => s && !s.is_archived);

  // Null-Safety for Active & Editing State: null initial state (never an empty object {})
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [colorInput, setColorInput] = useState('#10b981');
  const [targetMinutesInput, setTargetMinutesInput] = useState(60);
  const [isCreating, setIsCreating] = useState(false);
  const [isArranging, setIsArranging] = useState(false);
  const [draggedIdx, setDraggedIdx] = useState<number | null>(null);
  const [deletingSubject, setDeletingSubject] = useState<Subject | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // 3. Fix the "Add New Subject" Handler with fallback defaults
  const handleCreateSubject = async (name: string, color = '#10b981', targetMinutes = 60) => {
    const trimmed = (name || '').trim();
    if (!trimmed) {
      setErrorMessage('Please enter a subject name.');
      return;
    }

    // Check duplicate name among active subjects
    const isDuplicate = activeSubjects.some(
      s => s && s.id !== editingSubject?.id && ((s.name || (s as any).title || '').trim().toLowerCase() === trimmed.toLowerCase())
    );
    if (isDuplicate) {
      setErrorMessage(`A subject named "${trimmed}" already exists.`);
      return;
    }
    setErrorMessage(null);

    const safeColor = color || '#10b981';
    const safeTarget = Number(targetMinutes) || 60;

    try {
      if (editingSubject?.id) {
        await updateSubject(editingSubject.id, {
          name: trimmed,
          color: safeColor,
          daily_goal_minutes: safeTarget,
          targetMinutesPerDay: safeTarget,
        });
        setEditingSubject(null);
      } else {
        const newSubject = {
          name: trimmed,
          color: safeColor,
          daily_goal_minutes: safeTarget,
          targetMinutesPerDay: safeTarget,
          userId: user?.id,
        };
        await addSubject(newSubject);
        setIsCreating(false);
      }
      setNameInput('');
    } catch (err: any) {
      console.error('Failed to create/update subject:', err);
      setErrorMessage(err?.message || 'Failed to save subject. Please try again.');
    }
  };

  const handleMoveSubject = (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= activeSubjects.length) return;
    const reordered = [...activeSubjects];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    reorderSubjects(reordered.map((s) => s.id));
  };

  const handleDropSubject = (dropIdx: number) => {
    if (draggedIdx === null || draggedIdx === dropIdx) {
      setDraggedIdx(null);
      return;
    }
    const reordered = [...activeSubjects];
    const [moved] = reordered.splice(draggedIdx, 1);
    reordered.splice(dropIdx, 0, moved);
    setDraggedIdx(null);
    reorderSubjects(reordered.map((s) => s.id));
  };

  const handleStartCreate = () => {
    setIsArranging(false);
    setEditingSubject(null);
    setNameInput('');
    setColorInput(COLOR_PRESETS[Math.floor(Math.random() * COLOR_PRESETS.length)] || '#10b981');
    setTargetMinutesInput(60);
    setErrorMessage(null);
    setDeletingSubject(null);
    setIsCreating(true);
  };

  const handleStartEdit = (sub: Subject) => {
    if (!sub || typeof sub !== 'object') return;
    setIsArranging(false);
    setEditingSubject(sub);
    setNameInput(sub.name || (sub as any).title || '');
    setColorInput(sub.color || '#10b981');
    const mins = sub.daily_goal_minutes ?? sub.targetMinutesPerDay ?? 60;
    setTargetMinutesInput(mins);
    setErrorMessage(null);
    setDeletingSubject(null);
    setIsCreating(false);
  };

  const handleCloseForm = () => {
    setIsCreating(false);
    setEditingSubject(null);
    setNameInput('');
    setErrorMessage(null);
  };

  const handleConfirmDelete = async () => {
    if (!deletingSubject?.id) return;
    setIsDeleting(true);
    try {
      await deleteSubject(deletingSubject.id);
      setDeletingSubject(null);
    } catch (err: any) {
      console.error('Failed to delete subject:', err);
      setErrorMessage(err?.message || 'Failed to delete subject.');
    } finally {
      setIsDeleting(false);
    }
  };

  const [mounted, setMounted] = useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-hidden pointer-events-auto">
          {/* Backdrop Overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            onClick={onClose}
            className="fixed inset-0 bg-black/65"
            aria-hidden="true"
          />

          {/* Sheet / Modal */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="relative w-full sm:max-w-[480px] max-h-[88dvh] flex flex-col bg-[#0B0B0C] border-t sm:border border-white/[0.08] rounded-t-[24px] sm:rounded-[20px] p-6 pb-[max(24px,env(safe-area-inset-bottom))] sm:p-6 overflow-hidden z-10 text-white"
          >
            {/* Header */}
            <div className="shrink-0 flex items-start justify-between gap-3 pb-4 border-b border-white/[0.08]">
              <div className="flex items-center gap-3 min-w-0">
                <BookOpen className="w-6 h-6 text-[#C9A86A] shrink-0" strokeWidth={1.6} />
                <div className="min-w-0">
                  <h3 className="font-hud text-[22px] font-bold text-white tracking-tight leading-tight">
                    Manage subjects
                  </h3>
                  <p className="text-[13px] text-white/60 font-sans mt-0.5">
                    Add, edit, or remove your study subjects.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="min-w-[44px] min-h-[44px] -mr-2 -mt-1 text-white/55 hover:text-white rounded-full hover:bg-white/[0.06] transition-colors flex items-center justify-center cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto overscroll-contain py-3 space-y-4">
              {/* Create / Edit Form */}
              {(isCreating || editingSubject) && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleCreateSubject(nameInput, colorInput, targetMinutesInput);
                  }}
                  className="py-3 border-b border-white/[0.08] space-y-4 animate-in fade-in duration-150"
                >
                  <div className="flex items-center justify-between">
                    <h4 className="text-[15px] font-semibold text-white font-sans">
                      {editingSubject ? 'Edit subject' : 'New subject'}
                    </h4>
                    <button
                      type="button"
                      onClick={handleCloseForm}
                      className="text-[13px] font-medium text-white/55 hover:text-white transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>

                  <div>
                    <label className="block text-[13px] font-medium text-white/65 mb-1.5 font-sans">
                      Subject name
                    </label>
                    <input
                      type="text"
                      required
                      value={nameInput}
                      onChange={e => {
                        setNameInput(e.target.value);
                        if (errorMessage) setErrorMessage(null);
                      }}
                      placeholder="e.g. Organic Chemistry, Linear Algebra..."
                      className="w-full min-h-[44px] px-3.5 py-2.5 bg-white/[0.04] border border-white/[0.1] rounded-xl text-[14px] text-white placeholder-white/35 focus:outline-none focus:border-[#C9A86A] transition-colors"
                    />
                    {errorMessage && (
                      <p className="text-rose-400 text-[13px] mt-1.5">{errorMessage}</p>
                    )}
                  </div>

                  {/* Color preset picker */}
                  <div>
                    <label className="block text-[13px] font-medium text-white/65 mb-2 font-sans">
                      Color
                    </label>
                    <div className="flex flex-wrap items-center gap-2.5">
                      {COLOR_PRESETS.map(c => (
                        <button
                          type="button"
                          key={c}
                          onClick={() => setColorInput(c)}
                          className={`w-7 h-7 rounded-full border-2 transition-transform cursor-pointer ${
                            colorInput === c
                              ? 'scale-110 border-white ring-2 ring-[#C9A86A]/50'
                              : 'border-transparent hover:scale-105 opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: c }}
                          aria-label={`Select color ${c}`}
                        />
                      ))}
                      <input
                        type="color"
                        value={colorInput}
                        onChange={e => setColorInput(e.target.value)}
                        className="w-7 h-7 rounded-full cursor-pointer bg-transparent border-0 opacity-80 hover:opacity-100"
                        title="Custom hex color"
                      />
                    </div>
                  </div>

                  {/* Target Daily Minutes */}
                  <div>
                    <div className="flex justify-between text-[13px] mb-2">
                      <span className="text-white/65 font-sans">Daily target</span>
                      <span className="font-mono tabular-nums font-medium text-[#C9A86A]">
                        {Math.floor(targetMinutesInput / 60)}h {targetMinutesInput % 60}m
                      </span>
                    </div>
                    <input
                      type="range"
                      min="15"
                      max="360"
                      step="15"
                      value={targetMinutesInput}
                      onChange={e => setTargetMinutesInput(parseInt(e.target.value) || 60)}
                      className="w-full h-1 bg-white/15 rounded-full appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[#C9A86A] [&::-webkit-slider-thumb]:cursor-pointer [&::-moz-range-thumb]:w-4 [&::-moz-range-thumb]:h-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[#C9A86A] [&::-moz-range-thumb]:cursor-pointer"
                    />
                  </div>

                  <button
                    type="submit"
                    className="w-full h-11 rounded-[12px] bg-[#F2EFE8] hover:bg-[#EAE7DF] active:bg-[#E2DFD6] text-[#0B0B0C] font-medium text-[14px] font-sans transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Check className="w-4 h-4 stroke-[2]" />
                    <span>{editingSubject ? 'Save changes' : 'Create subject'}</span>
                  </button>
                </form>
              )}

              {/* Subject List */}
              {activeSubjects.length === 0 ? (
                <div className="py-10 text-center text-white/55 text-[14px] font-sans">
                  No subjects yet. Add your first subject below.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.08]">
                  {activeSubjects.map((subject, index) => {
                    if (!subject || typeof subject !== 'object') return null;
                    const title = subject.name || (subject as any).title || 'Untitled Subject';
                    const color = subject.color || '#10b981';
                    const goal = subject.daily_goal_minutes
                      ? `${Math.floor(subject.daily_goal_minutes / 60)}h ${subject.daily_goal_minutes % 60}m`
                      : (subject.targetMinutesPerDay
                        ? `${Math.floor(subject.targetMinutesPerDay / 60)}h ${subject.targetMinutesPerDay % 60}m`
                        : '1h 0m');

                    return (
                      <div
                        key={subject.id || index}
                        draggable={isArranging}
                        onDragStart={() => setDraggedIdx(index)}
                        onDragOver={(e) => {
                          if (isArranging) e.preventDefault();
                        }}
                        onDrop={() => {
                          if (isArranging) handleDropSubject(index);
                        }}
                        onDragEnd={() => setDraggedIdx(null)}
                        className={`py-3 min-h-[56px] flex items-center justify-between gap-3 transition-opacity ${
                          isArranging && draggedIdx === index ? 'opacity-45' : ''
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0 pr-2">
                          {isArranging && (
                            <GripVertical className="w-4 h-4 text-white/35 shrink-0 cursor-grab active:cursor-grabbing" />
                          )}
                          <span
                            style={{ backgroundColor: color }}
                            className="w-3 h-3 rounded-full shrink-0 inline-block"
                          />
                          <div className="min-w-0">
                            <div className="text-[15px] font-medium text-white font-sans truncate">
                              {title}
                            </div>
                            <div className="text-[13px] text-white/55 font-sans mt-0.5">
                              Target: <span className="font-mono tabular-nums">{goal}</span> / day
                            </div>
                          </div>
                        </div>

                        {isArranging ? (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleMoveSubject(index, -1)}
                              disabled={index === 0}
                              className="min-w-[38px] min-h-[38px] rounded-xl text-white/70 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:cursor-not-allowed transition-colors flex items-center justify-center cursor-pointer"
                              title="Move up"
                              aria-label={`Move ${title} up`}
                            >
                              <ChevronUp className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMoveSubject(index, 1)}
                              disabled={index === activeSubjects.length - 1}
                              className="min-w-[38px] min-h-[38px] rounded-xl text-white/70 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:cursor-not-allowed transition-colors flex items-center justify-center cursor-pointer"
                              title="Move down"
                              aria-label={`Move ${title} down`}
                            >
                              <ChevronDown className="w-4 h-4" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleStartEdit(subject)}
                              className="min-w-[40px] min-h-[40px] rounded-xl text-white/50 hover:text-white hover:bg-white/[0.06] transition-colors flex items-center justify-center cursor-pointer"
                              title="Edit subject"
                              aria-label={`Edit ${title}`}
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingSubject(subject)}
                              className="min-w-[40px] min-h-[40px] rounded-xl text-white/50 hover:text-rose-400 hover:bg-rose-500/10 transition-colors flex items-center justify-center cursor-pointer"
                              title="Delete subject"
                              aria-label={`Delete ${title}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Footer Actions (hidden while creating or editing so "Done" cannot dismiss unsaved input) */}
            {!isCreating && !editingSubject && (
              <div className="shrink-0 pt-4 border-t border-white/[0.08] flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleStartCreate}
                    className="h-11 px-4 rounded-[12px] bg-white/[0.04] hover:bg-[#C9A86A]/10 border border-[#C9A86A]/45 text-[#C9A86A] text-[14px] font-medium font-sans transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add subject</span>
                  </button>
                  {activeSubjects.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setIsArranging((prev) => !prev)}
                      className={`h-11 px-3.5 rounded-[12px] border text-[13px] font-medium font-sans transition-colors flex items-center gap-1.5 cursor-pointer ${
                        isArranging
                          ? 'bg-white/[0.1] border-white/25 text-white'
                          : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.1] text-white/75 hover:text-white'
                      }`}
                    >
                      <ArrowUpDown className="w-3.5 h-3.5" />
                      <span>{isArranging ? 'Done' : 'Arrange'}</span>
                    </button>
                  )}
                </div>

                {!isArranging && (
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-11 px-6 rounded-[12px] text-[14px] font-medium font-sans transition-colors cursor-pointer bg-[#F2EFE8] hover:bg-[#EAE7DF] active:bg-[#E2DFD6] text-[#0B0B0C]"
                  >
                    Done
                  </button>
                )}
              </div>
            )}
          </motion.div>

          {/* Delete Confirmation Modal */}
          <AnimatePresence>
            {deletingSubject && (
              <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 overflow-hidden pointer-events-auto">
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  onClick={() => setDeletingSubject(null)}
                  className="fixed inset-0 bg-black/70"
                  aria-hidden="true"
                />

                <motion.div
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.96 }}
                  transition={{ duration: 0.15, ease: 'easeOut' }}
                  className="relative w-full max-w-sm bg-[#0B0B0C] border border-white/[0.1] rounded-2xl p-5 space-y-4 z-10 text-white"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <h4 className="text-[15px] font-semibold text-white">Delete subject?</h4>
                      <p className="text-[13px] text-white/65 leading-relaxed font-sans">
                        Are you sure you want to remove{' '}
                        <span className="text-white font-medium">
                          {deletingSubject?.name || (deletingSubject as any)?.title || 'this subject'}
                        </span>
                        ? It will be removed from your active list, but your past study records will be preserved.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-3 border-t border-white/[0.08]">
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setDeletingSubject(null)}
                      className="min-h-[40px] px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.1] text-[13px] font-medium text-white/75 hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={handleConfirmDelete}
                      className="min-h-[40px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-[13px] font-medium text-white transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      {isDeleting ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Deleting...</span>
                        </>
                      ) : (
                        <span>Delete</span>
                      )}
                    </button>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}

// Export alias for compatibility
export const SubjectManager = SubjectManagerModal;
