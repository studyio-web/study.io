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
  ChevronRight,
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
const EXPLORER_ROOMS_CACHE_KEY = 'studyio_explorer_rooms_cache';

const ROOM_TILE_PALETTE = [
  { text: '#E6C15A', bg: 'rgba(230, 193, 90, 0.14)', border: 'rgba(230, 193, 90, 0.28)', glow: 'rgba(230, 193, 90, 0.18)' }, // Gold
  { text: '#34D399', bg: 'rgba(52, 211, 153, 0.14)', border: 'rgba(52, 211, 153, 0.28)', glow: 'rgba(52, 211, 153, 0.16)' }, // Emerald
  { text: '#38BDF8', bg: 'rgba(56, 189, 248, 0.14)', border: 'rgba(56, 189, 248, 0.28)', glow: 'rgba(56, 189, 248, 0.16)' }, // Cyan
  { text: '#818CF8', bg: 'rgba(129, 140, 248, 0.14)', border: 'rgba(129, 140, 248, 0.28)', glow: 'rgba(129, 140, 248, 0.16)' }, // Indigo
  { text: '#A78BFA', bg: 'rgba(167, 139, 250, 0.14)', border: 'rgba(167, 139, 250, 0.28)', glow: 'rgba(167, 139, 250, 0.16)' }, // Violet
  { text: '#FB7185', bg: 'rgba(251, 113, 133, 0.14)', border: 'rgba(251, 113, 133, 0.28)', glow: 'rgba(251, 113, 133, 0.16)' }, // Rose
  { text: '#FBBF24', bg: 'rgba(251, 191, 36, 0.14)', border: 'rgba(251, 191, 36, 0.28)', glow: 'rgba(251, 191, 36, 0.16)' }, // Amber
];

function getRoomTileStyle(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return ROOM_TILE_PALETTE[Math.abs(hash) % ROOM_TILE_PALETTE.length];
}

function loadCachedExplorerRooms(): any[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(EXPLORER_ROOMS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCachedExplorerRooms(rooms: any[]): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(EXPLORER_ROOMS_CACHE_KEY, JSON.stringify(rooms));
  } catch { }
}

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
  const [explorerRooms, setExplorerRooms] = useState<any[]>(() => loadCachedExplorerRooms());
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
          saveCachedExplorerRooms(data);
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

  // Initial fetch on user change, and fast background sync when switching to Rooms tab or coming back online
  useEffect(() => {
    if (!user?.id) return;
    fetchMyGroups(false);
    if (isActiveTab && isExploreViewRef.current) {
      fetchExplorerRooms(false);
    }
    const handleAfterPush = () => {
      void refreshAll(true);
    };
    window.addEventListener('studyio:sync-pull-after-push', handleAfterPush);
    return () => window.removeEventListener('studyio:sync-pull-after-push', handleAfterPush);
  }, [user?.id, isActiveTab, fetchMyGroups, fetchExplorerRooms, refreshAll]);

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

      let { data: sessData } = await supabase.auth.getSession();
      if (!sessData?.session?.access_token) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        if (refreshed?.data?.session) {
          sessData = refreshed.data;
        }
      }

      const activeSessionUserId = sessData?.session?.user?.id;
      if (!activeSessionUserId) {
        setJoinError('Your login session expired. Please sign out and sign in again.');
        setIsJoining(false);
        return;
      }

      let { error } = await supabase.from('room_members').insert([
        {
          room_id: roomId,
          user_id: activeSessionUserId,
        },
      ]);

      // Retry once after refreshing session if JWT was stale and hit RLS
      if (error && (error.code === '42501' || error.message?.toLowerCase().includes('row-level security'))) {
        const refreshed = await supabase.auth.refreshSession().catch(() => null);
        const retryUid = refreshed?.data?.session?.user?.id || activeSessionUserId;
        if (refreshed?.data?.session?.access_token) {
          const retryRes = await supabase.from('room_members').insert([
            {
              room_id: roomId,
              user_id: retryUid,
            },
          ]);
          error = retryRes.error;
        }
      }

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

  // Only show rooms the user has NOT already joined or hosted in Explore Rooms
  const unjoinedExplorerRooms = explorerRooms.filter(
    (room) => !myGroups.some((g) => g.id === room.id) && room.host_id !== user?.id
  );

  // Filtered explorer rooms based on search query and privacy filter
  const filteredExplorerRooms = unjoinedExplorerRooms.filter((room) => {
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
    <div className="w-full h-full flex-1 min-h-0 overflow-y-auto bg-[#0A0A0B] px-6 md:px-8 pt-8 md:pt-9 pb-28 md:pb-28 text-white relative">
      {/* Soft gold radial glow behind page header */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 w-[min(780px,100%)] h-[220px] opacity-60"
        style={{
          background: 'radial-gradient(ellipse 65% 60% at 50% 0%, rgba(230, 193, 90, 0.14), transparent 72%)',
        }}
      />

      <div className="w-full max-w-[960px] mx-auto flex flex-col gap-6 relative z-10">
        {isExploreView ? (
          /* ══════════════════════════════════════════════════════════ */
          /* EXPLORE ROOMS SCREEN                                       */
          /* ══════════════════════════════════════════════════════════ */
          <>
            {/* Back row above title */}
            <div className="flex flex-col gap-4">
              <div>
                <button
                  type="button"
                  onClick={() => setIsExploreView(false)}
                  aria-label="Back to rooms"
                  className="inline-flex items-center gap-1.5 h-11 px-3 -ml-3 rounded-xl text-[14px] font-medium text-white/70 hover:text-white hover:bg-white/[0.05] active:scale-[0.98] transition-[background-color,color,transform] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span>Rooms</span>
                </button>
              </div>

              {/* Title + Desktop Actions */}
              <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center justify-between gap-3">
                    <h1 className="font-hud text-[34px] sm:text-[48px] lg:text-[52px] font-bold leading-[1.08] tracking-tight text-white">
                      Explore Rooms
                    </h1>
                    <button
                      type="button"
                      onClick={() => refreshAll(true)}
                      disabled={isLoadingExplorer}
                      className="md:hidden w-11 h-11 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-white/70 hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 disabled:opacity-50 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                      title="Refresh rooms"
                      aria-label="Refresh rooms"
                    >
                      <RotateCw className={`w-4 h-4 ${isLoadingExplorer ? 'animate-spin text-[#E6C15A]' : ''}`} />
                    </button>
                  </div>
                  <p className="text-[15px] md:text-[17px] text-white/65 mt-2 leading-relaxed">
                    Discover available focus halls to join, or launch a new room.
                  </p>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => refreshAll(true)}
                    disabled={isLoadingExplorer}
                    className="hidden md:flex w-11 h-11 rounded-[14px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-white/70 hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 disabled:opacity-50 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                    title="Refresh rooms"
                    aria-label="Refresh rooms"
                  >
                    <RotateCw className={`w-4 h-4 ${isLoadingExplorer ? 'animate-spin text-[#E6C15A]' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsPrivateCreate(false);
                      setCreateRoomData({ name: '', description: '', password: '', max_capacity: 4 });
                      setIsCreateModalOpen(true);
                    }}
                    className="w-auto h-11 md:h-10 px-5 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] text-[14px] font-medium font-sans tracking-normal normal-case inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 active:bg-[#E8C46A]/10 active:border-[#E8C46A]/80 transition-[background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                    title="Create room"
                  >
                    <Plus className="w-4 h-4 text-[#E8C46A] shrink-0" strokeWidth={2} />
                    <span>Create room</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Loading Shimmer Rows */}
            {isLoadingExplorer && explorerRooms.length === 0 ? (
              <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
                {[0, 1, 2, 3, 4].map((idx) => (
                  <div key={idx} className="py-4 flex items-center justify-between gap-4 animate-pulse motion-reduce:animate-none">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-[14px] bg-white/[0.06] shrink-0" />
                      <div className="space-y-2 flex-1 max-w-[240px]">
                        <div className="h-4 w-3/4 rounded bg-white/[0.07]" />
                        <div className="h-3.5 w-1/2 rounded bg-white/[0.05]" />
                      </div>
                    </div>
                    <div className="w-16 h-10 rounded-[12px] bg-white/[0.06] shrink-0" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-6">
                {/* Search Pill + Filter Chips */}
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5">
                  <div className="flex-1 lg:max-w-[420px] h-12 px-4 rounded-full bg-white/[0.04] border border-white/[0.1] focus-within:border-[#E6C15A]/60 focus-within:bg-white/[0.06] transition-colors duration-150 flex items-center gap-3">
                    <Search className="w-4 h-4 text-white/50 shrink-0" aria-hidden="true" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by name or 6-digit code"
                      aria-label="Search by name or 6-digit code"
                      className="w-full bg-transparent text-[15px] text-white placeholder:text-white/45 focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        className="w-9 h-9 -mr-2 rounded-full text-white/55 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 lg:pb-0">
                    {(['all', 'public', 'private'] as const).map((ft) => {
                      const count =
                        ft === 'all'
                          ? unjoinedExplorerRooms.length
                          : ft === 'public'
                            ? unjoinedExplorerRooms.filter((r) => !r.is_private).length
                            : unjoinedExplorerRooms.filter((r) => r.is_private).length;
                      const label = ft === 'all' ? 'All' : ft === 'public' ? 'Public' : 'Protected';
                      const isSelected = filterType === ft;
                      return (
                        <button
                          key={ft}
                          type="button"
                          onClick={() => setFilterType(ft)}
                          className={`h-9 px-4 rounded-full text-[13px] font-medium shrink-0 inline-flex items-center gap-2 transition-[background-color,color,border-color,transform] duration-250 motion-reduce:transition-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] ${
                            isSelected
                              ? 'bg-white/[0.12] border border-white/[0.24] text-white font-semibold'
                              : 'bg-white/[0.04] border border-white/[0.1] text-white/70 hover:text-white hover:bg-white/[0.08]'
                          }`}
                        >
                          <span>{label}</span>
                          <span className={`font-mono text-[12px] ${isSelected ? 'text-white/80' : 'text-white/50'}`}>
                            {count}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* No Matching Rooms State */}
                {filteredExplorerRooms.length === 0 ? (
                  <div className="py-16 md:py-20 flex flex-col items-center justify-center text-center">
                    <svg
                      className="w-16 h-16 text-[#E6C15A]/75 mb-4"
                      viewBox="0 0 64 64"
                      fill="none"
                      aria-hidden="true"
                    >
                      <circle cx="28" cy="28" r="16" stroke="currentColor" strokeWidth="1.75" />
                      <path d="M40 40L52 52" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
                      <circle cx="28" cy="28" r="4" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.6" />
                    </svg>
                    <h2 className="font-hud text-[22px] md:text-[26px] font-bold text-white">
                      No rooms match
                    </h2>
                    <p className="text-[15px] text-white/65 max-w-sm mt-2 leading-relaxed">
                      {searchQuery
                        ? `No active rooms match "${searchQuery}". Try another name or 6-digit code.`
                        : 'No active focus rooms are open in this filter right now.'}
                    </p>
                    <div className="mt-6 flex items-center gap-3">
                      {searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="h-11 px-5 rounded-[14px] bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.1] text-[14px] font-medium text-white cursor-pointer transition-colors"
                        >
                          Clear search
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsPrivateCreate(false);
                          setCreateRoomData({ name: '', description: '', password: '', max_capacity: 4 });
                          setIsCreateModalOpen(true);
                        }}
                        className="h-11 md:h-10 px-5 rounded-[12px] bg-white/[0.05] hover:bg-white/[0.09] border border-white/[0.14] text-white text-[14px] font-medium flex items-center gap-2 cursor-pointer transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A]"
                      >
                        <Plus className="w-4 h-4 shrink-0" strokeWidth={2} />
                        <span>Create room</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="border-t border-white/[0.08]">
                    {filteredExplorerRooms.map((room, idx) => {
                      const isMember = myGroups.some((g) => g.id === room.id) || room.host_id === user?.id;
                      const isHost = room.host_id === user?.id;
                      const shortCode = room.short_code || room.id.slice(0, 6).toUpperCase();
                      const memberCount = room.room_members?.[0]?.count || 1;
                      const maxCapacity = room.max_capacity || 4;
                      const isFull = memberCount >= maxCapacity;
                      const initial = (room.name || 'R').trim().charAt(0).toUpperCase();
                      const tile = getRoomTileStyle(room.name || 'Room');
                      const staggerDelay = idx < 10 ? `${idx * 30}ms` : '0ms';

                      return (
                        <div
                          key={room.id}
                          onPointerDown={() => prefetchRoomsMembers([room])}
                          style={{ animationDelay: staggerDelay }}
                          className="group animate-room-row-in border-b border-white/[0.08] min-h-[76px] py-3.5 px-2 -mx-2 rounded-xl hover:bg-white/[0.04] transition-colors duration-150 flex items-center justify-between gap-3.5"
                        >
                          {/* Avatar + Name + Meta */}
                          <div className="flex items-center gap-3.5 min-w-0 flex-1">
                            <div
                              className="w-12 h-12 rounded-[14px] shrink-0 flex items-center justify-center font-hud font-bold text-lg select-none"
                              style={{
                                color: tile.text,
                                backgroundColor: tile.bg,
                                border: `1px solid ${tile.border}`,
                                boxShadow: `inset 0 0 18px ${tile.glow}`,
                              }}
                              aria-hidden="true"
                            >
                              {initial}
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[17px] font-semibold text-white truncate leading-snug">
                                  {room.name}
                                </span>
                                {mutedRoomIds.includes(room.id) && (
                                  <span title="Room messages muted" className="text-rose-400 shrink-0">
                                    <BellOff className="w-3.5 h-3.5" />
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 mt-1 text-[13px] text-white/65">
                                <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-white/75">
                                  <Users className="w-3.5 h-3.5 text-white/50 shrink-0" aria-hidden="true" />
                                  <span>{memberCount} / {maxCapacity}</span>
                                </span>

                                {room.is_private && (
                                  <span className="inline-flex items-center gap-1 text-[12px] uppercase tracking-[0.06em] font-medium text-[#E6C15A] bg-[#E6C15A]/10 border border-[#E6C15A]/20 px-2 py-0.5 rounded-full">
                                    <Lock className="w-3 h-3" aria-hidden="true" />
                                    <span>Protected</span>
                                  </span>
                                )}

                                <button
                                  type="button"
                                  onClick={(e) => handleCopyCode(shortCode, room.id, e)}
                                  className="hidden sm:inline-flex items-center gap-1 text-[12px] font-mono text-white/50 hover:text-white transition-colors cursor-pointer"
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
                            </div>
                          </div>

                          {/* Trailing Action */}
                          <div className="flex items-center gap-1.5 shrink-0">
                            {isMember ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setActiveRoomId(room.id)}
                                  aria-label={`Open ${room.name}, ${memberCount} of ${maxCapacity} members${room.is_private ? ', protected' : ''}`}
                                  className="h-10 px-3.5 rounded-[12px] bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-[14px] font-medium text-white cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                                >
                                  Open
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => handleOpenRoomMenu(e, room, isHost, shortCode)}
                                  className="w-11 h-11 rounded-xl text-white/55 hover:text-white hover:bg-white/[0.08] flex items-center justify-center cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                                  aria-label={`Room actions for ${room.name}`}
                                  title="Room options"
                                >
                                  <MoreVertical className="w-4 h-4" />
                                </button>
                              </>
                            ) : isFull ? (
                              <button
                                type="button"
                                disabled
                                aria-disabled="true"
                                aria-label={`${room.name} is full, ${memberCount} of ${maxCapacity} members${room.is_private ? ', protected' : ''}`}
                                className="h-[34px] min-w-[68px] px-4 rounded-full bg-white/[0.04] border border-white/[0.08] text-[14px] font-medium text-white/40 cursor-not-allowed"
                              >
                                Full
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleJoinClick(room);
                                }}
                                aria-label={`Join ${room.name}, ${memberCount} of ${maxCapacity} members${room.is_private ? ', protected' : ''}`}
                                className="h-[34px] min-w-[68px] px-4 rounded-full bg-transparent border border-white/[0.14] text-white text-[14px] font-medium cursor-pointer hover:border-[#E8C46A] hover:text-[#E8C46A] active:border-[#E8C46A] active:text-[#E8C46A] transition-[border-color,color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                              >
                                Join
                              </button>
                            )}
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
          /* ROOMS SCREEN (JOINED & HOSTED)                             */
          /* ══════════════════════════════════════════════════════════ */
          <>
            {/* Header for Joined Rooms */}
            <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-3">
                  <h1 className="font-hud text-[34px] sm:text-[48px] lg:text-[54px] font-bold leading-[1.08] tracking-tight text-white">
                    Rooms
                  </h1>
                  <button
                    type="button"
                    onClick={() => refreshAll(true)}
                    disabled={isLoadingMyRooms}
                    className="md:hidden w-11 h-11 shrink-0 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-white/70 hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 disabled:opacity-50 flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                    title="Refresh rooms"
                    aria-label="Refresh rooms"
                  >
                    <RotateCw className={`w-4 h-4 ${isLoadingMyRooms ? 'animate-spin text-[#E6C15A]' : ''}`} />
                  </button>
                </div>
                <p className="text-[15px] md:text-[17px] text-white/65 mt-2 leading-relaxed">
                  Your joined and hosted focus rooms
                </p>
              </div>

              {myGroups.length > 0 && (
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => refreshAll(true)}
                    disabled={isLoadingMyRooms}
                    className="hidden md:flex w-11 h-11 rounded-[14px] bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.1] text-white/70 hover:text-white transition-colors duration-150 cursor-pointer active:scale-95 disabled:opacity-50 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A]"
                    title="Refresh rooms"
                    aria-label="Refresh rooms"
                  >
                    <RotateCw className={`w-4 h-4 ${isLoadingMyRooms ? 'animate-spin text-[#E6C15A]' : ''}`} />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      fetchExplorerRooms(explorerRooms.length === 0);
                      setIsExploreView(true);
                    }}
                    className="w-auto h-11 md:h-10 px-5 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] text-[14px] font-medium font-sans tracking-normal normal-case inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 active:bg-[#E8C46A]/10 active:border-[#E8C46A]/80 transition-[background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                    title="Explore rooms"
                  >
                    <Compass className="w-4 h-4 text-[#E8C46A] shrink-0" strokeWidth={2} />
                    <span>Explore rooms</span>
                  </button>
                </div>
              )}
            </div>

            {/* Loading Shimmer Rows */}
            {isLoadingMyRooms && myGroups.length === 0 ? (
              <div className="border-t border-white/[0.08] divide-y divide-white/[0.08]">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="py-4 flex items-center justify-between gap-4 animate-pulse motion-reduce:animate-none">
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-[14px] bg-white/[0.06] shrink-0" />
                      <div className="space-y-2 flex-1 max-w-[220px]">
                        <div className="h-4 w-3/4 rounded bg-white/[0.07]" />
                        <div className="h-3.5 w-1/2 rounded bg-white/[0.05]" />
                      </div>
                    </div>
                    <div className="w-6 h-6 rounded bg-white/[0.06] shrink-0" />
                  </div>
                ))}
              </div>
            ) : (
              <div>
                {myGroups.length === 0 ? (
                  /* Empty State (borderless, single Explore rooms CTA) */
                  <div className="py-14 md:py-20 flex flex-col items-center justify-center text-center relative">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-10 left-1/2 -translate-x-1/2 w-56 h-56 rounded-full opacity-70"
                      style={{
                        background: 'radial-gradient(circle, rgba(230, 193, 90, 0.16) 0%, transparent 70%)',
                      }}
                    />
                    <svg
                      className="w-24 h-24 text-[#E6C15A] relative z-10 mb-5"
                      viewBox="0 0 96 96"
                      fill="none"
                      aria-hidden="true"
                    >
                      {/* Study lamp / table */}
                      <path d="M48 22V38" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeOpacity="0.6" />
                      <path d="M40 22H56L53 15H43L40 22Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                      <ellipse cx="48" cy="54" rx="22" ry="9" stroke="currentColor" strokeWidth="1.5" strokeOpacity="0.85" />
                      {/* Two scholar avatar circles around the table */}
                      <circle cx="24" cy="48" r="8" stroke="currentColor" strokeWidth="1.5" fill="#0A0A0B" />
                      <circle cx="24" cy="46.5" r="2.5" stroke="currentColor" strokeWidth="1.25" />
                      <circle cx="72" cy="48" r="8" stroke="currentColor" strokeWidth="1.5" fill="#0A0A0B" />
                      <circle cx="72" cy="46.5" r="2.5" stroke="currentColor" strokeWidth="1.25" />
                      {/* Warm lamp glow arc */}
                      <path d="M36 44C40 40 56 40 60 44" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeOpacity="0.4" />
                    </svg>

                    <h2 className="font-hud text-[24px] md:text-[28px] font-bold text-white relative z-10">
                      No rooms yet
                    </h2>
                    <p className="text-[15px] md:text-[16px] text-white/65 max-w-sm mt-2 leading-relaxed relative z-10">
                      You haven&apos;t joined or hosted any focus rooms yet. Explore active rooms or create your own.
                    </p>
                    <div className="mt-7 w-auto relative z-10">
                      <button
                        type="button"
                        onClick={() => {
                          fetchExplorerRooms(explorerRooms.length === 0);
                          setIsExploreView(true);
                        }}
                        className="w-auto h-11 md:h-10 px-5 rounded-[12px] bg-white/[0.04] border border-[#E8C46A]/55 text-[#E8C46A] text-[14px] font-medium font-sans tracking-normal normal-case inline-flex items-center justify-center gap-2 cursor-pointer hover:bg-[#E8C46A]/10 hover:border-[#E8C46A]/80 active:bg-[#E8C46A]/10 active:border-[#E8C46A]/80 transition-[background-color,border-color] duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C46A] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0A0A0B]"
                      >
                        <Compass className="w-4 h-4 text-[#E8C46A] shrink-0" strokeWidth={2} />
                        <span>Explore rooms</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Borderless Hairline List */
                  <div className="border-t border-white/[0.08]">
                    {myGroups.map((room, idx) => {
                      const isHost = room.host_id === user?.id;
                      const shortCode = room.short_code || room.id.slice(0, 6).toUpperCase();
                      const memberCount = room.room_members?.[0]?.count || 1;
                      const maxCapacity = room.max_capacity || 4;
                      const initial = (room.name || 'R').trim().charAt(0).toUpperCase();
                      const tile = getRoomTileStyle(room.name || 'Room');
                      const staggerDelay = idx < 10 ? `${idx * 30}ms` : '0ms';
                      const statusText = isHost ? 'Host' : room.is_private ? 'Protected' : 'Public';

                      return (
                        <div
                          key={room.id}
                          onPointerDown={() => prefetchRoomsMembers([room])}
                          style={{ animationDelay: staggerDelay }}
                          className="group animate-room-row-in border-b border-white/[0.08] flex items-center justify-between gap-2 px-2 -mx-2 rounded-xl hover:bg-white/[0.04] active:bg-white/[0.06] transition-colors duration-150"
                        >
                          <button
                            type="button"
                            onClick={() => setActiveRoomId(room.id)}
                            aria-label={`Open ${room.name}, ${memberCount} of ${maxCapacity} members, ${statusText.toLowerCase()}`}
                            className="flex-1 min-w-0 min-h-[76px] md:min-h-[84px] py-3.5 flex items-center gap-3.5 text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] rounded-xl"
                          >
                            <div
                              className="w-12 h-12 rounded-[14px] shrink-0 flex items-center justify-center font-hud font-bold text-lg select-none"
                              style={{
                                color: tile.text,
                                backgroundColor: tile.bg,
                                border: `1px solid ${tile.border}`,
                                boxShadow: `inset 0 0 18px ${tile.glow}`,
                              }}
                              aria-hidden="true"
                            >
                              {initial}
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[17px] md:text-[18px] font-semibold text-white truncate leading-snug">
                                  {room.name}
                                </span>
                                {mutedRoomIds.includes(room.id) && (
                                  <span title="Room messages muted" className="text-rose-400 shrink-0">
                                    <BellOff className="w-3.5 h-3.5" />
                                  </span>
                                )}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[13px] text-white/65">
                                <span className="inline-flex items-center gap-1.5 font-mono text-[13px] text-white/75">
                                  <Users className="w-3.5 h-3.5 text-white/50 shrink-0" aria-hidden="true" />
                                  <span>{memberCount} / {maxCapacity}</span>
                                </span>

                                <span className="inline-flex items-center gap-1.5 text-[13px] text-white/70">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      isHost
                                        ? 'bg-[#E6C15A]'
                                        : room.is_private
                                          ? 'bg-amber-400'
                                          : 'bg-emerald-400'
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>{statusText}</span>
                                </span>

                                {room.description && (
                                  <span className="hidden sm:inline text-[13px] text-white/45 truncate max-w-[220px]">
                                    {room.description}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => handleOpenRoomMenu(e, room, isHost, shortCode)}
                              className={`w-11 h-11 rounded-xl transition-colors duration-150 cursor-pointer flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C15A] ${
                                activeMenu?.roomId === room.id
                                  ? 'bg-white/[0.14] text-white'
                                  : 'text-white/50 hover:text-white hover:bg-white/[0.08]'
                              }`}
                              aria-label={`Room actions for ${room.name}`}
                              title="Room options"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            <ChevronRight
                              className="w-4 h-4 text-white/35 group-hover:text-white/70 group-hover:translate-x-0.5 transition-[color,transform] duration-150 pointer-events-none mr-1"
                              aria-hidden="true"
                            />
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
