'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../../context/AuthContext';
import { getSupabase } from '../../lib/supabase';
import {
  Users,
  Lock,
  Globe,
  Compass,
  ChevronLeft,
  ChevronDown,
  Plus,
  Minus,
  Search,
  User,
  X,
  Trash2,
  LogOut,
  RotateCw,
  Copy,
  Check,
  KeyRound,
  ShieldAlert,
  ArrowRight,
  AlertCircle,
  AlertTriangle,
  Settings,
  Eye,
  EyeOff,
  BellOff,
  Bell,
  MoreVertical,
  WifiOff,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { updateRoomSettingsAction } from '../../app/actions/rooms';
import ActiveRoom, { getCachedRoomMembers, prefetchRoomsMembers } from './ActiveRoom';
import { hapticMedium, hapticTick } from '@/lib/haptics';
import { registerBackButtonHandler } from '@/lib/native-feel';

interface StudyRoomsTabProps {
  onBackToDashboard: () => void;
  isActiveTab?: boolean;
  onActiveRoomChange?: (inRoom: boolean) => void;
}

const MY_ROOMS_CACHE_PREFIX = 'studyio_my_rooms_cache_';

function loadCachedMyRooms(userId?: string | null): any[] {
  if (typeof window === 'undefined' || !userId) return [];
  try {
    const raw = localStorage.getItem(`${MY_ROOMS_CACHE_PREFIX}${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedMyRooms(userId: string | undefined | null, rooms: any[]): void {
  if (typeof window === 'undefined' || !userId) return;
  try {
    localStorage.setItem(`${MY_ROOMS_CACHE_PREFIX}${userId}`, JSON.stringify(rooms));
  } catch { }
}

export default function StudyRoomsTab({
  onBackToDashboard,
  isActiveTab,
  onActiveRoomChange,
}: StudyRoomsTabProps) {
  const { user } = useAuth();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const [myGroups, setMyGroups] = useState<any[]>(() => loadCachedMyRooms(user?.id));
  const [explorerRooms, setExplorerRooms] = useState<any[]>([]);
  const [isLoadingMyRooms, setIsLoadingMyRooms] = useState(false);
  const [isLoadingExplorer, setIsLoadingExplorer] = useState(false);
  const [activeRoomId, setActiveRoomId] = useState<string | null>(null);

  const inFlightMyGroupsRef = useRef<Promise<void> | null>(null);
  const inFlightExplorerRef = useRef<Promise<void> | null>(null);
  const lastMyGroupsFetchAtRef = useRef<number>(0);
  const lastExplorerFetchAtRef = useRef<number>(0);
  const isExploreViewRef = useRef(false);
  const isActiveTabRef = useRef(Boolean(isActiveTab));
  isActiveTabRef.current = Boolean(isActiveTab);

  // Immediately hydrate cached joined rooms whenever user changes
  useEffect(() => {
    if (!user?.id) {
      setMyGroups([]);
      return;
    }
    const cached = loadCachedMyRooms(user.id);
    if (cached.length > 0) {
      setMyGroups(cached);
    }
  }, [user?.id]);

  const [mutedRoomIds, setMutedRoomIds] = useState<string[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      return JSON.parse(localStorage.getItem('studyio_muted_rooms') || '[]');
    } catch {
      return [];
    }
  });

  const refreshMutedRooms = useCallback(() => {
    if (typeof window === 'undefined') return;
    try {
      setMutedRoomIds(JSON.parse(localStorage.getItem('studyio_muted_rooms') || '[]'));
    } catch { }
  }, []);

  useEffect(() => {
    refreshMutedRooms();
  }, [activeRoomId, refreshMutedRooms]);
  const [activeRoomInitialTab, setActiveRoomInitialTab] = useState<'home' | 'chat' | 'settings'>('home');

  // Notify parent dashboard whenever active room state changes
  useEffect(() => {
    onActiveRoomChange?.(Boolean(activeRoomId));
  }, [activeRoomId, onActiveRoomChange]);

  const [isOffline, setIsOffline] = useState(() => (typeof navigator !== 'undefined' ? !navigator.onLine : false));

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // View mode: false = My Rooms (Joined & Hosted only), true = Explore Rooms Window
  const [isExploreView, setIsExploreView] = useState(false);
  isExploreViewRef.current = isExploreView;

  // Search & Filter state for Explorer
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'public' | 'private'>('all');

  // Copy code feedback
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);

  // 3-dots actions menu state
  const [activeMenu, setActiveMenu] = useState<{
    roomId: string;
    room: any;
    isHost: boolean;
    shortCode: string;
    top: number;
    right: number;
  } | null>(null);

  // Dismiss 3-dots actions menu on scroll, window resize, or Escape
  useEffect(() => {
    if (!activeMenu) return;

    const handleDismiss = () => {
      setActiveMenu(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setActiveMenu(null);
      }
    };

    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('resize', handleDismiss);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('resize', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [activeMenu]);

  // Mobile hardware back button dismisses 3-dots actions menu
  useEffect(() => {
    if (!activeMenu) return;
    return registerBackButtonHandler(() => {
      setActiveMenu(null);
      return true;
    });
  }, [activeMenu]);

  const handleOpenRoomMenu = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>, room: any, isHost: boolean, shortCode: string) => {
      e.preventDefault();
      e.stopPropagation();
      hapticTick();

      if (activeMenu?.roomId === room.id) {
        setActiveMenu(null);
        return;
      }

      const rect = e.currentTarget.getBoundingClientRect();
      const dropdownHeight = 220;
      const opensUp = rect.bottom + dropdownHeight > window.innerHeight;
      const right = Math.max(12, window.innerWidth - rect.right);
      const top = opensUp
        ? Math.max(8, rect.top - dropdownHeight - 4)
        : Math.min(window.innerHeight - dropdownHeight - 8, rect.bottom + 6);

      setActiveMenu({
        roomId: room.id,
        room,
        isHost,
        shortCode,
        top,
        right,
      });
    },
    [activeMenu]
  );

  const handleToggleMuteRoom = useCallback(
    (roomId: string) => {
      hapticTick();
      const isCurrentlyMuted = mutedRoomIds.includes(roomId);
      const nextMuted = !isCurrentlyMuted;
      const updated = nextMuted
        ? Array.from(new Set([...mutedRoomIds, roomId]))
        : mutedRoomIds.filter((id) => id !== roomId);

      setMutedRoomIds(updated);
      try {
        localStorage.setItem('studyio_muted_rooms', JSON.stringify(updated));
      } catch { }

      toast(
        nextMuted ? 'Room messages muted' : 'Room messages unmuted',
        {
          icon: nextMuted ? '🔕' : '🔔',
          duration: 3000,
          style: {
            background: 'var(--surface-2)',
            color: 'var(--text)',
            border: '1px solid var(--border)',
            fontFamily: 'var(--font-hud-mono)',
            fontSize: '12px',
          },
        }
      );
      setActiveMenu(null);
    },
    [mutedRoomIds]
  );

  // Room Settings Modal State (Host only)
  const [editingRoom, setEditingRoom] = useState<any | null>(null);
  const [editRoomName, setEditRoomName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editIsPrivate, setEditIsPrivate] = useState(false);
  const [editPassword, setEditPassword] = useState('');
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [editMaxCapacity, setEditMaxCapacity] = useState(4);
  const [isCapacityDropdownOpen, setIsCapacityDropdownOpen] = useState(false);
  const capacityDropdownRef = useRef<HTMLDivElement>(null);
  const selectedCapacityItemRef = useRef<HTMLButtonElement>(null);

  // Close capacity dropdown on outside click
  useEffect(() => {
    function handleClickOutside(e: MouseEvent | TouchEvent) {
      if (
        capacityDropdownRef.current &&
        !capacityDropdownRef.current.contains(e.target as Node)
      ) {
        setIsCapacityDropdownOpen(false);
      }
    }
    if (isCapacityDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      document.addEventListener('touchstart', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('touchstart', handleClickOutside);
    };
  }, [isCapacityDropdownOpen]);

  // Hardware back button dismisses capacity dropdown
  useEffect(() => {
    if (!isCapacityDropdownOpen) return;
    return registerBackButtonHandler(() => {
      setIsCapacityDropdownOpen(false);
      return true;
    });
  }, [isCapacityDropdownOpen]);

  // Scroll selected number into view
  useEffect(() => {
    if (isCapacityDropdownOpen) {
      setTimeout(() => {
        selectedCapacityItemRef.current?.scrollIntoView({ block: 'nearest' });
      }, 50);
    }
  }, [isCapacityDropdownOpen]);
  const [isUpdatingRoom, setIsUpdatingRoom] = useState(false);
  const [copiedEditPassword, setCopiedEditPassword] = useState(false);
  const [editRoomError, setEditRoomError] = useState('');
  const [rlsBlocked, setRlsBlocked] = useState(false);
  const [copiedRlsSql, setCopiedRlsSql] = useState(false);

  const ROOMS_RLS_SQL = `-- Run this in your Supabase Dashboard -> SQL Editor:
ALTER TABLE public.study_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Hosts can update their own study rooms" ON public.study_rooms;
CREATE POLICY "Hosts can update their own study rooms"
  ON public.study_rooms FOR UPDATE
  USING (auth.uid() = host_id)
  WITH CHECK (auth.uid() = host_id);`;

  const handleCopyRlsSql = () => {
    navigator.clipboard.writeText(ROOMS_RLS_SQL);
    setCopiedRlsSql(true);
    toast.success('SQL policy copied to clipboard!');
    setTimeout(() => setCopiedRlsSql(false), 2500);
  };

  // Modal states
  const [roomToDelete, setRoomToDelete] = useState<any>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createRoomData, setCreateRoomData] = useState({ name: '', description: '', password: '', max_capacity: 4 });
  const [isPrivateCreate, setIsPrivateCreate] = useState(false);
  const [isCreating, setIsCreating] = useState(false);

  const [selectedRoomToJoin, setSelectedRoomToJoin] = useState<any | null>(null);
  const [joinPassword, setJoinPassword] = useState('');
  const [isJoining, setIsJoining] = useState(false);
  const [joinError, setJoinError] = useState('');

  // Direct Join by Code Modal
  const [isJoinCodeModalOpen, setIsJoinCodeModalOpen] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [codeLookupError, setCodeLookupError] = useState('');

  const realtimeChannelRef = useRef<any>(null);

  // Hardware Android Back Button interceptor for room modals and views
  useEffect(() => {
    const hasAnySubView = Boolean(
      isExploreView ||
      editingRoom ||
      roomToDelete ||
      isCreateModalOpen ||
      selectedRoomToJoin ||
      isJoinCodeModalOpen
    );
    if (!hasAnySubView || activeRoomId) return;

    return registerBackButtonHandler(() => {
      if (roomToDelete) {
        setRoomToDelete(null);
        return true;
      }
      if (isCreateModalOpen) {
        setIsCreateModalOpen(false);
        return true;
      }
      if (selectedRoomToJoin) {
        setSelectedRoomToJoin(null);
        return true;
      }
      if (isJoinCodeModalOpen) {
        setIsJoinCodeModalOpen(false);
        return true;
      }
      if (editingRoom) {
        setEditingRoom(null);
        return true;
      }
      if (isExploreView) {
        setIsExploreView(false);
        return true;
      }
      return false;
    });
  }, [
    activeRoomId,
    isExploreView,
    editingRoom,
    roomToDelete,
    isCreateModalOpen,
    selectedRoomToJoin,
    isJoinCodeModalOpen,
  ]);

  // Helper to copy room code
  const handleCopyCode = (code: string, roomId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!code) return;
    navigator.clipboard.writeText(code);
    setCopiedCodeId(roomId);
    setTimeout(() => {
      setCopiedCodeId(null);
    }, 2000);
  };

  // Broadcast helper so all devices/tabs update immediately
  const broadcastRoomChange = useCallback(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
      const channel = supabase.channel('study_rooms_lobby_hub');
      channel.send({
        type: 'broadcast',
        event: 'room_changed',
        payload: { timestamp: Date.now() },
      }).catch(() => { });
    } catch {
      // ignore
    }
  }, []);

  const fetchMyGroups = useCallback(async (force = false) => {
    if (!user?.id) return;
    if (inFlightMyGroupsRef.current) {
      return inFlightMyGroupsRef.current;
    }
    const now = Date.now();
    if (!force && lastMyGroupsFetchAtRef.current > 0 && now - lastMyGroupsFetchAtRef.current < 4000) {
      return;
    }

    const run = (async () => {
      setIsLoadingMyRooms(true);
      const supabase = getSupabase();
      if (!supabase) {
        setIsLoadingMyRooms(false);
        return;
      }

      try {
        // Run membership lookup and hosted rooms lookup in parallel
        const [memberRes, hostedRes] = await Promise.all([
          supabase
            .from('room_members')
            .select('room_id')
            .eq('user_id', user.id),
          supabase
            .from('study_rooms')
            .select('*, room_members(count)')
            .eq('host_id', user.id),
        ]);

        if (hostedRes.error) {
          console.warn('Error fetching hosted rooms:', hostedRes.error);
        }

        const hostedRooms = hostedRes.data || [];
        const hostedIds = new Set(hostedRooms.map((r: any) => r.id));
        const memberRoomIds = !memberRes.error && memberRes.data
          ? memberRes.data.map((m: any) => m.room_id).filter((id: string) => id && !hostedIds.has(id))
          : [];

        let joinedRooms: any[] = [];
        if (memberRoomIds.length > 0) {
          const { data, error: joinedError } = await supabase
            .from('study_rooms')
            .select('*, room_members(count)')
            .in('id', memberRoomIds);
          if (joinedError) {
            console.warn('Error fetching joined rooms:', joinedError);
          } else {
            joinedRooms = data || [];
          }
        }

        const combined = [...hostedRooms, ...joinedRooms];
        const uniqueRooms = Array.from(new Map(combined.map((item: any) => [item.id, item])).values());
        lastMyGroupsFetchAtRef.current = Date.now();
        setMyGroups(uniqueRooms);
        saveCachedMyRooms(user.id, uniqueRooms);
        // Prefetch member profiles non-blockingly after UI renders
        prefetchRoomsMembers(uniqueRooms);
      } catch (err) {
        console.error('fetchMyGroups error:', err);
      } finally {
        setIsLoadingMyRooms(false);
        inFlightMyGroupsRef.current = null;
      }
    })();

    inFlightMyGroupsRef.current = run;
    return run;
  }, [user?.id]);

  const fetchExplorerRooms = useCallback(async (force = false) => {
    if (inFlightExplorerRef.current) {
      return inFlightExplorerRef.current;
    }
    const now = Date.now();
    if (!force && lastExplorerFetchAtRef.current > 0 && now - lastExplorerFetchAtRef.current < 4000) {
      return;
    }

    const run = (async () => {
      setIsLoadingExplorer(true);
      const supabase = getSupabase();
      if (!supabase) {
        setIsLoadingExplorer(false);
        return;
      }

      try {
        // Fetch ALL rooms (both public and private) so other accounts and devices can discover and join
        const { data, error } = await supabase
          .from('study_rooms')
          .select('*, room_members(count)')
          .order('created_at', { ascending: false })
          .limit(60);

        if (!error && data) {
          lastExplorerFetchAtRef.current = Date.now();
          setExplorerRooms(data);
          // Pre-cache members for the first 10 explorer rooms
          prefetchRoomsMembers(data.slice(0, 10));
        } else if (error) {
          console.warn('Error fetching explorer rooms:', error);
        }
      } catch (err) {
        console.error('fetchExplorerRooms error:', err);
      } finally {
        setIsLoadingExplorer(false);
        inFlightExplorerRef.current = null;
      }
    })();

    inFlightExplorerRef.current = run;
    return run;
  }, []);

  const refreshAll = useCallback(async (force = false) => {
    const tasks: Promise<any>[] = [fetchMyGroups(force)];
    if (isExploreViewRef.current) {
      tasks.push(fetchExplorerRooms(force));
    }
    await Promise.all(tasks);
  }, [fetchMyGroups, fetchExplorerRooms]);

  // Initial fetch on user change, and fast background sync when switching to Rooms tab
  useEffect(() => {
    if (!user?.id) return;
    fetchMyGroups(false);
    if (isActiveTab && isExploreViewRef.current) {
      fetchExplorerRooms(false);
    }
  }, [user?.id, isActiveTab, fetchMyGroups, fetchExplorerRooms]);

  // Auto-refresh when window or browser tab gains focus while Rooms tab is active
  useEffect(() => {
    const handleFocus = () => {
      if (isActiveTabRef.current) {
        refreshAll(false);
      }
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && isActiveTabRef.current) {
        refreshAll(false);
      }
    };

    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshAll]);

  // Supabase Real-Time Subscriptions & Broadcast listener (debounced, scoped to visible Rooms tab)
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;

    const channel = supabase.channel('study_rooms_lobby_hub');
    realtimeChannelRef.current = channel;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleLobbyRefresh = () => {
      if (!isActiveTabRef.current) {
        lastMyGroupsFetchAtRef.current = 0;
        lastExplorerFetchAtRef.current = 0;
        return;
      }
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        refreshAll(true);
      }, 600);
    };

    channel
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'study_rooms' },
        scheduleLobbyRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'room_members' },
        scheduleLobbyRefresh
      )
      .on('broadcast', { event: 'room_changed' }, scheduleLobbyRefresh)
      .subscribe();

    return () => {
      if (debounceTimer) clearTimeout(debounceTimer);
      supabase.removeChannel(channel);
      realtimeChannelRef.current = null;
    };
  }, [refreshAll]);

  const confirmDeleteRoom = async () => {
    if (!user || !roomToDelete) return;
    const supabase = getSupabase();
    if (!supabase) return;

    setIsDeleting(true);

    try {
      if (roomToDelete.host_id === user.id) {
        // Explicitly delete members first to avoid cascade constraint blocks
        await supabase.from('room_members').delete().eq('room_id', roomToDelete.id);
        const { error } = await supabase.from('study_rooms').delete().eq('id', roomToDelete.id);
        if (error) {
          console.error('Failed to delete room:', error);
          alert('Failed to delete room: ' + error.message);
        } else {
          setMyGroups((prev) => {
            const next = prev.filter((r) => r.id !== roomToDelete.id);
            saveCachedMyRooms(user.id, next);
            return next;
          });
          setExplorerRooms((prev) => prev.filter((r) => r.id !== roomToDelete.id));
          setRoomToDelete(null);
          broadcastRoomChange();
        }
      } else {
        const { error } = await supabase
          .from('room_members')
          .delete()
          .match({ room_id: roomToDelete.id, user_id: user.id });
        if (error) {
          console.error('Failed to leave room:', error);
          alert('Failed to leave room: ' + error.message);
        } else {
          setMyGroups((prev) => {
            const next = prev.filter((r) => r.id !== roomToDelete.id);
            saveCachedMyRooms(user.id, next);
            return next;
          });
          setRoomToDelete(null);
          broadcastRoomChange();
        }
      }
    } finally {
      setIsDeleting(false);
      refreshAll(true);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      toast.error('Connect to internet');
      return;
    }
    if (!user || !createRoomData.name.trim()) return;
    if (isPrivateCreate && !createRoomData.password.trim()) {
      alert('Please enter a password for this restricted room.');
      return;
    }
    setIsCreating(true);

    const supabase = getSupabase();
    if (!supabase) {
      setIsCreating(false);
      return;
    }

    const is_private = Boolean(isPrivateCreate && createRoomData.password.trim().length > 0);
    // Generate an easily sharable 6-character short code for cross-device sharing
    const generatedCode = Math.random().toString(36).substring(2, 8).toUpperCase();

    try {
      const roomPayload: any = {
        name: createRoomData.name.trim(),
        description: createRoomData.description?.trim() || null,
        host_id: user.id,
        password: is_private ? createRoomData.password.trim() : null,
        is_private,
        max_capacity: Math.min(32, Math.max(2, Number(createRoomData.max_capacity) || 4)),
        short_code: generatedCode,
      };

      let { data: newRoom, error } = await supabase
        .from('study_rooms')
        .insert([roomPayload])
        .select()
        .single();

      // Graceful fallback if database column has not been added yet
      if (error && error.message?.includes('description')) {
        delete roomPayload.description;
        const fallback = await supabase
          .from('study_rooms')
          .insert([roomPayload])
          .select()
          .single();
        newRoom = fallback.data;
        error = fallback.error;
      }

      if (error) {
        alert('Failed to create room: ' + error.message);
        setIsCreating(false);
        return;
      }

      if (newRoom) {
        await supabase.from('room_members').insert([
          {
            room_id: newRoom.id,
            user_id: user.id,
          },
        ]);

        broadcastRoomChange();
        await fetchMyGroups(true);
        void fetchExplorerRooms(true);
        setIsCreateModalOpen(false);
        setIsPrivateCreate(false);
        setCreateRoomData({ name: '', description: '', password: '', max_capacity: 4 });
        // Automatically enter the newly created room for instant gratification
        setActiveRoomId(newRoom.id);
      }
    } catch (err: any) {
      alert('Error creating group: ' + err.message);
    } finally {
      setIsCreating(false);
    }
  };

  const handleCopyEditPassword = () => {
    if (!editPassword) return;
    navigator.clipboard.writeText(editPassword);
    setCopiedEditPassword(true);
    toast.success('Room password copied to clipboard!');
    setTimeout(() => setCopiedEditPassword(false), 2000);
  };

  const handleSaveRoomSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom || !user) return;

    if (!editRoomName.trim()) {
      setEditRoomError('Room name cannot be empty.');
      return;
    }

    const currentMemberCount = editingRoom.room_members?.[0]?.count || 1;
    if (editMaxCapacity < Math.max(2, currentMemberCount)) {
      setEditRoomError(`Max capacity cannot be lower than current members (${currentMemberCount}).`);
      return;
    }
    if (editMaxCapacity > 32) {
      setEditRoomError('Max capacity cannot exceed 32 scholars.');
      return;
    }

    if (editIsPrivate && !editPassword.trim()) {
      setEditRoomError('Please specify a password for private room, or switch to Public.');
      return;
    }

    setIsUpdatingRoom(true);
    setEditRoomError('');
    setRlsBlocked(false);

    try {
      const willBePrivate = editIsPrivate && editPassword.trim().length > 0;
      const trimmedPass = editPassword.trim();
      const trimmedName = editRoomName.trim();
      const capacity = editMaxCapacity;

      let savedRoom: any = null;

      // 1. Attempt Server Action first
      try {
        const actionRes = await updateRoomSettingsAction({
          roomId: editingRoom.id,
          name: trimmedName,
          description: editDescription.trim() || null,
          password: willBePrivate ? trimmedPass : null,
          is_private: willBePrivate,
          max_capacity: capacity,
        });

        if (actionRes.success && actionRes.room) {
          savedRoom = actionRes.room;
        }
      } catch (actionErr) {
        console.warn('Server action room update note (modal):', actionErr);
      }

      // 2. Client-side update fallback with user auth session
      if (!savedRoom) {
        const supabase = getSupabase();
        if (!supabase) {
          throw new Error('Supabase client is not available');
        }

        const updatePayload: any = {
          name: trimmedName,
          description: editDescription.trim() || null,
          password: willBePrivate ? trimmedPass : null,
          is_private: willBePrivate,
          max_capacity: capacity,
        };

        let { data, error } = await supabase
          .from('study_rooms')
          .update(updatePayload)
          .eq('id', editingRoom.id)
          .select();

        if (error && error.message?.includes('description')) {
          delete updatePayload.description;
          const fallback = await supabase
            .from('study_rooms')
            .update(updatePayload)
            .eq('id', editingRoom.id)
            .select();
          data = fallback.data;
          error = fallback.error;
        }

        if (error) {
          setEditRoomError('Failed to update room: ' + error.message);
          return;
        }

        if (!data || data.length === 0) {
          // Zero rows updated -> PostgreSQL RLS blocked the update!
          console.warn('RLS blocked room update from modal: 0 rows modified.');
          setRlsBlocked(true);
          setEditRoomError('Supabase Row-Level Security policy required: public.study_rooms lacks an UPDATE policy for hosts.');
          return;
        }

        savedRoom = data[0];
      }

      // 3. Propagation and refresh
      broadcastRoomChange();
      await fetchMyGroups(true);
      if (isExploreViewRef.current) {
        void fetchExplorerRooms(true);
      }
      toast.success('Room settings updated! 🎉');
      setEditingRoom(null);
    } catch (err: any) {
      setEditRoomError(err.message || 'An unexpected error occurred');
    } finally {
      setIsUpdatingRoom(false);
    }
  };

  const handleJoinClick = (room: any) => {
    if (!user) return;
    hapticMedium();
    const isMember = myGroups.some((g) => g.id === room.id) || room.host_id === user.id;
    if (isMember) {
      // If already a member or host, directly enter the room
      setActiveRoomId(room.id);
      return;
    }

    if (room.is_private) {
      setSelectedRoomToJoin(room);
      setJoinPassword('');
    } else {
      joinRoom(room.id, null);
    }
  };

  const joinRoom = async (roomId: string, passwordAttempt: string | null) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      toast.error('Connect to internet');
      return;
    }
    if (!user) return;
    setIsJoining(true);
    const supabase = getSupabase();
    if (!supabase) {
      setIsJoining(false);
      return;
    }
    try {
      // 0. Verify if user is banned from this room
      const { data: banRecords } = await supabase
        .from('room_messages')
        .select('content, created_at')
        .eq('room_id', roomId)
        .ilike('content', '%[SYSTEM_%')
        .order('created_at', { ascending: true });

      if (banRecords && banRecords.length > 0) {
        let isUserBanned = false;
        for (const record of banRecords) {
          if (record.content.startsWith('[SYSTEM_BAN]:')) {
            try {
              const parsed = JSON.parse(record.content.replace('[SYSTEM_BAN]:', ''));
              if (parsed.userId === user.id) isUserBanned = true;
            } catch { }
          } else if (record.content.startsWith('[SYSTEM_UNBAN]:')) {
            try {
              const parsed = JSON.parse(record.content.replace('[SYSTEM_UNBAN]:', ''));
              if (parsed.userId === user.id) isUserBanned = false;
            } catch { }
          }
        }

        if (isUserBanned) {
          setJoinError('You have been banned from this study room by the host.');
          toast.error('You are banned from this room by the host.');
          setIsJoining(false);
          return;
        }
      }

      // 1. Check if already a member
      const { data: existingMember } = await supabase
        .from('room_members')
        .select('user_id')
        .eq('room_id', roomId)
        .eq('user_id', user.id)
        .single();

      if (existingMember) {
        setSelectedRoomToJoin(null);
        setJoinPassword('');
        setActiveRoomId(roomId);
        setIsJoining(false);
        return;
      }

      // 2. Validate Password
      if (passwordAttempt !== null && selectedRoomToJoin) {
        const { data: roomData, error: roomError } = await supabase
          .from('study_rooms')
          .select('password')
          .eq('id', roomId)
          .single();

        if (roomError || !roomData) {
          setJoinError('Could not verify room password.');
          setIsJoining(false);
          return;
        }

        if (roomData.password !== passwordAttempt.trim()) {
          setJoinError('Incorrect password. Please try again.');
          setIsJoining(false);
          return;
        }
      }

      // 3. Enforce Max Capacity
      const { data: capacityData, error: capacityError } = await supabase
        .from('study_rooms')
        .select('max_capacity, room_members(count)')
        .eq('id', roomId)
        .single();

      if (capacityError || !capacityData) {
        setJoinError('Could not verify room capacity.');
        setIsJoining(false);
        return;
      }

      const currentCount = (capacityData.room_members as any)?.[0]?.count || 0;
      if (capacityData.max_capacity && currentCount >= capacityData.max_capacity) {
        setJoinError('This room has reached its maximum capacity.');
        setIsJoining(false);
        return;
      }

      const { error } = await supabase.from('room_members').insert([
        {
          room_id: roomId,
          user_id: user.id,
        },
      ]);

      if (error) {
        // If error is duplicate key, the user was already a member
        if (error.code === '23505') {
          setSelectedRoomToJoin(null);
          setJoinPassword('');
          setActiveRoomId(roomId);
        } else {
          setJoinError('Failed to join room: ' + error.message);
        }
      } else {
        setSelectedRoomToJoin(null);
        setJoinPassword('');
        broadcastRoomChange();
        await fetchMyGroups(true);
        setActiveRoomId(roomId);
      }
    } catch (err: any) {
      setJoinError('Error joining room: ' + err.message);
    } finally {
      setIsJoining(false);
    }
  };

  // Lookup room by short code or UUID
  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = joinCodeInput.trim().toUpperCase();
    if (!code || !user) return;

    setCodeLookupError('');
    const supabase = getSupabase();
    if (!supabase) return;

    setIsJoining(true);

    try {
      // Find by short_code first, then check by ID substring
      let { data: foundRoom, error } = await supabase
        .from('study_rooms')
        .select('*')
        .ilike('short_code', code)
        .maybeSingle();

      if (!foundRoom && code.length >= 6) {
        const { data: foundById } = await supabase
          .from('study_rooms')
          .select('*')
          .ilike('id', `${code.toLowerCase()}%`)
          .maybeSingle();
        foundRoom = foundById;
      }

      if (!foundRoom) {
        setCodeLookupError(`No study room found matching code "${code}". Please check the code.`);
        setIsJoining(false);
        return;
      }

      setIsJoinCodeModalOpen(false);
      setJoinCodeInput('');

      // If already a member or host, enter directly
      const isMember = myGroups.some((g) => g.id === foundRoom.id) || foundRoom.host_id === user.id;
      if (isMember) {
        setActiveRoomId(foundRoom.id);
        return;
      }

      if (foundRoom.is_private) {
        setSelectedRoomToJoin(foundRoom);
        setJoinPassword('');
      } else {
        await joinRoom(foundRoom.id, null);
      }
    } catch (err: any) {
      setCodeLookupError('Search failed: ' + err.message);
    } finally {
      setIsJoining(false);
    }
  };

  // Filtered explorer rooms based on search query and privacy filter
  const filteredExplorerRooms = explorerRooms.filter((room) => {
    const matchesFilter =
      filterType === 'all'
        ? true
        : filterType === 'public'
          ? !room.is_private
          : room.is_private;

    if (!matchesFilter) return false;

    if (!searchQuery.trim()) return true;

    const query = searchQuery.trim().toLowerCase();
    const matchesName = room.name?.toLowerCase().includes(query);
    const matchesCode = room.short_code?.toLowerCase().includes(query);
    return matchesName || matchesCode;
  });

  if (activeRoomId) {
    const selectedRoom =
      myGroups.find((r) => r.id === activeRoomId) ||
      explorerRooms.find((r) => r.id === activeRoomId);
    const cachedMembers = getCachedRoomMembers(activeRoomId);

    return (
      <ActiveRoom
        roomId={activeRoomId}
        initialTab={activeRoomInitialTab}
        initialRoom={selectedRoom}
        initialMembers={cachedMembers}
        onBack={() => {
          setActiveRoomId(null);
          setActiveRoomInitialTab('home');
          refreshAll(false);
        }}
      />
    );
  }

  return (
    <div className="w-full h-full flex-1 min-h-0 overflow-y-auto px-3 sm:px-6 py-4 sm:py-6 pb-28 md:pb-28 scrollbar-thin text-[var(--text)]">
      <div className="w-full max-w-[1100px] mx-auto flex flex-col gap-6 relative">
        {/* Offline Banner */}
        {isOffline && (
          <div className="w-full p-3 sm:p-4 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex items-center justify-between gap-3 text-amber-300 animate-in fade-in duration-200">
            <div className="flex items-center gap-2.5">
              <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
              <div className="text-xs sm:text-sm font-medium">
                Connect to internet <span className="text-amber-400/70 font-normal">· Study rooms require an active internet connection to join and sync live presence.</span>
              </div>
            </div>
          </div>
        )}

        {isExploreView ? (
          /* ══════════════════════════════════════════════════════════ */
          /* EXPLORE ROOMS WINDOW                                       */
          /* ══════════════════════════════════════════════════════════ */
          <>
            {/* Header for Explore Rooms Window */}
            <div className="w-full flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-1">
              <div className="flex items-center gap-3 sm:gap-4">
                <button
                  type="button"
                  onClick={() => setIsExploreView(false)}
                  className="p-2 sm:px-3 sm:py-2 rounded-lg bg-fg/[0.04] hover:bg-fg/[0.08] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] transition-colors duration-150 cursor-pointer active:scale-95 flex items-center gap-1.5 font-hud-mono text-xs uppercase"
                  title="Back to My Rooms"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">MY ROOMS</span>
                </button>
                <div>
                  <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text)] font-sans">
                    Explore Rooms
                  </h1>
                  <p className="text-sm text-[var(--text-dim)] mt-1 font-mono">
                    Discover available focus halls to join, or launch a new room
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {/* Refresh icon button */}
                <button
                  type="button"
                  onClick={() => refreshAll(true)}
                  disabled={isLoadingExplorer}
                  className="p-2 rounded-lg bg-fg/[0.04] hover:bg-fg/[0.08] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] transition-colors duration-150 cursor-pointer active:scale-95 disabled:opacity-50"
                  title="Refresh room telemetry"
                  aria-label="Refresh room telemetry"
                >
                  <RotateCw className={`w-4 h-4 ${isLoadingExplorer ? 'animate-spin text-[var(--accent)]' : ''}`} />
                </button>

                {/* CREATE ROOM OPTION */}
                <button
                  type="button"
                  onClick={() => {
                    setIsPrivateCreate(false);
                    setCreateRoomData({ name: '', description: '', password: '', max_capacity: 4 });
                    setIsCreateModalOpen(true);
                  }}
                  className="px-3.5 py-2 rounded-lg transition-colors duration-150 flex items-center gap-1.5 cursor-pointer hover:brightness-110 active:scale-95 shadow-sm font-hud-mono text-xs font-bold uppercase tracking-wider"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                  title="Create Room"
                >
                  <Plus className="w-3.5 h-3.5 stroke-[3]" />
                  <span>CREATE ROOM</span>
                </button>
              </div>
            </div>

            {/* Loading Spinner (only when no cached/loaded rooms exist yet) */}
            {isLoadingExplorer && explorerRooms.length === 0 && (
              <div className="flex items-center justify-center py-4 text-neutral-400 gap-2 text-xs font-hud-mono uppercase tracking-wider">
                <RotateCw className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                <span>SYNCING TELEMETRY...</span>
              </div>
            )}

            {/* Search & Filter Bar */}
            {(explorerRooms.length > 0 || !isLoadingExplorer) && (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 p-3 sm:p-4 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] shadow-sm focus-within:border-[var(--accent)]/50 focus-within:ring-1 focus-within:ring-[var(--accent)]/20 transition-colors duration-150 relative z-10">
                  <div className="flex-1 flex items-center gap-3 px-1">
                    <Search className="w-5 h-5 text-[var(--text-dim)] flex-shrink-0" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search available rooms by name or 6-digit access code..."
                      className="w-full bg-transparent text-sm sm:text-base text-[var(--text)] placeholder:text-[var(--text-dim)] focus:outline-none font-sans py-1"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="text-[var(--text-dim)] hover:text-[var(--text)] p-1 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pl-2 sm:pl-0 sm:border-l sm:border-[var(--border)] pt-2 sm:pt-0 border-t border-[var(--border)] sm:border-t-0">
                    {(['all', 'public', 'private'] as const).map((ft) => (
                      <button
                        key={ft}
                        type="button"
                        onClick={() => setFilterType(ft)}
                        className={`px-2.5 py-1.5 rounded-lg font-hud-mono text-[10px] sm:text-xs font-bold tracking-wider uppercase transition-colors duration-150 cursor-pointer ${filterType === ft
                            ? 'shadow-sm'
                            : 'bg-fg/[0.04] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                          }`}
                        style={filterType === ft ? { backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' } : undefined}
                      >
                        {ft === 'all'
                          ? `All (${explorerRooms.length})`
                          : ft === 'public'
                            ? `Public (${explorerRooms.filter((r) => !r.is_private).length})`
                            : `Protected (${explorerRooms.filter((r) => r.is_private).length})`}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Filtered Rooms List */}
                {filteredExplorerRooms.length === 0 ? (
                  isOffline ? (
                    <div className="py-16 sm:py-24 flex flex-col items-center justify-center text-center space-y-3 bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 shadow-card">
                      <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                        <WifiOff className="w-6 h-6" />
                      </div>
                      <div className="font-hud-mono text-xs font-bold text-amber-300 tracking-widest uppercase">
                        CONNECT TO INTERNET
                      </div>
                      <p className="text-xs text-[var(--text-dim)] max-w-sm font-mono">
                        Live room discovery requires an active internet connection. Connect to internet to discover and join public focus halls.
                      </p>
                    </div>
                  ) : (
                    <div className="py-16 sm:py-24 flex flex-col items-center justify-center text-center space-y-3 bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 shadow-card">
                      <svg
                        className="w-14 h-14 mx-auto text-neutral-600 opacity-60"
                        viewBox="0 0 64 64"
                        fill="none"
                      >
                        <path
                          d="M32 8L52 19.5V42.5L32 54L12 42.5V19.5L32 8Z"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M32 8V31M52 19.5L32 31M12 19.5L32 31M32 31V54"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <div className="font-hud-mono text-xs font-bold text-neutral-400 tracking-widest uppercase">
                        NO MATCHING ROOMS FOUND
                      </div>
                      <p className="text-xs text-neutral-500 max-w-sm font-mono">
                        {searchQuery
                          ? `No telemetry records match query "${searchQuery}".`
                          : 'No active focus rooms logged for this sector.'}
                      </p>
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => {
                            setIsPrivateCreate(false);
                            setCreateRoomData({ name: '', description: '', password: '', max_capacity: 4 });
                            setIsCreateModalOpen(true);
                          }}
                          className="px-3.5 py-1.5 rounded-lg hover:brightness-110 font-hud-mono text-xs font-bold tracking-wider uppercase transition-opacity duration-150 active:scale-95 cursor-pointer flex items-center gap-1.5 shadow-sm"
                          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[3]" />
                          CREATE ROOM
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  <div className="w-full bg-[var(--surface)] border border-[var(--border)] shadow-card rounded-2xl overflow-hidden divide-y divide-[var(--border)]">
                    {/* Column Headers (Desktop Only) */}
                    <div className="hidden sm:flex px-4 sm:px-6 py-3 bg-[var(--surface-2)] text-[11px] sm:text-xs text-[var(--text-dim)] font-hud-mono uppercase tracking-wider items-center justify-between border-b border-[var(--border)] select-none">
                      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                        <span className="w-7 text-center">#</span>
                        <span>Room // Host</span>
                      </div>
                      <div className="flex items-center gap-4 sm:gap-6 md:gap-8 shrink-0">
                        <span className="w-16 sm:w-24 text-center sm:text-left">Members</span>
                        <span className="w-16 sm:w-20 text-center">Status</span>
                        <span className="w-16 sm:w-20 text-right">Action</span>
                      </div>
                    </div>

                    {/* Rows */}
                    {filteredExplorerRooms.map((room, idx) => {
                      const isMember = myGroups.some((g) => g.id === room.id) || room.host_id === user?.id;
                      const isHost = room.host_id === user?.id;
                      const shortCode = room.short_code || room.id.slice(0, 6).toUpperCase();
                      const memberCount = room.room_members?.[0]?.count || 1;
                      const initial = (room.name || 'R').trim().charAt(0).toUpperCase();

                      return (
                        <div
                          key={room.id}
                          onClick={isMember ? () => setActiveRoomId(room.id) : undefined}
                          onPointerDown={() => prefetchRoomsMembers([room])}
                          className={`relative w-full overflow-hidden transition-colors duration-150 border-l-2 ${isHost
                              ? 'border-l-[var(--accent)] bg-fg/[0.04] hover:bg-fg/[0.06] cursor-pointer'
                              : isMember
                                ? 'border-l-emerald-400 bg-fg/[0.02] hover:bg-fg/[0.05] cursor-pointer'
                                : 'border-l-transparent hover:bg-fg/[0.01]'
                            }`}
                        >
                          {/* Mobile Card (< sm) */}
                          <div className="flex sm:hidden items-center justify-between p-3.5 gap-3">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="w-10 h-10 rounded-full bg-[var(--surface-2)] border border-[var(--border)] flex-shrink-0 flex items-center justify-center font-mono font-bold text-sm text-[var(--accent)] bg-[var(--accent-soft)] shadow-sm">
                                {initial}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-sans font-bold text-sm text-[var(--text)] tracking-tight truncate block">
                                    {room.name}
                                  </span>
                                  {mutedRoomIds.includes(room.id) && (
                                    <span title="Room messages muted" className="text-rose-400 shrink-0">
                                      <BellOff className="w-3 h-3" />
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 font-mono text-xs text-[var(--text-dim)] mt-0.5">
                                  <Users className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                  <span className="font-semibold text-[var(--text)]">{memberCount}</span>
                                  <span>/</span>
                                  <span>{room.max_capacity || 4}</span>
                                </div>
                              </div>
                            </div>

                            {/* Action on right */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              {isMember ? (
                                <button
                                  type="button"
                                  onClick={(e) => handleOpenRoomMenu(e, room, isHost, shortCode)}
                                  className={`p-2 rounded-xl transition-colors duration-150 cursor-pointer flex items-center justify-center ${activeMenu?.roomId === room.id
                                      ? 'bg-fg/[0.15] text-[var(--text)] ring-1 ring-fg/20'
                                      : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                                    }`}
                                  aria-label={`Room actions for ${room.name}`}
                                  title="Room options"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleJoinClick(room);
                                  }}
                                  className="px-3.5 py-1.5 rounded-lg font-hud-mono text-xs font-bold uppercase tracking-wider hover:brightness-110 active:scale-95 transition-opacity duration-150 cursor-pointer flex items-center gap-1 shadow-sm"
                                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                                >
                                  {room.is_private && <Lock className="w-3 h-3" />}
                                  <span>JOIN</span>
                                </button>
                              )}
                            </div>
                          </div>

                          {/* Desktop Row (>= sm) */}
                          <div className="hidden sm:flex items-center justify-between px-4 sm:px-6 min-h-[60px] py-2.5 w-full">
                            {/* Left: Index + Avatar + Title & Meta */}
                            <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                              <span className="w-7 text-center font-mono text-xs text-[var(--text-dim)] font-semibold shrink-0">
                                {idx + 1}
                              </span>

                              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[var(--surface-2)] border border-[var(--border)] flex-shrink-0 flex items-center justify-center font-mono font-bold text-xs text-[var(--accent)] bg-[var(--accent-soft)] shadow-md">
                                {initial}
                              </div>

                              <div className="min-w-0 flex flex-col justify-center">
                                <div className="flex items-center gap-2">
                                  <span className="font-sans font-bold text-sm sm:text-base text-[var(--text)] tracking-tight truncate">
                                    {room.name}
                                  </span>
                                  {mutedRoomIds.includes(room.id) && (
                                    <span title="Room messages muted" className="text-rose-400 shrink-0">
                                      <BellOff className="w-3.5 h-3.5" />
                                    </span>
                                  )}
                                  {room.is_private ? (
                                    <span className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-hud-mono font-bold px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border)] shrink-0">
                                      <Lock className="w-2.5 h-2.5" />
                                      <span className="hidden sm:inline">PROTECTED</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-hud-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                                      <Globe className="w-2.5 h-2.5" />
                                      <span className="hidden sm:inline">PUBLIC</span>
                                    </span>
                                  )}
                                </div>

                                <div className="flex items-center gap-2 mt-0.5 text-xs text-[var(--text-dim)] font-mono">
                                  {isHost ? (
                                    <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border)] uppercase tracking-wider flex items-center gap-1">
                                      YOU (HOST)
                                    </span>
                                  ) : isMember ? (
                                    <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 uppercase tracking-wider">
                                      JOINED
                                    </span>
                                  ) : (
                                    <span className="text-[var(--text-dim)] truncate">
                                      @{room.host_id ? String(room.host_id).slice(0, 6) : 'host'}
                                    </span>
                                  )}
                                  <span className="text-neutral-600">·</span>
                                  <button
                                    type="button"
                                    onClick={(e) => handleCopyCode(shortCode, room.id, e)}
                                    className="inline-flex items-center gap-1 text-[11px] text-[var(--text-dim)] hover:text-[var(--text)] bg-fg/[0.04] hover:bg-fg/[0.08] px-1.5 py-0.5 rounded border border-[var(--border)] transition-colors cursor-pointer"
                                    title="Copy room code"
                                  >
                                    <span>#{shortCode}</span>
                                    {copiedCodeId === room.id ? (
                                      <Check className="w-3 h-3 text-emerald-400" />
                                    ) : (
                                      <Copy className="w-3 h-3 opacity-60" />
                                    )}
                                  </button>
                                </div>
                                {room.description && (
                                  <p className="text-[11px] text-[var(--text-dim)] line-clamp-1 mt-1 max-w-[200px] sm:max-w-xs md:max-w-md font-sans">
                                    {room.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Right Columns: Members, Status, Time, Action */}
                            <div className="flex items-center gap-4 sm:gap-6 md:gap-8 shrink-0">
                              {/* Members */}
                              <div className="w-16 sm:w-24 flex items-center justify-center sm:justify-start gap-1.5 font-mono text-xs sm:text-sm text-[var(--text)]">
                                <Users className="w-3.5 h-3.5 text-neutral-500 hidden sm:inline shrink-0" />
                                <span>{memberCount}</span>
                                <span className="text-neutral-600">/</span>
                                <span className="text-neutral-500">{room.max_capacity || 4}</span>
                              </div>

                              {/* Status */}
                              <div className="w-16 sm:w-20 flex items-center justify-center gap-1.5 font-hud-mono text-[10px] sm:text-xs font-bold tracking-wider">
                                {memberCount > 0 ? (
                                  <>
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                    <span className="text-emerald-400">LIVE</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="w-1.5 h-1.5 rounded-full bg-neutral-600" />
                                    <span className="text-neutral-500">IDLE</span>
                                  </>
                                )}
                              </div>

                              {/* Action */}
                              <div className="w-24 sm:w-32 flex items-center justify-end gap-1.5">
                                {isMember ? (
                                  <button
                                    type="button"
                                    onClick={(e) => handleOpenRoomMenu(e, room, isHost, shortCode)}
                                    className={`p-2 rounded-xl transition-colors duration-150 cursor-pointer flex items-center justify-center ${activeMenu?.roomId === room.id
                                        ? 'bg-fg/[0.15] text-[var(--text)] ring-1 ring-fg/20'
                                        : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                                      }`}
                                    aria-label={`Room actions for ${room.name}`}
                                    title="Room options"
                                  >
                                    <MoreVertical className="w-4 h-4" />
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleJoinClick(room);
                                    }}
                                    className="px-3.5 py-1.5 rounded-lg font-hud-mono text-xs font-bold uppercase tracking-wider hover:brightness-110 active:scale-95 transition-opacity duration-150 cursor-pointer flex items-center gap-1 shadow-sm"
                                    style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                                  >
                                    {room.is_private && <Lock className="w-3 h-3" />}
                                    <span>JOIN</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          /* ══════════════════════════════════════════════════════════ */
          /* JOINED ROOMS WINDOW (DEFAULT VIEW)                         */
          /* ══════════════════════════════════════════════════════════ */
          <>
            {/* Header for Joined Rooms */}
            <div className="w-full flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-1">
              <div>
                <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--text)] font-sans">
                  Rooms
                </h1>
                <p className="text-sm text-[var(--text-dim)] mt-1 font-mono">
                  Your joined and hosted focus rooms
                </p>
              </div>

              <div className="flex items-center gap-2">
                {/* Refresh icon button */}
                <button
                  type="button"
                  onClick={() => refreshAll(true)}
                  disabled={isLoadingMyRooms}
                  className="p-2 rounded-lg bg-fg/[0.04] hover:bg-fg/[0.08] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] transition-colors duration-150 cursor-pointer active:scale-95 disabled:opacity-50"
                  title="Refresh room telemetry"
                  aria-label="Refresh room telemetry"
                >
                  <RotateCw className={`w-4 h-4 ${isLoadingMyRooms ? 'animate-spin text-[var(--accent)]' : ''}`} />
                </button>

                {/* Explore Rooms Button */}
                <button
                  type="button"
                  onClick={() => {
                    fetchExplorerRooms(explorerRooms.length === 0);
                    setIsExploreView(true);
                  }}
                  className="px-3.5 py-2 rounded-lg font-hud-mono text-xs font-bold uppercase tracking-wider transition-opacity duration-150 flex items-center gap-1.5 cursor-pointer hover:brightness-110 active:scale-95 shadow-sm"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                  title="Explore Rooms"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>EXPLORE ROOMS</span>
                </button>
              </div>
            </div>

            {/* Loading Spinner (only when no cached/loaded rooms exist yet) */}
            {isLoadingMyRooms && myGroups.length === 0 && (
              <div className="flex items-center justify-center py-4 text-neutral-400 gap-2 text-xs font-hud-mono uppercase tracking-wider">
                <RotateCw className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                <span>SYNCING TELEMETRY...</span>
              </div>
            )}

            {/* Table of Joined Rooms (myGroups) */}
            {(myGroups.length > 0 || !isLoadingMyRooms) && (
              <div className="space-y-4">
                {myGroups.length === 0 ? (
                  isOffline ? (
                    <div className="py-16 sm:py-24 flex flex-col items-center justify-center text-center space-y-3 bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 shadow-card">
                      <div className="w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400">
                        <WifiOff className="w-6 h-6" />
                      </div>
                      <div className="font-hud-mono text-xs font-bold text-amber-300 tracking-widest uppercase">
                        CONNECT TO INTERNET
                      </div>
                      <p className="text-xs text-[var(--text-dim)] max-w-sm font-mono">
                        Study rooms require an active internet connection to load joined rooms and sync live presence.
                      </p>
                    </div>
                  ) : (
                    /* Telemetry Empty State */
                    <div className="py-16 sm:py-24 flex flex-col items-center justify-center text-center space-y-3 bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-8 shadow-card">
                      <svg
                        className="w-14 h-14 mx-auto text-neutral-600 opacity-60"
                        viewBox="0 0 64 64"
                        fill="none"
                      >
                        <path
                          d="M32 8L52 19.5V42.5L32 54L12 42.5V19.5L32 8Z"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M32 8V31M52 19.5L32 31M12 19.5L32 31M32 31V54"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <div className="font-hud-mono text-xs font-bold text-neutral-400 tracking-widest uppercase">
                        NO JOINED ROOMS YET
                      </div>
                      <p className="text-xs text-neutral-500 max-w-sm font-mono">
                        You haven't joined or hosted any focus rooms yet. Click Explore Rooms to discover active rooms or create one.
                      </p>
                      <div className="pt-2 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            fetchExplorerRooms(explorerRooms.length === 0);
                            setIsExploreView(true);
                          }}
                          className="px-4 py-2 rounded-lg hover:brightness-110 font-hud-mono text-xs font-bold tracking-wider uppercase transition-opacity duration-150 active:scale-95 cursor-pointer flex items-center gap-1.5 shadow-sm"
                          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)', boxShadow: '0 4px 15px var(--glow)' }}
                        >
                          <Compass className="w-3.5 h-3.5" />
                          EXPLORE ROOMS
                        </button>
                      </div>
                    </div>
                  )
                ) : (
                  /* Table Layout */
                  <div className="w-full bg-[var(--surface)] border border-[var(--border)] shadow-card rounded-2xl overflow-hidden divide-y divide-[var(--border)]">
                    {/* Column Headers (Desktop Only) */}
                    <div className="hidden sm:flex px-4 sm:px-6 py-3 bg-[var(--surface-2)] text-[11px] sm:text-xs text-[var(--text-dim)] font-hud-mono uppercase tracking-wider items-center justify-between border-b border-[var(--border)] select-none">
                      <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                        <span className="w-7 text-center">#</span>
                        <span>Room</span>
                      </div>
                      <div className="flex items-center gap-4 sm:gap-6 md:gap-8 shrink-0">
                        <span className="w-16 sm:w-24 text-center sm:text-left">Members</span>
                        <span className="w-16 sm:w-20 text-center">Status</span>
                        <span className="w-16 sm:w-20 text-right">Action</span>
                      </div>
                    </div>

                    {/* Rows for myGroups */}
                    {myGroups.map((room, idx) => {
                      const isHost = room.host_id === user?.id;
                      const shortCode = room.short_code || room.id.slice(0, 6).toUpperCase();
                      const memberCount = room.room_members?.[0]?.count || 1;
                      const initial = (room.name || 'R').trim().charAt(0).toUpperCase();

                      return (
                        <div
                          key={room.id}
                          onClick={() => setActiveRoomId(room.id)}
                          onPointerDown={() => prefetchRoomsMembers([room])}
                          className={`relative w-full overflow-hidden transition-colors duration-150 cursor-pointer border-l-2 ${isHost
                              ? 'border-l-[var(--accent)] bg-fg/[0.04] hover:bg-fg/[0.06]'
                              : 'border-l-transparent hover:bg-fg/[0.02]'
                            }`}
                        >
                          {/* Mobile Card (< sm) */}
                          <div className="flex sm:hidden items-center justify-between p-3.5 gap-3">
                            <div className="flex items-center gap-3 min-w-0 flex-1">
                              <div className="w-10 h-10 rounded-full bg-[var(--surface-2)] border border-[var(--border)] flex-shrink-0 flex items-center justify-center font-mono font-bold text-sm text-[var(--accent)] bg-[var(--accent-soft)] shadow-sm">
                                {initial}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 min-w-0">
                                  <span className="font-sans font-bold text-sm text-[var(--text)] tracking-tight truncate block">
                                    {room.name}
                                  </span>
                                  {mutedRoomIds.includes(room.id) && (
                                    <span title="Room messages muted" className="text-rose-400 shrink-0">
                                      <BellOff className="w-3 h-3" />
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1 font-mono text-xs text-[var(--text-dim)] mt-0.5">
                                  <Users className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
                                  <span className="font-semibold text-[var(--text)]">{memberCount}</span>
                                  <span>/</span>
                                  <span>{room.max_capacity || 4}</span>
                                </div>
                              </div>
                            </div>

                            {/* Action on right */}
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => handleOpenRoomMenu(e, room, isHost, shortCode)}
                                className={`p-2 rounded-xl transition-colors duration-150 cursor-pointer flex items-center justify-center ${activeMenu?.roomId === room.id
                                    ? 'bg-fg/[0.15] text-[var(--text)] ring-1 ring-fg/20'
                                    : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                                  }`}
                                aria-label={`Room actions for ${room.name}`}
                                title="Room options"
                              >
                                <MoreVertical className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          {/* Desktop Row (>= sm) */}
                          <div className="hidden sm:flex items-center justify-between px-4 sm:px-6 min-h-[60px] py-2.5 w-full">
                            {/* Left: Index + Avatar + Title & Meta */}
                            <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
                              <span className="w-7 text-center font-mono text-xs text-[var(--text-dim)] font-semibold shrink-0">
                                {idx + 1}
                              </span>

                              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-[var(--surface-2)] border border-[var(--border)] flex-shrink-0 flex items-center justify-center font-mono font-bold text-xs text-[var(--accent)] bg-[var(--accent-soft)] shadow-md">
                                {initial}
                              </div>

                              <div className="min-w-0 flex flex-col justify-center">
                                <div className="flex items-center gap-2">
                                  <span className="font-sans font-bold text-sm sm:text-base text-[var(--text)] tracking-tight truncate">
                                    {room.name}
                                  </span>
                                  {mutedRoomIds.includes(room.id) && (
                                    <span title="Room messages muted" className="text-rose-400 shrink-0">
                                      <BellOff className="w-3.5 h-3.5" />
                                    </span>
                                  )}
                                  {room.is_private ? (
                                    <span className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-hud-mono font-bold px-1.5 py-0.5 rounded bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--border)] shrink-0">
                                      <Lock className="w-2.5 h-2.5" />
                                      <span className="hidden sm:inline">PROTECTED</span>
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-hud-mono font-bold px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 shrink-0">
                                      <Globe className="w-2.5 h-2.5" />
                                      <span className="hidden sm:inline">PUBLIC</span>
                                    </span>
                                  )}
                                </div>

                                {room.description && (
                                  <p className="text-[11px] text-[var(--text-dim)] line-clamp-1 mt-1 max-w-[200px] sm:max-w-xs md:max-w-md font-sans">
                                    {room.description}
                                  </p>
                                )}
                              </div>
                            </div>

                            {/* Right Columns: Members, Status, Time, Action */}
                            <div className="flex items-center gap-4 sm:gap-6 md:gap-8 shrink-0">
                              {/* Members */}
                              <div className="w-16 sm:w-24 flex items-center justify-center sm:justify-start gap-1.5 font-mono text-xs sm:text-sm text-[var(--text)]">
                                <Users className="w-3.5 h-3.5 text-neutral-500 hidden sm:inline shrink-0" />
                                <span>{memberCount}</span>
                                <span className="text-neutral-600">/</span>
                                <span className="text-neutral-500">{room.max_capacity || 4}</span>
                              </div>

                              {/* Status */}
                              <div className="w-16 sm:w-20 flex items-center justify-center gap-1.5 font-hud-mono text-[10px] sm:text-xs font-bold tracking-wider">
                                {memberCount > 0 ? (
                                  <>
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                                    <span className="text-emerald-400">LIVE</span>
                                  </>
                                ) : (
                                  <>
                                    <span className="w-1.5 h-1.5 rounded-full bg-neutral-600" />
                                    <span className="text-neutral-500">IDLE</span>
                                  </>
                                )}
                              </div>

                              {/* Action */}
                              <div className="w-16 sm:w-20 flex items-center justify-end">
                                <button
                                  type="button"
                                  onClick={(e) => handleOpenRoomMenu(e, room, isHost, shortCode)}
                                  className={`p-2 rounded-xl transition-colors duration-150 cursor-pointer flex items-center justify-center ${activeMenu?.roomId === room.id
                                      ? 'bg-fg/[0.15] text-[var(--text)] ring-1 ring-fg/20'
                                      : 'text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                                    }`}
                                  aria-label={`Room actions for ${room.name}`}
                                  title="Room options"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>



      {/* ══════════════════════════════════════════════════════════ */}
      {/* MODAL 1: DIRECT JOIN BY CODE                               */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && isJoinCodeModalOpen && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setIsJoinCodeModalOpen(false);
              setCodeLookupError('');
            }
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        >
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-sm p-6 shadow-card relative text-[var(--text)]">
            <button
              type="button"
              onClick={() => { setIsJoinCodeModalOpen(false); setCodeLookupError(''); }}
              className="absolute top-4 right-4 text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-fg/[0.06]"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <h2 className="font-hud font-bold text-lg text-[var(--text)] uppercase tracking-wider">
                ENTER ROOM CODE
              </h2>
              <p className="text-xs text-[var(--text-dim)] font-mono mt-1">
                Enter the 6-character room code shared by your squad (e.g. AC9324).
              </p>
            </div>

            <div className="h-px w-full bg-[var(--border)] my-4" />

            {codeLookupError && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-400 flex items-start gap-2 font-mono">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{codeLookupError}</span>
              </div>
            )}

            <form onSubmit={handleJoinByCode} className="space-y-4">
              <div className="space-y-1.5">
                <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                  ACCESS CODE
                </label>
                <input
                  type="text"
                  maxLength={12}
                  value={joinCodeInput}
                  onChange={(e) => setJoinCodeInput(e.target.value.toUpperCase())}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] font-mono tracking-widest text-base uppercase focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors placeholder:text-[var(--text-dim)] placeholder:font-sans placeholder:text-xs"
                  placeholder="e.g. AC9324"
                  autoFocus
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => { setIsJoinCodeModalOpen(false); setCodeLookupError(''); }}
                  className="px-3.5 py-2 text-xs font-hud-mono font-bold text-[var(--text-dim)] hover:text-[var(--text)] bg-fg/[0.04] border border-[var(--border)] rounded-lg transition-colors cursor-pointer uppercase tracking-wider"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={isJoining || !joinCodeInput.trim()}
                  className="px-5 py-2 text-xs font-hud-mono font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 hover:brightness-110 active:scale-95 uppercase tracking-wider shadow-sm"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                >
                  {isJoining ? 'LOCATING...' : 'JOIN ROOM'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* MODAL 2: CREATE GROUP                                      */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && isCreateModalOpen && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !isCreating) {
              setIsCreateModalOpen(false);
            }
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        >
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-md p-6 shadow-card relative text-[var(--text)]">
            <button
              type="button"
              onClick={() => setIsCreateModalOpen(false)}
              className="absolute top-4 right-4 text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-fg/[0.06]"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <h2 className="font-hud font-bold text-lg sm:text-xl text-[var(--text)] uppercase tracking-wider">
                CREATE FOCUS ROOM
              </h2>
              <p className="text-xs text-[var(--text-dim)] font-mono mt-1">
                Synchronized focus hall for shared telemetry and accountability.
              </p>
            </div>

            <div className="h-px w-full bg-[var(--border)] my-4" />

            <form onSubmit={handleCreateGroup} className="space-y-4">
              {/* Room Name */}
              <div className="space-y-1.5">
                <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                  ROOM NAME // DESIGNATION
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={createRoomData.name}
                  onChange={(e) => setCreateRoomData({ ...createRoomData, name: e.target.value })}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] placeholder:text-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-sm font-sans"
                  placeholder="e.g. Deep Work Chamber"
                  required
                  autoFocus
                />
              </div>

              {/* Room Description */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                    ROOM PURPOSE // DESCRIPTION
                  </label>
                  <span className="text-[10px] text-[var(--text-dim)] font-mono">
                    {createRoomData.description.length}/160
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={160}
                  value={createRoomData.description}
                  onChange={(e) => setCreateRoomData({ ...createRoomData, description: e.target.value })}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] placeholder:text-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-xs font-sans resize-none"
                  placeholder="Tell scholars what this room is for (e.g. Silent deep work, coding, exam prep...)"
                />
              </div>

              {/* Access Protocol Toggle */}
              <div className="space-y-1.5">
                <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                  ACCESS PROTOCOL
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsPrivateCreate(false);
                      setCreateRoomData(prev => ({ ...prev, password: '' }));
                    }}
                    className={`px-3 py-1.5 rounded-lg font-hud-mono text-[10px] font-bold tracking-wider uppercase transition-all flex items-center gap-1.5 border cursor-pointer ${!isPrivateCreate
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                        : 'bg-fg/[0.04] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                      }`}
                  >
                    <div className={`w-1.5 h-1.5 rounded-full ${!isPrivateCreate ? 'bg-emerald-400' : 'bg-neutral-500'}`} />
                    PUBLIC // OPEN
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPrivateCreate(true)}
                    className={`px-3 py-1.5 rounded-lg font-hud-mono text-[10px] font-bold tracking-wider uppercase transition-all flex items-center gap-1.5 border cursor-pointer ${isPrivateCreate
                        ? 'bg-[var(--accent-soft)] border-[var(--border)] text-[var(--accent)]'
                        : 'bg-fg/[0.04] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)] hover:bg-fg/[0.08]'
                      }`}
                  >
                    <div className={`w-1.5 h-1.5 rounded-full ${isPrivateCreate ? 'bg-[var(--accent)]' : 'bg-neutral-500'}`} />
                    RESTRICTED // PASSWORD
                  </button>
                </div>
              </div>

              {/* Password Input if Private */}
              {isPrivateCreate && (
                <div className="space-y-1.5 pt-0.5">
                  <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                    ACCESS KEY // PASSWORD
                  </label>
                  <input
                    type="text"
                    maxLength={30}
                    value={createRoomData.password}
                    onChange={(e) => setCreateRoomData({ ...createRoomData, password: e.target.value })}
                    className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] font-mono placeholder:text-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-sm"
                    placeholder="Enter authorization key..."
                    required={isPrivateCreate}
                    autoFocus
                  />
                </div>
              )}

              {/* Capacity */}
              <div className="space-y-1.5">
                <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                  CAPACITY // SCHOLARS
                </label>
                <select
                  value={createRoomData.max_capacity}
                  onChange={(e) =>
                    setCreateRoomData({ ...createRoomData, max_capacity: Number(e.target.value) })
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-[var(--text)] text-xs font-hud-mono uppercase tracking-wider focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 cursor-pointer"
                >
                  <option value={2} className="bg-[var(--surface)] text-[var(--text)]">2 Scholars // Duo Focus</option>
                  <option value={4} className="bg-[var(--surface)] text-[var(--text)]">4 Scholars // Strike Team</option>
                  <option value={10} className="bg-[var(--surface)] text-[var(--text)]">10 Scholars // Study Squad</option>
                  <option value={32} className="bg-[var(--surface)] text-[var(--text)]">32 Scholars // Max Chamber</option>
                </select>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-hud-mono font-bold text-[var(--text-dim)] hover:text-[var(--text)] bg-fg/[0.04] border border-[var(--border)] rounded-lg transition-colors cursor-pointer uppercase tracking-wider"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={isCreating || !createRoomData.name.trim() || (isPrivateCreate && !createRoomData.password.trim())}
                  className="px-5 py-2 text-xs font-hud-mono font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 hover:brightness-110 active:scale-95 uppercase tracking-wider shadow-sm"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                >
                  {isCreating ? 'INITIALIZING...' : 'LAUNCH ROOM'} <span className="font-sans text-[10px] opacity-70">⏎</span>
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* MODAL 3: JOIN PASSWORD (AUTHORIZATION)                     */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && selectedRoomToJoin && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !isJoining) {
              setSelectedRoomToJoin(null);
              setJoinPassword('');
            }
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        >
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-sm p-6 shadow-card relative text-[var(--text)]">
            <button
              type="button"
              onClick={() => {
                setSelectedRoomToJoin(null);
                setJoinPassword('');
              }}
              className="absolute top-4 right-4 text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-fg/[0.06]"
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <h2 className="font-hud font-bold text-lg text-[var(--text)] uppercase tracking-wider">
                AUTHORIZATION REQUIRED
              </h2>
              <p className="text-xs text-[var(--text-dim)] font-mono mt-1">
                "{selectedRoomToJoin.name}" requires an access key to enter.
              </p>
              {selectedRoomToJoin.description && (
                <div className="mt-2.5 p-2.5 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] text-xs text-[var(--text)]">
                  <span className="font-hud-mono text-[9px] font-bold text-[var(--accent)] uppercase tracking-wider block mb-0.5">ROOM PURPOSE</span>
                  <p className="font-sans leading-relaxed text-[var(--text-dim)]">{selectedRoomToJoin.description}</p>
                </div>
              )}
            </div>

            <div className="h-px w-full bg-[var(--border)] my-4" />

            {joinError && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-mono font-bold text-center animate-in fade-in">
                {joinError}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                joinRoom(selectedRoomToJoin.id, joinPassword);
              }}
              className="space-y-4"
            >
              <div className="space-y-1.5">
                <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                  ROOM PASSWORD
                </label>
                <input
                  type="password"
                  value={joinPassword}
                  onChange={(e) => setJoinPassword(e.target.value)}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] font-mono focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-sm"
                  placeholder="Enter access key..."
                  autoFocus
                  required
                />
              </div>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRoomToJoin(null);
                    setJoinPassword('');
                  }}
                  className="px-3.5 py-2 text-xs font-hud-mono font-bold text-[var(--text-dim)] hover:text-[var(--text)] bg-fg/[0.04] border border-[var(--border)] rounded-lg transition-colors cursor-pointer uppercase tracking-wider"
                >
                  CANCEL
                </button>
                <button
                  type="submit"
                  disabled={isJoining}
                  className="px-5 py-2 text-xs font-hud-mono font-bold rounded-lg transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 hover:brightness-110 active:scale-95 uppercase tracking-wider shadow-sm"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                >
                  {isJoining ? 'VERIFYING...' : 'UNLOCK & JOIN'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* MODAL 4: STANDALONE ACCESS ERROR                          */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && joinError && !selectedRoomToJoin && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setJoinError('');
            }
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        >
          <div className="bg-[var(--surface)] border border-red-500/30 rounded-2xl w-full max-w-sm p-6 shadow-card relative flex flex-col items-center text-center text-[var(--text)]">
            <button
              type="button"
              onClick={() => setJoinError('')}
              className="absolute top-4 right-4 text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-fg/[0.06]"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="w-10 h-10 rounded-full bg-red-500/10 border border-red-500/20 flex items-center justify-center mb-3 text-red-400">
              <AlertCircle className="w-5 h-5" />
            </div>
            <h2 className="font-hud font-bold text-lg text-[var(--text)] uppercase tracking-wider mb-1">
              ACCESS DENIED
            </h2>
            <p className="text-xs text-[var(--text-dim)] font-mono mb-6 leading-relaxed">
              {joinError}
            </p>
            <button
              type="button"
              onClick={() => setJoinError('')}
              className="w-full bg-fg/[0.05] hover:bg-fg/[0.1] border border-[var(--border)] text-[var(--text)] font-hud-mono font-bold text-xs uppercase tracking-wider py-2.5 rounded-lg transition-colors cursor-pointer"
            >
              DISMISS
            </button>
          </div>
        </div>,
        document.body
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* MODAL 5: DELETE / LEAVE GROUP                              */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && roomToDelete && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !isDeleting) {
              setRoomToDelete(null);
            }
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        >
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-sm p-6 shadow-card relative text-[var(--text)]">
            <button
              type="button"
              onClick={() => setRoomToDelete(null)}
              className="absolute top-4 right-4 text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-fg/[0.06]"
              disabled={isDeleting}
            >
              <X className="w-5 h-5" />
            </button>
            <h2 className="font-hud font-bold text-lg text-[var(--text)] uppercase tracking-wider mb-1">
              {roomToDelete.host_id === user?.id ? 'TERMINATE FOCUS ROOM?' : 'DISCONNECT FROM ROOM?'}
            </h2>
            <p className="text-xs text-[var(--text-dim)] font-mono mb-6 leading-relaxed">
              {roomToDelete.host_id === user?.id
                ? `Are you sure you want to delete "${roomToDelete.name}"? This operation cannot be undone and all active members will be disconnected.`
                : `Are you sure you want to leave "${roomToDelete.name}"? You can rejoin anytime from the explorer.`}
            </p>

            <div className="flex gap-2.5 pt-2 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setRoomToDelete(null)}
                disabled={isDeleting}
                className="flex-1 py-2 rounded-lg font-hud-mono text-xs font-bold tracking-wider uppercase text-[var(--text-dim)] bg-fg/[0.04] border border-[var(--border)] hover:bg-fg/[0.08] transition-colors disabled:opacity-50 cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={confirmDeleteRoom}
                disabled={isDeleting}
                className="flex-1 py-2 rounded-lg font-hud-mono text-xs font-bold tracking-wider uppercase text-rose-400 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 transition-colors disabled:opacity-50 cursor-pointer"
              >
                {isDeleting ? 'PROCESSING...' : roomToDelete.host_id === user?.id ? 'TERMINATE' : 'LEAVE'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* MODAL 6: ROOM SETTINGS (HOST ONLY)                         */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && editingRoom && createPortal(
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !isUpdatingRoom) {
              setEditingRoom(null);
            }
          }}
          className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in"
        >
          <div className="bg-[var(--surface)] border border-[var(--border)] rounded-2xl w-full max-w-md p-6 shadow-card relative max-h-[90vh] overflow-y-auto text-[var(--text)]">
            <button
              type="button"
              onClick={() => setEditingRoom(null)}
              className="absolute top-4 right-4 text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer p-1 rounded-lg hover:bg-fg/[0.06]"
              disabled={isUpdatingRoom}
            >
              <X className="w-5 h-5" />
            </button>

            <div>
              <h2 className="font-hud font-bold text-lg text-[var(--text)] uppercase tracking-wider">
                ROOM SETTINGS // CONTROLS
              </h2>
              <p className="text-xs text-[var(--text-dim)] font-mono mt-1">
                Host management for #{editingRoom.short_code || editingRoom.id.slice(0, 6).toUpperCase()}
              </p>
            </div>

            <div className="h-px w-full bg-[var(--border)] my-4" />

            {editRoomError && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-mono font-bold animate-in fade-in flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editRoomError}</span>
              </div>
            )}

            {rlsBlocked && (
              <div className="mb-4 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-200 text-xs space-y-3 animate-in fade-in font-mono">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-amber-300 text-sm">Supabase RLS Policy Required</p>
                    <p className="text-slate-300 mt-1 leading-relaxed text-xs">
                      PostgreSQL Row-Level Security is blocking updates because <code className="text-amber-300 bg-amber-500/20 px-1 py-0.5 rounded">public.study_rooms</code> lacks an <code className="text-amber-300 bg-amber-500/20 px-1 py-0.5 rounded">UPDATE</code> policy.
                    </p>
                  </div>
                </div>
                <div className="bg-[var(--surface-2)] p-3 rounded-lg border border-[var(--border)] text-[11px] text-[var(--text-dim)] overflow-x-auto select-all">
                  <pre>{ROOMS_RLS_SQL}</pre>
                </div>
                <div className="flex items-center gap-2 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={handleCopyRlsSql}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    {copiedRlsSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedRlsSql ? 'COPIED TO CLIPBOARD' : 'COPY SQL FIX'}
                  </button>
                </div>
              </div>
            )}

            <form onSubmit={handleSaveRoomSettings} className="space-y-4">
              {/* Room Name */}
              <div className="space-y-1.5">
                <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                  ROOM NAME
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={editRoomName}
                  onChange={(e) => setEditRoomName(e.target.value)}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] placeholder:text-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-sm font-sans"
                  placeholder="e.g. Deep Work Chamber"
                  required
                />
              </div>

              {/* Room Description */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                    ROOM PURPOSE // DESCRIPTION
                  </label>
                  <span className="text-[10px] text-[var(--text-dim)] font-mono">
                    {editDescription.length}/160
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={160}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl px-4 py-2.5 text-[var(--text)] placeholder:text-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-xs font-sans resize-none"
                  placeholder="Describe your focus topic, rules, or room goals..."
                />
              </div>

              {/* Password & Privacy */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                    PASSWORD & PRIVACY
                  </label>
                  <span className={`text-[10px] font-hud-mono font-bold px-2 py-0.5 rounded-full border ${editIsPrivate
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--border)]'
                      : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                    {editIsPrivate ? 'RESTRICTED' : 'PUBLIC'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditIsPrivate(false)}
                    className={`py-2 px-3 rounded-lg border font-hud-mono text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${!editIsPrivate
                        ? 'border-[var(--border)] shadow-sm'
                        : 'bg-fg/[0.04] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)]'
                      }`}
                    style={!editIsPrivate ? { backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' } : undefined}
                  >
                    Public (Open)
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditIsPrivate(true)}
                    className={`py-2 px-3 rounded-lg border font-hud-mono text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${editIsPrivate
                        ? 'border-[var(--border)] shadow-sm'
                        : 'bg-fg/[0.04] border border-[var(--border)] text-[var(--text-dim)] hover:text-[var(--text)]'
                      }`}
                    style={editIsPrivate ? { backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' } : undefined}
                  >
                    Private (Password)
                  </button>
                </div>

                {editIsPrivate ? (
                  <div className="space-y-1.5 pt-1">
                    <div className="relative flex items-center">
                      <input
                        type={showEditPassword ? 'text' : 'password'}
                        maxLength={30}
                        value={editPassword}
                        onChange={(e) => setEditPassword(e.target.value)}
                        placeholder="Enter room password..."
                        className="w-full bg-[var(--surface-2)] border border-[var(--border)] rounded-xl pl-4 pr-20 py-2.5 text-[var(--text)] placeholder:text-[var(--text-dim)] focus:outline-none focus:border-[var(--accent)]/50 focus:ring-1 focus:ring-[var(--accent)]/20 transition-colors text-sm font-mono"
                        required={editIsPrivate}
                      />
                      <div className="absolute right-2 flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setShowEditPassword(!showEditPassword)}
                          className="p-1 rounded text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer"
                          title={showEditPassword ? 'Hide password' : 'Show password'}
                        >
                          {showEditPassword ? <EyeOff className="w-4 h-4 text-[var(--accent)]" /> : <Eye className="w-4 h-4 text-[var(--text-dim)]" />}
                        </button>
                        <button
                          type="button"
                          disabled={!editPassword.trim()}
                          onClick={handleCopyEditPassword}
                          className="p-1 rounded text-[var(--text-dim)] hover:text-[var(--text)] transition-colors cursor-pointer disabled:opacity-30"
                          title="Copy password"
                        >
                          {copiedEditPassword ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-[var(--text-dim)] font-mono">
                    Anyone can enter this room without typing a password.
                  </p>
                )}
              </div>

              {/* Room Member Capacity */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <label className="font-hud-mono text-[10px] font-bold text-[var(--text-dim)] uppercase tracking-widest block">
                    MEMBER CAPACITY
                  </label>
                  <span className="text-xs font-mono font-bold text-[var(--accent)]">
                    {editingRoom.room_members?.[0]?.count || 1} / {editMaxCapacity}
                  </span>
                </div>

                <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--surface-2)] border border-[var(--border)] relative">
                  <div className="flex flex-col">
                    <span className="text-xs text-[var(--text-dim)] font-hud">Max Scholars</span>
                    <span className="text-[10px] font-mono text-[var(--text-faint)]">
                      Min {Math.max(2, editingRoom.room_members?.[0]?.count || 1)} • Max 32
                    </span>
                  </div>

                  <div className="relative" ref={capacityDropdownRef}>
                    <button
                      type="button"
                      onClick={() => {
                        hapticTick();
                        setIsCapacityDropdownOpen((prev) => !prev);
                      }}
                      className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-fg/[0.04] hover:bg-fg/[0.08] active:bg-fg/[0.12] border border-[var(--border)] text-[var(--text)] font-hud font-bold text-xs tracking-wider uppercase transition-all cursor-pointer shadow-sm select-none"
                      aria-haspopup="listbox"
                      aria-expanded={isCapacityDropdownOpen}
                      title="Select maximum room members"
                    >
                      <span className="text-[var(--accent)] font-mono text-sm font-extrabold">{editMaxCapacity}</span>
                      <span>Scholars</span>
                      <ChevronDown className={`w-3.5 h-3.5 text-[var(--text-dim)] transition-transform duration-200 ${isCapacityDropdownOpen ? 'rotate-180' : ''}`} />
                    </button>

                    {isCapacityDropdownOpen && (
                      <div
                        role="listbox"
                        className="absolute right-0 top-full mt-1.5 z-50 w-52 max-h-56 overflow-y-auto rounded-xl bg-[var(--surface)] border border-[var(--border)] p-1.5 shadow-2xl backdrop-blur-xl scrollbar-thin animate-in fade-in zoom-in-95 duration-150"
                      >
                        <div className="px-2 py-1 text-[9px] font-hud-mono font-bold text-[var(--text-dim)] uppercase tracking-widest border-b border-[var(--border)] mb-1 flex items-center justify-between">
                          <span>Choose Limit</span>
                          <span className="font-mono text-[var(--accent)]">{editMaxCapacity} / 32</span>
                        </div>
                        <div className="space-y-0.5">
                          {Array.from({ length: 31 }, (_, i) => i + 2).map((num) => {
                            const isSelected = editMaxCapacity === num;
                            const currentCount = editingRoom.room_members?.[0]?.count || 1;
                            const isDisabled = num < currentCount;

                            return (
                              <button
                                key={num}
                                ref={isSelected ? selectedCapacityItemRef : undefined}
                                type="button"
                                disabled={isDisabled}
                                onClick={() => {
                                  setEditMaxCapacity(num);
                                  setIsCapacityDropdownOpen(false);
                                  hapticTick();
                                }}
                                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-hud font-bold transition-all cursor-pointer select-none ${isSelected
                                    ? 'bg-[var(--accent)]/20 text-[var(--accent)] border border-[var(--accent)]/40'
                                    : isDisabled
                                      ? 'opacity-30 text-[var(--text-faint)] cursor-not-allowed'
                                      : 'text-[var(--text)] hover:bg-fg/[0.06]'
                                  }`}
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-xs font-bold">{num}</span>
                                  <span className="text-[10px] font-normal text-[var(--text-dim)]">Scholars</span>
                                </div>
                                {isSelected ? (
                                  <Check className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                                ) : isDisabled ? (
                                  <span className="text-[9px] font-mono text-[var(--text-faint)]">Enrolled</span>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Presets */}
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {[4, 8, 12, 20, 32].map((num) => {
                    const currentCount = editingRoom.room_members?.[0]?.count || 1;
                    const isDisabled = num < currentCount;
                    const isSelected = editMaxCapacity === num;
                    return (
                      <button
                        key={num}
                        type="button"
                        disabled={isDisabled}
                        onClick={() => setEditMaxCapacity(num)}
                        className={`px-2.5 py-1 rounded-lg font-hud-mono text-xs font-bold transition-all border cursor-pointer ${isSelected
                            ? 'border-[var(--border)] shadow-sm'
                            : isDisabled
                              ? 'opacity-30 bg-fg/[0.02] border-[var(--border)] text-[var(--text-faint)] cursor-not-allowed'
                              : 'bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text-dim)] border border-[var(--border)]'
                          }`}
                        style={isSelected ? { backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' } : undefined}
                      >
                        {num}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[var(--border)]">
                <button
                  type="submit"
                  disabled={isUpdatingRoom}
                  className="flex-1 py-2.5 px-4 rounded-lg text-slate-950 font-hud-mono font-bold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-contrast)' }}
                >
                  {isUpdatingRoom ? 'SAVING...' : 'SAVE SETTINGS'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const id = editingRoom.id;
                    setEditingRoom(null);
                    setActiveRoomInitialTab('settings');
                    setActiveRoomId(id);
                  }}
                  className="py-2.5 px-4 rounded-lg bg-fg/[0.04] hover:bg-fg/[0.08] text-[var(--text-dim)] hover:text-[var(--text)] border border-[var(--border)] font-hud-mono font-bold text-xs uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-1.5"
                  title="Open full controls inside room"
                >
                  <span>OPEN IN ROOM</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Danger Zone: Delete Room */}
              <div className="pt-3 mt-1 border-t border-[var(--border)]">
                <div className="flex items-center justify-between p-3 rounded-xl bg-red-500/5 border border-red-500/15">
                  <div className="flex flex-col pr-2">
                    <span className="text-xs font-hud-mono font-bold text-red-400 flex items-center gap-1.5 uppercase">
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Room
                    </span>
                    <span className="text-[11px] text-[var(--text-dim)] leading-tight mt-0.5 font-mono">
                      Permanently terminate this room and disconnect all scholars.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isUpdatingRoom}
                    onClick={() => {
                      const room = editingRoom;
                      setEditingRoom(null);
                      setRoomToDelete(room);
                    }}
                    className="shrink-0 px-3 py-1.5 rounded-lg text-xs font-hud-mono font-bold text-red-400 hover:text-white bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 transition-all cursor-pointer flex items-center gap-1.5 active:scale-95 uppercase"
                    title="Delete this study room"
                  >
                    <span>TERMINATE</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* ══════════════════════════════════════════════════════════ */}
      {/* 3-DOTS ROOM ACTIONS POPUP MENU                            */}
      {/* ══════════════════════════════════════════════════════════ */}
      {mounted && typeof document !== 'undefined' && activeMenu && createPortal(
        <div
          className="fixed inset-0 z-[9999] select-none"
          onClick={(e) => {
            e.stopPropagation();
            setActiveMenu(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              position: 'fixed',
              top: `${activeMenu.top}px`,
              right: `${activeMenu.right}px`,
            }}
            className="w-56 rounded-2xl bg-[var(--surface-2)]/95 backdrop-blur-xl border border-[var(--border)] p-1.5 shadow-2xl animate-in fade-in zoom-in-95 duration-150 text-[var(--text)] font-sans"
          >
            {/* Room Info Header */}
            <div className="px-3 py-2 border-b border-[var(--border)] mb-1">
              <p className="text-xs font-bold text-[var(--text)] truncate">{activeMenu.room.name}</p>
              <p className="text-[10px] font-mono text-[var(--text-dim)]">#{activeMenu.shortCode}</p>
            </div>

            <div className="space-y-0.5">
              {/* Mute / Unmute Room Messages */}
              <button
                type="button"
                onClick={() => handleToggleMuteRoom(activeMenu.room.id)}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium hover:bg-fg/[0.08] active:bg-fg/[0.12] transition-colors cursor-pointer text-left"
              >
                {mutedRoomIds.includes(activeMenu.room.id) ? (
                  <>
                    <Bell className="w-4 h-4 text-white shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-white">Unmute Messages</span>
                      <span className="text-[10px] text-[var(--text-dim)] truncate">Restore notifications</span>
                    </div>
                  </>
                ) : (
                  <>
                    <BellOff className="w-4 h-4 text-white shrink-0" />
                    <div className="flex flex-col min-w-0">
                      <span className="font-semibold text-[var(--text)]">Mute Messages</span>
                      <span className="text-[10px] text-[var(--text-dim)] truncate">Silence notifications</span>
                    </div>
                  </>
                )}
              </button>

              {/* Copy Room Code */}
              <button
                type="button"
                onClick={() => {
                  hapticTick();
                  navigator.clipboard?.writeText(activeMenu.shortCode);
                  toast.success(`Copied room code #${activeMenu.shortCode}`, {
                    style: {
                      background: 'var(--surface-2)',
                      color: 'var(--text)',
                      border: '1px solid var(--border)',
                      fontFamily: 'var(--font-hud-mono)',
                      fontSize: '12px',
                    },
                  });
                  setActiveMenu(null);
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium hover:bg-fg/[0.08] active:bg-fg/[0.12] transition-colors cursor-pointer text-left text-[var(--text)]"
              >
                <Copy className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
                <div className="flex flex-col min-w-0">
                  <span>Copy Room Code</span>
                  <span className="text-[10px] text-[var(--text-dim)] font-mono truncate">#{activeMenu.shortCode}</span>
                </div>
              </button>

              {/* Room Settings (Host only) */}
              {activeMenu.isHost && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTick();
                    const r = activeMenu.room;
                    setEditingRoom(r);
                    setEditRoomName(r.name || '');
                    setEditDescription(r.description || '');
                    setEditIsPrivate(Boolean(r.is_private));
                    setEditPassword(r.password || '');
                    setShowEditPassword(false);
                    setEditMaxCapacity(r.max_capacity || 4);
                    setEditRoomError('');
                    setActiveMenu(null);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium hover:bg-fg/[0.08] active:bg-fg/[0.12] transition-colors cursor-pointer text-left text-[var(--text)]"
                >
                  <Settings className="w-4 h-4 text-[var(--text-dim)] shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span>Room Settings</span>
                    <span className="text-[10px] text-[var(--text-dim)] truncate">Manage access & capacity</span>
                  </div>
                </button>
              )}

              {/* Leave Room (Non-host only) */}
              {!activeMenu.isHost && (
                <button
                  type="button"
                  onClick={() => {
                    hapticTick();
                    const r = activeMenu.room;
                    setActiveMenu(null);
                    setRoomToDelete(r);
                  }}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-xs font-medium text-rose-400 hover:bg-rose-500/10 active:bg-rose-500/15 transition-colors cursor-pointer text-left"
                >
                  <LogOut className="w-4 h-4 text-rose-400 shrink-0" />
                  <div className="flex flex-col min-w-0">
                    <span className="font-semibold">Leave Room</span>
                    <span className="text-[10px] text-rose-400/70 truncate">Exit this room</span>
                  </div>
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
