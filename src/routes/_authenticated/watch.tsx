import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Tv,
  Copy,
  Check,
  LogOut,
  Send,
  Mic,
  MicOff,
  Users,
  Play,
  Pause,
  Link2,
  AlertCircle,
  Square,
  Trash2,
  HardDrive,
  MessageCircle,
    RotateCcw,
  Info,
  Reply,
  X,
  Clock,
  Zap,
} from "lucide-react";

import { ReactionsProvider, ReactionBar } from "@/components/Reactions";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { signedUrls, formatTime } from "@/lib/media";

export const Route = createFileRoute("/_authenticated/watch")({
  component: WatchTogether,
});

interface Room {
  id: string;
  code: string;
  creator_id: string;
  video_url: string | null;
  is_playing: boolean;
  position_seconds: number;
  last_sync_at: string;
  created_at: string;
}

interface Member {
  id: string;
  room_id: string;
  user_id: string;
  joined_at: string;
  display_name?: string;
}

interface Message {
  id: string;
  room_id: string;
  sender_id: string;
  message: string;
  created_at: string;
  kind?: string | null;
  audio_path?: string | null;
  duration_seconds?: number | null;
}

function genCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function parseYouTubeId(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.hostname.includes("youtu.be")) return u.pathname.slice(1) || null;
    if (u.hostname.includes("youtube.com")) {
      if (u.pathname === "/watch") return u.searchParams.get("v");
      if (u.pathname.startsWith("/embed/")) return u.pathname.split("/")[2] || null;
      if (u.pathname.startsWith("/shorts/")) return u.pathname.split("/")[2] || null;
    }
    return null;
  } catch {
    return null;
  }
}

function parseDriveFileId(url: string): string | null {
  const m = url.match(/drive\.google\.com\/file\/d\/([^/?&#]+)/) ?? url.match(/[?&]id=([^&]+)/);
  return m?.[1] ?? null;
}

function drivePreviewUrl(fileId: string) {
  return `https://drive.google.com/file/d/${fileId}/preview`;
}

function WatchTogether() {
  const { user } = Route.useRouteContext();
  const [room, setRoom] = useState<Room | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
    // Saved watch history to resume where you left off
  const [lastWatched, setLastWatched] = useState<{ url: string; time: number; savedAt: string } | null>(null);

  useEffect(() => {
    try {
      const raw = localStorage.getItem("perfectspot_last_watch");
      if (raw) setLastWatched(JSON.parse(raw));
    } catch {
      /* noop */
    }
  }, []);

  // Auto-leave room when closing tab, locking phone, or navigating away
  useEffect(() => {
    if (!room) return;
    const handleUnload = () => {
      // Remove member immediately on close
      supabase
        .from("watch_room_members")
        .delete()
        .eq("room_id", room.id)
        .eq("user_id", user.id);
    };
    window.addEventListener("beforeunload", handleUnload);
    window.addEventListener("pagehide", handleUnload);
    return () => {
      window.removeEventListener("beforeunload", handleUnload);
      window.removeEventListener("pagehide", handleUnload);
    };
  }, [room, user.id]);
  
  const handleCreate = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      for (let i = 0; i < 5; i++) {
        const code = genCode();
        const { data, error: e } = await supabase
          .from("watch_rooms")
          .insert({ code, creator_id: user.id })
          .select()
          .single();
        if (!e && data) {
          await supabase.from("watch_room_members").upsert(
            { room_id: data.id, user_id: user.id },
            { onConflict: "room_id,user_id" },
          );
          setRoom(data as Room);
          return;
        }
        if (e && !e.message.toLowerCase().includes("duplicate")) throw e;
      }
      throw new Error("Could not generate a unique code, please try again.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create room.");
    } finally {
      setBusy(false);
    }
  }, [user.id]);

  const handleJoin = useCallback(async () => {
    const code = joinCode.trim().toUpperCase();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      const { data, error: e } = await supabase
        .from("watch_rooms")
        .select("*")
        .eq("code", code)
        .maybeSingle();
      if (e) throw e;
      if (!data) {
        setError("Invalid room code.");
        return;
      }
      await supabase.from("watch_room_members").upsert(
        { room_id: data.id, user_id: user.id },
        { onConflict: "room_id,user_id" },
      );
      setRoom(data as Room);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to join room.");
    } finally {
      setBusy(false);
    }
  }, [joinCode, user.id]);

  const handleLeave = useCallback(async () => {
    if (!room) return;
    try {
      await supabase
        .from("watch_room_members")
        .delete()
        .eq("room_id", room.id)
        .eq("user_id", user.id);

      const { data: remaining } = await supabase
        .from("watch_room_members")
        .select("id")
        .eq("room_id", room.id);

      if (!remaining || remaining.length === 0) {
        await supabase.from("watch_rooms").delete().eq("id", room.id);
      }

      setRoom(null);
      setJoinCode("");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to leave the room.";
      toast.error(msg);
    }
  }, [room, user.id]);
  const checkLiveRoom = useCallback(async () => {
    try {
      const cutoff = new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString();
      const { data: rooms } = await supabase
        .from("watch_rooms")
        .select("*, watch_room_members(id, user_id)")
        .gte("created_at", cutoff)
        .order("created_at", { ascending: false })
        .limit(5);

      if (rooms && rooms.length > 0) {
        const live = rooms.find((r) => r.watch_room_members && r.watch_room_members.length > 0) || rooms[0];
        setActiveRoom(live ? (live as unknown as Room) : null);
      } else {
        setActiveRoom(null);
      }
    } catch {
      setActiveRoom(null);
    }
  }, []);

  useEffect(() => {
    if (room) return;
    checkLiveRoom();

    const channel = supabase
      .channel("watch_lobby_sync")
      .on("postgres_changes", { event: "*", schema: "public", table: "watch_rooms" }, () => checkLiveRoom())
      .on("postgres_changes", { event: "*", schema: "public", table: "watch_room_members" }, () => checkLiveRoom())
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [room, checkLiveRoom]);

  const handleDirectJoin = useCallback(async (targetRoom: Room) => {
    setBusy(true);
    setError(null);
    try {
      await supabase.from("watch_room_members").upsert(
        { room_id: targetRoom.id, user_id: user.id },
        { onConflict: "room_id,user_id" },
      );
      setRoom(targetRoom);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to join live room.");
    } finally {
      setBusy(false);
    }
  }, [user.id]);
    const handleResume = useCallback(async () => {
    if (!lastWatched) return;
    setBusy(true);
    try {
      for (let i = 0; i < 5; i++) {
        const code = genCode();
        const { data, error: e } = await supabase
          .from("watch_rooms")
          .insert({
            code,
            creator_id: user.id,
            video_url: lastWatched.url,
            position_seconds: lastWatched.time,
          })
          .select()
          .single();
        if (!e && data) {
          await supabase.from("watch_room_members").upsert(
            { room_id: data.id, user_id: user.id },
            { onConflict: "room_id,user_id" },
          );
          setRoom(data as Room);
          return;
        }
      }
    } finally {
      setBusy(false);
    }
  }, [lastWatched, user.id]);
  
  if (room) return <RoomView room={room} onLeave={handleLeave} setRoom={setRoom} />;

  return (
    <div className="space-y-6">
      <header className="space-y-1">
        <div className="flex items-center gap-2 text-primary">
          <Tv className="h-5 w-5" />
          <h1 className="font-serif text-2xl font-semibold">Watch Together</h1>
        </div>
        <p className="text-sm text-muted-foreground">Create a private room or join one with a code.</p>
      </header>

      {error && (
        <div className="flex items-start gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
            {/* Resume Previous Movie / Video Banner */}
      {lastWatched && (
        <section className="animate-fade-up rounded-2xl border border-primary/30 bg-primary/10 p-3.5 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Tv className="h-4 w-4 text-primary" />
              <div className="text-xs">
                <span className="font-semibold text-foreground">Resume last video?</span>{" "}
                <span className="text-muted-foreground">Saved at {formatTime(lastWatched.time)}</span>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                className="btn-romantic h-7 rounded-full px-3 text-xs"
                onClick={handleResume}
              >
                Start Room & Resume
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 rounded-full px-2 text-xs text-muted-foreground"
                onClick={() => {
                  localStorage.removeItem("perfectspot_last_watch");
                  setLastWatched(null);
                }}
              >
                Dismiss
              </Button>
            </div>
          </div>
        </section>
      )}
      
      {activeRoom && (
        <section
          className="rounded-3xl border border-emerald-500/40 bg-emerald-950/20 p-5 backdrop-blur-md animate-in fade-in duration-300"
          style={{ boxShadow: "0 0 25px -5px rgba(16, 185, 129, 0.2)" }}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                </span>
                <span className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
                  Live Room Active
                </span>
              </div>
              <p className="text-sm font-medium text-foreground">
                Your partner has an open room!
              </p>
              <p className="text-xs font-mono text-muted-foreground">
                Code: {activeRoom.code}
              </p>
            </div>
            <Button
              onClick={() => handleDirectJoin(activeRoom)}
              disabled={busy}
              className="rounded-full bg-emerald-600 px-5 font-semibold text-white shadow-md hover:bg-emerald-500"
            >
              Join Room
            </Button>
          </div>
        </section>
      )}
      
      <section
        className="rounded-3xl border border-border/50 p-5"
        style={{ background: "var(--gradient-primary)", color: "var(--primary-foreground)" }}
      >
        <h2 className="font-serif text-lg font-semibold">Create a room</h2>
        <p className="mt-1 text-xs opacity-90">You'll get a shareable code to invite your partner.</p>
        <Button
          onClick={handleCreate}
          disabled={busy}
          className="mt-4 w-full rounded-full bg-background/95 text-foreground hover:bg-background"
        >
          Create Room
        </Button>
      </section>

      <section
        className="rounded-3xl border border-border/50 bg-card p-5"
        style={{ boxShadow: "var(--shadow-card)" }}
      >
        <h2 className="font-serif text-lg font-semibold">Join a room</h2>
        <p className="mt-1 text-xs text-muted-foreground">Enter the code your partner shared with you.</p>
        <div className="mt-4 flex gap-2">
          <Input
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={8}
            className="rounded-full text-center font-mono tracking-widest"
          />
          <Button onClick={handleJoin} disabled={busy || !joinCode.trim()} className="rounded-full">
            Join
          </Button>
        </div>
      </section>
    </div>
  );
}

/* ---------------- Room View ---------------- */

function RoomView({
  room,
  onLeave,
  setRoom,
}: {
  room: Room;
  onLeave: () => void;
  setRoom: (r: Room) => void;
}) {
  const { user } = Route.useRouteContext();
  const [members, setMembers] = useState<Member[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [latestMessage, setLatestMessage] = useState<Message | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const overlayTimerRef = useRef<number | null>(null);

  // Load members + messages
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [{ data: mem }, { data: msgs }] = await Promise.all([
        supabase.from("watch_room_members").select("*").eq("room_id", room.id).order("joined_at"),
        supabase.from("watch_messages").select("*").eq("room_id", room.id).order("created_at"),
      ]);
      if (cancelled) return;
      if (mem) {
        const ids = Array.from(new Set((mem as Member[]).map((m) => m.user_id)));
        const { data: profs } = await supabase.from("profiles").select("id,display_name").in("id", ids);
        const map = new Map((profs ?? []).map((p) => [p.id as string, p.display_name as string]));
        setMembers((mem as Member[]).map((m) => ({ ...m, display_name: map.get(m.user_id) ?? "Partner" })));
      }
      if (msgs) setMessages(msgs as Message[]);
    })();
    return () => {
      cancelled = true;
    };
  }, [room.id]);

  // Realtime updates
  useEffect(() => {
    const channel = supabase
      .channel(`watch-room-${room.id}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "watch_rooms", filter: `id=eq.${room.id}` },
        (payload) => setRoom(payload.new as Room),
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "watch_rooms", filter: `id=eq.${room.id}` },
        () => {
          setNotice("This room was closed by the creator.");
          if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
          noticeTimerRef.current = window.setTimeout(() => onLeave(), 1500);
        },
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "watch_room_members", filter: `room_id=eq.${room.id}` },
        async () => {
          const { data: mem } = await supabase
            .from("watch_room_members")
            .select("*")
            .eq("room_id", room.id)
            .order("joined_at");
          if (!mem) return;
          const ids = Array.from(new Set((mem as Member[]).map((m) => m.user_id)));
          const { data: profs } = await supabase.from("profiles").select("id,display_name").in("id", ids);
          const map = new Map((profs ?? []).map((p) => [p.id as string, p.display_name as string]));
          setMembers((mem as Member[]).map((m) => ({ ...m, display_name: map.get(m.user_id) ?? "Partner" })));
        },
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "watch_messages", filter: `room_id=eq.${room.id}` },
        (payload) => {
          const incoming = payload.new as Message;
          setMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
          // Pop up floating overlay on top of the video
          setLatestMessage(incoming);
          if (overlayTimerRef.current) window.clearTimeout(overlayTimerRef.current);
          overlayTimerRef.current = window.setTimeout(() => setLatestMessage(null), 5000);
        },
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "watch_messages" },
        (payload) => {
          const removed = payload.old as { id?: string };
          if (!removed?.id) return;
          setMessages((prev) => prev.filter((m) => m.id !== removed.id));
        },
      )
      .subscribe();

    return () => {
      if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      if (overlayTimerRef.current) window.clearTimeout(overlayTimerRef.current);
      supabase.removeChannel(channel);
    };
  }, [room.id, onLeave, setRoom]);

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error("Could not copy code");
    }
  };

  const shareCode = async () => {
    const text = `Join my Watch Together room with code: ${room.code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "Watch Together", text });
      } catch {
        /* user cancelled */
      }
    } else {
      await navigator.clipboard.writeText(text);
      toast.success("Invite copied to clipboard");
    }
  };

  const nameMap = useMemo(() => {
    const m = new Map<string, string>();
    members.forEach((mem) => mem.display_name && m.set(mem.user_id, mem.display_name));
    return m;
  }, [members]);

    return (
    <div className="space-y-4 pb-32">
      {notice && (
      
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {notice}
        </div>
      )}

      {/* Room Header */}
      <div className="rounded-3xl border border-border/50 bg-card p-4" style={{ boxShadow: "var(--shadow-card)" }}>
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Room code</div>
            <div className="font-mono text-2xl font-semibold tracking-widest text-primary">{room.code}</div>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={copyCode} className="rounded-full">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </Button>
            <Button variant="outline" size="sm" onClick={shareCode} className="rounded-full">
              Share
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-destructive hover:text-destructive"
                  aria-label="Leave room"
                >
                  <LogOut className="h-4 w-4" />
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Leave Room?</AlertDialogTitle>
                  <AlertDialogDescription>You will disconnect from the room.</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={onLeave}>Leave</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <div className="flex items-center gap-1.5">
            <Users className="h-3.5 w-3.5 text-primary" />
            <span>{members.map((m) => m.display_name).join(", ")}</span>
          </div>
          <span className="text-border/60">•</span>
          <span className="flex items-center gap-1 font-medium">
            {members.length >= 2 ? (
              <span className="flex items-center gap-1 text-emerald-400">
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                Both connected
              </span>
            ) : (
              <span className="flex items-center gap-1 text-amber-400">
                <span className="inline-block h-2 w-2 rounded-full bg-amber-400/80" />
                Waiting for partner...
              </span>
            )}
          </span>
        </div>
      </div>
          {/* Pinned / Sticky Video with Live Floating Chat Overlay */}
      <div className="watch-video-sticky sticky top-2 z-20">
        <VideoPanel
          room={room}
          setRoom={setRoom}
          userId={user.id}
          latestMessage={latestMessage}
          senderName={latestMessage ? nameMap.get(latestMessage.sender_id) ?? "Partner" : ""}
          isCurrentUser={latestMessage?.sender_id === user.id}
          membersCount={members.length}
        />
      </div>
        

      <VoicePanel roomId={room.id} userId={user.id} />

      <ChatPanel
        roomId={room.id}
        userId={user.id}
        messages={messages}
        members={members}
        setMessages={setMessages}
        onNewMessageSent={(msg) => {
          setLatestMessage(msg);
          if (overlayTimerRef.current) window.clearTimeout(overlayTimerRef.current);
          overlayTimerRef.current = window.setTimeout(() => setLatestMessage(null), 5000);
        }}
      />
    </div>
  );
}
            
/* ---------------- Video Panel with Low-Latency Sync & Drive ---------------- */

interface PlaybackEvent {
  action: "play" | "pause" | "seek" | "change_video";
  is_playing: boolean;
  position_seconds: number;
  last_sync_at: string;
  sender_id: string;
  video_url?: string | null;
}

function VideoPanel({
  room,
  setRoom,
  userId,
  latestMessage,
  senderName,
  isCurrentUser,
  membersCount,
}: {
  room: Room;
  setRoom: (r: Room) => void;
  userId: string;
  latestMessage: Message | null;
  senderName: string;
  isCurrentUser: boolean;
  membersCount: number;
}) {
  const [urlInput, setUrlInput] = useState(room.video_url ?? "");
  const [driveInput, setDriveInput] = useState("");
  const [driveDialogOpen, setDriveDialogOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytPlayerRef = useRef<YTPlayer | null>(null);
  const broadcastChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const [remoteAction, setRemoteAction] = useState<PlaybackEvent | null>(null);

  useEffect(() => {
    setUrlInput(room.video_url ?? "");
  }, [room.video_url]);

  const ytId = useMemo(() => (room.video_url ? parseYouTubeId(room.video_url) : null), [room.video_url]);
  const driveId = useMemo(
    () => (room.video_url && !ytId ? parseDriveFileId(room.video_url) : null),
    [room.video_url, ytId],
  );

  // Dedicated sub-50ms broadcast channel for instant playback coordination
  useEffect(() => {
    const ch = supabase.channel(`watch-playback-${room.id}`, {
      config: { broadcast: { self: false } },
    });

    ch.on("broadcast", { event: "playback_sync" }, ({ payload }) => {
      const event = payload as PlaybackEvent;
      if (!event || event.sender_id === userId) return;

      // Update room state locally without waiting for database roundtrip
      setRoom({
        ...room,
        is_playing: event.is_playing,
        position_seconds: event.position_seconds,
        last_sync_at: event.last_sync_at,
        video_url: event.video_url !== undefined ? event.video_url : room.video_url,
      });

      setRemoteAction(event);
    }).subscribe();

    broadcastChannelRef.current = ch;

    return () => {
      supabase.removeChannel(ch);
      broadcastChannelRef.current = null;
    };
  }, [room.id, userId, setRoom]);

  // Dual-dispatch: Send fast realtime broadcast to partner + persist state to database
  const executeSync = useCallback(
    async (
      action: "play" | "pause" | "seek" | "change_video",
      patch: { is_playing?: boolean; position_seconds?: number; video_url?: string | null },
    ) => {
      const now = new Date().toISOString();
      const updatedIsPlaying = patch.is_playing !== undefined ? patch.is_playing : room.is_playing;
      const updatedPos = patch.position_seconds !== undefined ? patch.position_seconds : room.position_seconds;
      const updatedUrl = patch.video_url !== undefined ? patch.video_url : room.video_url;

      // 1. Local state update
      setRoom({
        ...room,
        is_playing: updatedIsPlaying,
        position_seconds: updatedPos,
        last_sync_at: now,
        video_url: updatedUrl,
      });

      // 2. Broadcast immediately to partner (< 50ms)
      broadcastChannelRef.current?.send({
        type: "broadcast",
        event: "playback_sync",
        payload: {
          action,
          is_playing: updatedIsPlaying,
          position_seconds: updatedPos,
          last_sync_at: now,
          sender_id: userId,
          video_url: updatedUrl,
        } satisfies PlaybackEvent,
      });

      // 3. Persist to Supabase for late-joiners & reconnects
      await supabase
        .from("watch_rooms")
        .update({
          is_playing: updatedIsPlaying,
          position_seconds: updatedPos,
          last_sync_at: now,
          video_url: updatedUrl,
        })
        .eq("id", room.id);
    },
    [room, userId, setRoom],
  );

  // HTML5 Video synchronization (for direct .mp4 links)
  useEffect(() => {
    if (ytId || driveId) return;
    const v = videoRef.current;
    if (!v) return;

    const elapsed = room.is_playing ? Math.max(0, (Date.now() - new Date(room.last_sync_at).getTime()) / 1000) : 0;
    const target = room.position_seconds + elapsed;

    if (Math.abs(v.currentTime - target) > 1.5) {
      v.currentTime = target;
    }
    if (room.is_playing && v.paused) v.play().catch(() => {});
    if (!room.is_playing && !v.paused) v.pause();
  }, [room.is_playing, room.position_seconds, room.last_sync_at, ytId, driveId]);

  const setUrl = async () => {
    const url = urlInput.trim();
    if (!url) return;
    await executeSync("change_video", { video_url: url, position_seconds: 0, is_playing: false });
    toast.success("Loaded video on both devices");
  };

  const handleDriveLoad = async () => {
    const input = driveInput.trim();
    if (!input) return;
    const extracted = parseDriveFileId(input) ?? input;
    const fullUrl = `https://drive.google.com/file/d/${extracted}/preview`;
    await executeSync("change_video", { video_url: fullUrl, position_seconds: 0, is_playing: false });
    setDriveDialogOpen(false);
    setDriveInput("");
    toast.success("Loaded Drive video on both devices");
  };

  // Play / Pause toggle
  const togglePlay = () => {
    let current = room.position_seconds;
    if (ytId && ytPlayerRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && !isNaN(t) && t > 0) current = t;
      } catch {
        /* fallback */
      }
    } else if (videoRef.current) {
      current = videoRef.current.currentTime;
    }

    const nextPlay = !room.is_playing;
    executeSync(nextPlay ? "play" : "pause", { is_playing: nextPlay, position_seconds: current });
  };

  // Seeking helpers
  const seekRelative = (delta: number) => {
    let current = room.position_seconds;
    if (ytId && ytPlayerRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && !isNaN(t)) current = t;
      } catch {
        /* fallback */
      }
    } else if (videoRef.current) {
      current = videoRef.current.currentTime;
    }

    const next = Math.max(0, current + delta);
    if (ytId && ytPlayerRef.current) {
      ytPlayerRef.current.seekTo(next, true);
    } else if (videoRef.current) {
      videoRef.current.currentTime = next;
    }
    executeSync("seek", { position_seconds: next });
  };

  // Catch Up button: sync to furthest timestamp
  const catchUpToPartner = useCallback(async () => {
    const { data } = await supabase
      .from("watch_rooms")
      .select("position_seconds, is_playing, last_sync_at")
      .eq("id", room.id)
      .single();

    if (data) {
      const elapsed = data.is_playing ? Math.max(0, (Date.now() - new Date(data.last_sync_at).getTime()) / 1000) : 0;
      const target = data.position_seconds + elapsed;
      if (ytPlayerRef.current) ytPlayerRef.current.seekTo(target, true);
      if (videoRef.current) videoRef.current.currentTime = target;
      await executeSync("seek", { position_seconds: target, is_playing: data.is_playing });
      toast.success(`Synced to ${formatTime(target)}`);
    }
  }, [room.id, executeSync]);

  // Auto-save last watch to local storage
  useEffect(() => {
    if (room.video_url) {
      try {
        localStorage.setItem(
          "perfectspot_last_watch",
          JSON.stringify({
            url: room.video_url,
            time: room.position_seconds ?? 0,
            savedAt: new Date().toISOString(),
          }),
        );
      } catch {
        /* noop */
      }
    }
  }, [room.video_url, room.position_seconds]);

  return (
    <div
      className="relative rounded-3xl border border-border/50 bg-card/95 p-4 backdrop-blur-xl transition-all"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      {/* Source input bar with Drive button */}
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="flex min-w-[200px] flex-1 gap-2">
          <Input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Paste YouTube, Drive or .mp4 link"
            className="rounded-full text-xs sm:text-sm"
          />
          <Button onClick={setUrl} size="sm" className="shrink-0 rounded-full">
            <Link2 className="mr-1 h-3.5 w-3.5" /> Load
          </Button>
        </div>

        {/* Google Drive Option */}
        <Dialog open={driveDialogOpen} onOpenChange={setDriveDialogOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" className="rounded-full border-primary/40 text-primary">
              <HardDrive className="mr-1.5 h-3.5 w-3.5 text-primary" /> Google Drive
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-md rounded-3xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-serif text-lg">
                <HardDrive className="h-5 w-5 text-primary" /> Watch from Google Drive
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Paste any shared Google Drive video link to watch it together in sync.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2">
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 text-xs leading-relaxed text-muted-foreground">
                <p className="flex items-center gap-1.5 font-medium text-foreground">
                  <Info className="h-4 w-4 text-primary" /> How to share from Drive:
                </p>
                <ol className="mt-1.5 list-inside list-decimal space-y-1">
                  <li>Right click your video in Google Drive → <b>Share</b>.</li>
                  <li>Set General access to <b>"Anyone with the link can view"</b>.</li>
                  <li>Click <b>Copy link</b> and paste it below.</li>
                </ol>
              </div>

              <Input
                value={driveInput}
                onChange={(e) => setDriveInput(e.target.value)}
                placeholder="https://drive.google.com/file/d/.../view"
                className="rounded-full text-xs"
              />

              <Button onClick={handleDriveLoad} className="w-full rounded-full">
                Load Drive Video
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Video Container */}
      <div className="watch-video-frame relative aspect-video overflow-hidden rounded-2xl bg-black shadow-inner transition-[width,height] duration-200">
        {!room.video_url ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
            <Tv className="h-8 w-8 opacity-40 text-primary" />
            <span>Paste a YouTube link or tap <b>Google Drive</b> to start watching together.</span>
          </div>
        ) : ytId ? (
          <YouTubePlayer
            videoId={ytId}
            room={room}
            remoteAction={remoteAction}
            onPlayerReady={(player) => {
              ytPlayerRef.current = player;
            }}
            onLocalAction={(action, pos) => {
              executeSync(action, {
                is_playing: action === "play",
                position_seconds: pos,
              });
            }}
          />
        ) : driveId ? (
          <div className="relative h-full w-full overflow-hidden bg-black">
            <iframe
              src={drivePreviewUrl(driveId)}
              className="h-full w-full border-0"
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
            />
          </div>
        ) : (
          <video
            ref={videoRef}
            src={room.video_url}
            controls
            preload="metadata"
            playsInline
            className="h-full w-full object-contain"
            onPlay={() => executeSync("play", { is_playing: true, position_seconds: videoRef.current?.currentTime ?? 0 })}
            onPause={() => executeSync("pause", { is_playing: false, position_seconds: videoRef.current?.currentTime ?? 0 })}
            onSeeked={() => executeSync("seek", { position_seconds: videoRef.current?.currentTime ?? 0 })}
          />
        )}

        {/* Live Floating Chat Overlay on top of video */}
        {latestMessage && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-30 flex justify-center">
            <div
              className="animate-fade-up flex max-w-[90%] items-center gap-2 rounded-full border border-white/20 px-3.5 py-1.5 shadow-xl backdrop-blur-md"
              style={{
                background: isCurrentUser
                  ? "color-mix(in oklab, var(--primary) 85%, transparent)"
                  : "rgba(23, 19, 33, 0.85)",
                color: "#ffffff",
              }}
            >
              <MessageCircle className="h-3 w-3 shrink-0 opacity-70" />
              <span className="text-[10px] font-semibold opacity-90">{senderName}:</span>
              <span className="truncate text-xs">
                {latestMessage.kind === "voice" ? "🎤 Sent a voice note" : latestMessage.message}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* Synchronized Controls Bar */}
      {(ytId || driveId) && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => seekRelative(-60)}
            className="h-8 rounded-full px-2.5 text-xs"
            title="Back 1 minute"
          >
            -1m
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => seekRelative(-10)}
            className="h-8 rounded-full px-2.5 text-xs"
            title="Back 10 seconds"
          >
            -10s
          </Button>

          <Button
            size="sm"
            onClick={togglePlay}
            className="btn-romantic h-8 rounded-full px-4 text-xs font-medium"
          >
            {room.is_playing ? <Pause className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}
            {room.is_playing ? "Pause" : "Play Together"}
function VideoPanel({
  room,
  setRoom,
  userId,
  latestMessage,
  senderName,
  isCurrentUser,
  membersCount,
}: {
  room: Room;
  setRoom: (r: Room) => void;
  userId: string;
  latestMessage: Message | null;
  senderName: string;
  isCurrentUser: boolean;
  membersCount: number;
}) {
  const [urlInput, setUrlInput] = useState(room.video_url ?? "");
  const [driveInput, setDriveInput] = useState("");
  const [driveDialogOpen, setDriveDialogOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytPlayerRef = useRef<YTPlayer | null>(null);
  const broadcastChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const [remoteAction, setRemoteAction] = useState<PlaybackEvent | null>(null);

  // Google Drive Live Timestamp Sharing States
  const [myDriveTime, setMyDriveTime] = useState<number>(room.position_seconds || 0);
  const [myDrivePlaying, setMyDrivePlaying] = useState<boolean>(room.is_playing || false);
  const [partnerDriveState, setPartnerDriveState] = useState<{
    time: number;
    isPlaying: boolean;
    updatedAt: number;
  } | null>(null);
  const [setDriveTimeOpen, setSetDriveTimeOpen] = useState(false);
  const [manualDriveTimeInput, setManualDriveTimeInput] = useState("");

  useEffect(() => {
    setUrlInput(room.video_url ?? "");
  }, [room.video_url]);

  const ytId = useMemo(() => (room.video_url ? parseYouTubeId(room.video_url) : null), [room.video_url]);
  const driveId = useMemo(
    () => (room.video_url && !ytId ? parseDriveFileId(room.video_url) : null),
    [room.video_url, ytId],
  );

  // Dedicated sub-50ms broadcast channel for instant playback coordination & Drive live position sharing
  useEffect(() => {
    const ch = supabase.channel(`watch-playback-${room.id}`, {
      config: { broadcast: { self: false } },
    });

    ch.on("broadcast", { event: "playback_sync" }, ({ payload }) => {
      const event = payload as PlaybackEvent;
      if (!event || event.sender_id === userId) return;

      setRoom({
        ...room,
        is_playing: event.is_playing,
        position_seconds: event.position_seconds,
        last_sync_at: event.last_sync_at,
        video_url: event.video_url !== undefined ? event.video_url : room.video_url,
      });

      setRemoteAction(event);
    });
        // Google Drive Live Ping Listener (every 1-2s)
    ch.on("broadcast", { event: "drive_time_ping" }, ({ payload }) => {
      if (!payload || payload.sender_id === userId) return;
      setPartnerDriveState({
        time: payload.time,
        isPlaying: payload.is_playing,
        updatedAt: payload.updated_at,
      });
    });

    // Google Drive Action Communicator (play, pause, seek toasts)
    ch.on("broadcast", { event: "drive_action" }, ({ payload }) => {
      if (!payload || payload.sender_id === userId) return;
      const partner = senderName || "Partner";
      if (payload.action === "pause") {
        toast.info(`⏸ ${partner} paused at ${formatTime(payload.time)}`);
      } else if (payload.action === "play") {
        toast.info(`▶ ${partner} resumed at ${formatTime(payload.time)}`);
      } else if (payload.action === "seek") {
        toast.info(`⏩ ${partner} jumped to ${formatTime(payload.time)}`);
      }
    });

    ch.subscribe();
    broadcastChannelRef.current = ch;

    return () => {
      supabase.removeChannel(ch);
      broadcastChannelRef.current = null;
    };
  }, [room.id, userId, setRoom, senderName]);

  // Dual-dispatch: Send fast realtime broadcast to partner + persist state to database
  const executeSync = useCallback(
    async (
      action: "play" | "pause" | "seek" | "change_video",
      patch: { is_playing?: boolean; position_seconds?: number; video_url?: string | null },
    ) => {
      const now = new Date().toISOString();
      const updatedIsPlaying = patch.is_playing !== undefined ? patch.is_playing : room.is_playing;
      const updatedPos = patch.position_seconds !== undefined ? patch.position_seconds : room.position_seconds;
      const updatedUrl = patch.video_url !== undefined ? patch.video_url : room.video_url;

      setRoom({
        ...room,
        is_playing: updatedIsPlaying,
        position_seconds: updatedPos,
        last_sync_at: now,
        video_url: updatedUrl,
      });

      broadcastChannelRef.current?.send({
        type: "broadcast",
        event: "playback_sync",
        payload: {
          action,
          is_playing: updatedIsPlaying,
          position_seconds: updatedPos,
          last_sync_at: now,
          sender_id: userId,
          video_url: updatedUrl,
        } satisfies PlaybackEvent,
      });

      await supabase
        .from("watch_rooms")
        .update({
          is_playing: updatedIsPlaying,
          position_seconds: updatedPos,
          last_sync_at: now,
          video_url: updatedUrl,
        })
        .eq("id", room.id);
    },
    [room, userId, setRoom],
  );

  // Google Drive: local timer tick when playing
  useEffect(() => {
    if (!driveId || !myDrivePlaying) return;
    const interval = setInterval(() => {
      setMyDriveTime((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [driveId, myDrivePlaying]);

  // Google Drive: continuous live broadcast every 1.5 seconds
  useEffect(() => {
    if (!driveId) return;
    const interval = setInterval(() => {
      broadcastChannelRef.current?.send({
        type: "broadcast",
        event: "drive_time_ping",
        payload: {
          sender_id: userId,
          time: myDriveTime,
          is_playing: myDrivePlaying,
          updated_at: Date.now(),
        },
      });
    }, 1500);
    return () => clearInterval(interval);
  }, [driveId, userId, myDriveTime, myDrivePlaying]);

  // Google Drive Controls Handlers
  const toggleDrivePlay = () => {
    const nextPlay = !myDrivePlaying;
    setMyDrivePlaying(nextPlay);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: {
        sender_id: userId,
        action: nextPlay ? "play" : "pause",
        time: myDriveTime,
      },
    });
  };

  const seekDriveRelative = (delta: number) => {
    const next = Math.max(0, myDriveTime + delta);
    setMyDriveTime(next);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: {
        sender_id: userId,
        action: "seek",
        time: next,
      },
    });
  };

  const matchPartnerDriveTime = () => {
    if (!partnerDriveState) return;
    setMyDriveTime(partnerDriveState.time);
    toast.success(`Matched partner's time (${formatTime(partnerDriveState.time)})`);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: {
        sender_id: userId,
        action: "seek",
        time: partnerDriveState.time,
      },
    });
  };
  const applyManualDriveTime = () => {
    const trimmed = manualDriveTimeInput.trim();
    if (!trimmed) return;
    let seconds = 0;
    if (trimmed.includes(":")) {
      const parts = trimmed.split(":").map((p) => parseInt(p, 10));
      if (parts.length === 2 && !isNaN(parts[0]) && !isNaN(parts[1])) {
        seconds = parts[0] * 60 + parts[1];
      } else if (parts.length === 3 && !isNaN(parts[0]) && !isNaN(parts[1]) && !isNaN(parts[2])) {
        seconds = parts[0] * 3600 + parts[1] * 60 + parts[2];
      }
    } else {
      const parsed = parseInt(trimmed, 10);
      if (!isNaN(parsed)) seconds = parsed;
    }

    setMyDriveTime(seconds);
    setSetDriveTimeOpen(false);
    setManualDriveTimeInput("");
    toast.success(`Set your time to ${formatTime(seconds)}`);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: {
        sender_id: userId,
        action: "seek",
        time: seconds,
      },
    });
  };

  // HTML5 Video synchronization
  useEffect(() => {
    if (ytId || driveId) return;
    const v = videoRef.current;
    if (!v) return;

    const elapsed = room.is_playing ? Math.max(0, (Date.now() - new Date(room.last_sync_at).getTime()) / 1000) : 0;
    const target = room.position_seconds + elapsed;

    if (Math.abs(v.currentTime - target) > 1.5) {
      v.currentTime = target;
    }
    if (room.is_playing && v.paused) v.play().catch(() => {});
    if (!room.is_playing && !v.paused) v.pause();
  }, [room.is_playing, room.position_seconds, room.last_sync_at, ytId, driveId]);

  const setUrl = async () => {
    const url = urlInput.trim();
    if (!url) return;
    await executeSync("change_video", { video_url: url, position_seconds: 0, is_playing: false });
    toast.success("Loaded video on both devices");
  };

  const handleDriveLoad = async () => {
    const input = driveInput.trim();
    if (!input) return;
    const extracted = parseDriveFileId(input) ?? input;
    const fullUrl = `https://drive.google.com/file/d/${extracted}/preview`;
    await executeSync("change_video", { video_url: fullUrl, position_seconds: 0, is_playing: false });
    setDriveDialogOpen(false);
    setDriveInput("");
    toast.success("Loaded Drive video on both devices");
  };

  // YouTube / Direct Play/Pause
  const togglePlay = () => {
    let current = room.position_seconds;
    if (ytId && ytPlayerRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && !isNaN(t) && t > 0) current = t;
      } catch {}
    } else if (videoRef.current) {
      current = videoRef.current.currentTime;
    }

    const nextPlay = !room.is_playing;
    executeSync(nextPlay ? "play" : "pause", { is_playing: nextPlay, position_seconds: current });
  };

  // YouTube / Direct Seeking
  const seekRelative = (delta: number) => {
    let current = room.position_seconds;
    if (ytId && ytPlayerRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && !isNaN(t)) current = t;
      } catch {}
    } else if (videoRef.current) {
      current = videoRef.current.currentTime;
    }

    const next = Math.max(0, current + delta);
    if (ytId && ytPlayerRef.current) {
      ytPlayerRef.current.seekTo(next, true);
    } else if (videoRef.current) {
      videoRef.current.currentTime = next;
    }
    executeSync("seek", { position_seconds: next });
  };

  // YouTube Catch Up button
  const catchUpToPartner = useCallback(async () => {
    const { data } = await supabase
      .from("watch_rooms")
      .select("position_seconds, is_playing, last_sync_at")
      .eq("id", room.id)
      .single();

    if (data) {
      const elapsed = data.is_playing ? Math.max(0, (Date.now() - new Date(data.last_sync_at).getTime()) / 1000) : 0;
      const target = data.position_seconds + elapsed;
      if (ytPlayerRef.current) ytPlayerRef.current.seekTo(target, true);
      if (videoRef.current) videoRef.current.currentTime = target;
      await executeSync("seek", { position_seconds: target, is_playing: data.is_playing });
      toast.success(`Synced to ${formatTime(target)}`);
    }
  }, [room.id, executeSync]);

  // Auto-save last watch to local storage
  useEffect(() => {
    if (room.video_url) {
      try {
        localStorage.setItem(
          "perfectspot_last_watch",
          JSON.stringify({
            url: room.video_url,
            time: driveId ? myDriveTime : room.position_seconds ?? 0,
            savedAt: new Date().toISOString(),
          }),
        );
      } catch {}
    }
  }, [room.video_url, room.position_seconds, driveId, myDriveTime]);

  // Drive difference calculation
  const driveDiff = partnerDriveState ? Math.round(partnerDriveState.time - myDriveTime) : null;

  return (
    <div
      className="relative rounded-3xl border border-border/50 bg-card/95 p-4 backdrop-blur-xl transition-all"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      {/* Source input bar with Drive button */}
      <div className="mb-3 flex flex-wrap gap-2">
        <div className="flex min-w-[200px] flex-1 gap-2">
          <Input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Paste YouTube, Drive or .mp4 link"
            className="rounded-full text-xs sm:text-sm"
          />
          <Button onClick={setUrl} size="sm" className="shrink-0 rounded-full">
            <Link2 className="mr-1 h-3.5 w-3.5" /> Load
          </Button>
        </div>

        {/* Google Drive Option */}
        <Dialog open={driveDialogOpen} onOpenChange={setDriveDialogOpen}>
          <DialogTrigger asChild>
            <Button variant="outline" size="sm" className="rounded-full border-primary/40 text-primary">
              <HardDrive className="mr-1.5 h-3.5 w-3.5 text-primary" /> Google Drive
            </Button>
          </DialogTrigger>
          <DialogContent className="max-w-md rounded-3xl">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 font-serif text-lg">
                <HardDrive className="h-5 w-5 text-primary" /> Watch from Google Drive
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                Paste any shared Google Drive video link to watch it together in sync.
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-3 py-2">
              <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3 text-xs leading-relaxed text-muted-foreground">
                <p className="flex items-center gap-1.5 font-medium text-foreground">
                  <Info className="h-4 w-4 text-primary" /> How to share from Drive:
                </p>
                <ol className="mt-1.5 list-inside list-decimal space-y-1">
                  <li>Right click your video in Google Drive → <b>Share</b>.</li>
                  <li>Set General access to <b>"Anyone with the link can view"</b>.</li>
                  <li>Click <b>Copy link</b> and paste it below.</li>
                </ol>
              </div>

              <Input
                value={driveInput}
                onChange={(e) => setDriveInput(e.target.value)}
                placeholder="https://drive.google.com/file/d/.../view"
                className="rounded-full text-xs"
              />

              <Button onClick={handleDriveLoad} className="w-full rounded-full">
                Load Drive Video
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      {/* Video Container */}
      <div className="watch-video-frame relative aspect-video overflow-hidden rounded-2xl bg-black shadow-inner transition-[width,height] duration-200">
        {!room.video_url ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
            <Tv className="h-8 w-8 opacity-40 text-primary" />
            <span>Paste a YouTube link or tap <b>Google Drive</b> to start watching together.</span>
          </div>
        ) : ytId ? (
          <YouTubePlayer
            videoId={ytId}
            room={room}
            remoteAction={remoteAction}
            onPlayerReady={(player) => {
              ytPlayerRef.current = player;
            }}
            onLocalAction={(action, pos) => {
              executeSync(action, {
                is_playing: action === "play",
                position_seconds: pos,
              });
            }}
          />
        ) : driveId ? (
          <div className="relative h-full w-full overflow-hidden bg-black">
            <iframe
              src={drivePreviewUrl(driveId)}
              className="h-full w-full border-0"
              allow="autoplay; encrypted-media; fullscreen"
              allowFullScreen
            />
          </div>
        ) : (
          <video
            ref={videoRef}
            src={room.video_url}
            controls
            preload="metadata"
            playsInline
            className="h-full w-full object-contain"
            onPlay={() => executeSync("play", { is_playing: true, position_seconds: videoRef.current?.currentTime ?? 0 })}
            onPause={() => executeSync("pause", { is_playing: false, position_seconds: videoRef.current?.currentTime ?? 0 })}
            onSeeked={() => executeSync("seek", { position_seconds: videoRef.current?.currentTime ?? 0 })}
          />
        )}

        {/* Live Floating Chat Overlay on top of video */}
        {latestMessage && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-30 flex justify-center">
            <div
              className="animate-fade-up flex max-w-[90%] items-center gap-2 rounded-full border border-white/20 px-3.5 py-1.5 shadow-xl backdrop-blur-md"
              style={{
                background: isCurrentUser
                  ? "color-mix(in oklab, var(--primary) 85%, transparent)"
                  : "rgba(23, 19, 33, 0.85)",
                color: "#ffffff",
              }}
            >
              <MessageCircle className="h-3 w-3 shrink-0 opacity-70" />
              <span className="text-[10px] font-semibold opacity-90">{senderName}:</span>
              <span className="truncate text-xs">
                {latestMessage.kind === "voice" ? "🎤 Sent a voice note" : latestMessage.message}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* GOOGLE DRIVE: Real-Time Playback-Position Sharing Card */}
      {driveId && (
        <div className="mt-3 space-y-2 rounded-2xl border border-primary/20 bg-primary/5 p-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Clock className="h-3.5 w-3.5 text-primary" /> Live Playback Position Sharing
            </span>
            <span className="text-[10px] text-muted-foreground">Updates every 1-2s</span>
          </div>
          {/* Timestamps Comparison Display */}
          <div className="grid grid-cols-2 gap-2 text-center">
            {/* My Screen */}
            <div className="rounded-xl border border-border/50 bg-background/60 p-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">My Screen</div>
              <div className="flex items-center justify-center gap-1.5 font-mono text-base font-bold text-primary">
                {formatTime(myDriveTime)}
                <span
                  className={`inline-block h-2 w-2 rounded-full ${
                    myDrivePlaying ? "animate-pulse bg-emerald-400" : "bg-amber-400"
                  }`}
                  title={myDrivePlaying ? "Playing" : "Paused"}
                />
              </div>
              <div className="text-[10px] text-muted-foreground">
                {myDrivePlaying ? "Playing" : "Paused"}
              </div>
            </div>

            {/* Partner's Screen */}
            <div className="rounded-xl border border-border/50 bg-background/60 p-2">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {senderName ? `${senderName}'s Screen` : "Partner's Screen"}
              </div>
              <div className="flex items-center justify-center gap-1.5 font-mono text-base font-bold text-foreground">
                {partnerDriveState ? formatTime(partnerDriveState.time) : "--:--"}
                {partnerDriveState && (
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      partnerDriveState.isPlaying ? "animate-pulse bg-emerald-400" : "bg-amber-400"
                    }`}
                    title={partnerDriveState.isPlaying ? "Playing" : "Paused"}
                  />
                )}
              </div>
              <div className="text-[10px] text-muted-foreground">
                {partnerDriveState
                  ? partnerDriveState.isPlaying
                    ? "Playing"
                    : "Paused"
                  : "Connecting..."}
              </div>
            </div>
          </div>

          {/* Status & Delta Comparison Badge */}
          {partnerDriveState ? (
            <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-background/80 px-2.5 py-1.5 text-xs">
              <div className="flex items-center gap-1.5">
                {Math.abs(driveDiff ?? 0) <= 2 ? (
                  <span className="font-medium text-emerald-400">
                    🟢 Perfectly in sync! (within 2s)
                  </span>
                ) : (driveDiff ?? 0) > 2 ? (
                  <span className="font-medium text-amber-300">
                    ⚡ {senderName || "Partner"} is {driveDiff}s ahead ({formatTime(partnerDriveState.time)})
                  </span>
                ) : (
                  <span className="font-medium text-sky-300">
                    ⏳ You are {Math.abs(driveDiff ?? 0)}s ahead of {senderName || "partner"}
                  </span>
                )}
              </div>

              {/* Match Partner's Time Button */}
              {Math.abs(driveDiff ?? 0) > 2 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={matchPartnerDriveTime}
                  className="h-6 rounded-full px-2.5 text-[11px] font-medium text-primary"
                >
                  <Zap className="mr-1 h-3 w-3" /> Match Partner ({formatTime(partnerDriveState.time)})
                </Button>
              )}
            </div>
          ) : (
            <div className="text-center text-[11px] text-muted-foreground">
              Waiting for partner to connect and share timestamp...
            </div>
          )}

          {/* Drive Action & Nudge Controls Bar */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 pt-1">
            <Button
              variant="outline"
              size="sm"
              onClick={() => seekDriveRelative(-60)}
              className="h-7 rounded-full px-2 text-xs"
              title="Step back 1 minute"
            >
              -1m
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => seekDriveRelative(-10)}
              className="h-7 rounded-full px-2 text-xs"
              title="Step back 10 seconds"
            >
              -10s
            </Button>

            <Button
              size="sm"
              onClick={toggleDrivePlay}
              className="btn-romantic h-7 rounded-full px-3 text-xs font-medium"
            >
              {myDrivePlaying ? <Pause className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}
              {myDrivePlaying ? "Pause" : "Play"}
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => seekDriveRelative(10)}
              className="h-7 rounded-full px-2 text-xs"
              title="Step forward 10 seconds"
            >
              +10s
            </Button>

            <Button
              variant="outline"
              size="sm"
              onClick={() => seekDriveRelative(60)}
              className="h-7 rounded-full px-2 text-xs"
              title="Step forward 1 minute"
            >
              +1m
            </Button>

            {/* Manual Set Time Dialog */}
            <Dialog open={setDriveTimeOpen} onOpenChange={setSetDriveTimeOpen}>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-xs">
                  Set My Time
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-xs rounded-2xl">
                <DialogHeader>
                  <DialogTitle className="text-base font-serif">Set Your Drive Timestamp</DialogTitle>
                  <DialogDescription className="text-xs">
                    Type where you are on your Drive video (e.g. <code>14:20</code> or <code>860</code>).
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-3 pt-2">
                  <Input
                    value={manualDriveTimeInput}
                    onChange={(e) => setManualDriveTimeInput(e.target.value)}
                    placeholder="mm:ss or seconds (e.g. 14:20)"
                    className="rounded-full text-xs"
                  />
                  <Button onClick={applyManualDriveTime} className="w-full rounded-full">
                    Update My Time
                  </Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        </div>
      )}

      {/* YOUTUBE / DIRECT MP4: Synchronized Controls Bar */}
      {ytId && (
        <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => seekRelative(-60)}
            className="h-8 rounded-full px-2.5 text-xs"
            title="Back 1 minute"
          >
            -1m
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => seekRelative(-10)}
            className="h-8 rounded-full px-2.5 text-xs"
            title="Back 10 seconds"
          >
            -10s
          </Button>

          <Button
            size="sm"
            onClick={togglePlay}
            className="btn-romantic h-8 rounded-full px-4 text-xs font-medium"
          >
            {room.is_playing ? <Pause className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />}
            {room.is_playing ? "Pause" : "Play Together"}
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => seekRelative(10)}
            className="h-8 rounded-full px-2.5 text-xs"
            title="Forward 10 seconds"
          >
            +10s
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => seekRelative(60)}
            className="h-8 rounded-full px-2.5 text-xs"
            title="Forward 1 minute"
          >
            +1m
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={catchUpToPartner}
            className="h-8 rounded-full px-3 text-xs text-primary"
            title="Sync with whoever is furthest ahead"
          >
            Catch Up
          </Button>

          <span className="ml-1 font-mono text-xs font-medium tabular-nums text-primary">
            {formatTime(room.position_seconds)}
          </span>
        </div>
      )}
    </div>
  );
}

/* ---------------- Enhanced YouTube API Player ---------------- */

let ytApiPromise: Promise<void> | null = null;
function loadYouTubeAPI(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  const w = window as unknown as { YT?: { Player: unknown }; onYouTubeIframeAPIReady?: () => void };
  if (w.YT && w.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
    w.onYouTubeIframeAPIReady = () => resolve();
  });
  return ytApiPromise;
}

interface YTPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (s: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}
function YouTubePlayer({
  videoId,
  room,
  remoteAction,
  onPlayerReady,
  onLocalAction,
}: {
  videoId: string;
  room: Room;
  remoteAction: PlaybackEvent | null;
  onPlayerReady: (player: YTPlayer) => void;
  onLocalAction: (action: "play" | "pause" | "seek", position: number) => void;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayer | null>(null);
  const isSyncingFromRemoteRef = useRef(false);

  // Helper: compute exact current timestamp accounting for elapsed playback time
  const getCalculatedTime = useCallback(() => {
    if (!room.is_playing) return room.position_seconds;
    const elapsed = Math.max(0, (Date.now() - new Date(room.last_sync_at).getTime()) / 1000);
    return room.position_seconds + elapsed;
  }, [room.is_playing, room.position_seconds, room.last_sync_at]);

  useEffect(() => {
    let mounted = true;
    loadYouTubeAPI().then(() => {
      if (!mounted || !containerRef.current) return;
      const YT = (window as unknown as {
        YT: {
          Player: new (
            el: HTMLElement,
            opts: {
              videoId: string;
              playerVars: Record<string, unknown>;
              events: Record<string, (ev: unknown) => void>;
            },
          ) => YTPlayer;
        };
      }).YT;

      playerRef.current = new YT.Player(containerRef.current, {
        videoId,
        playerVars: {
          autoplay: 0,
          controls: 0, // Keeps native intrusive settings menus off the screen
          disablekb: 1,
          fs: 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
        },
        events: {
          onReady: () => {
            if (!mounted || !playerRef.current) return;
            onPlayerReady(playerRef.current);
            const targetTime = getCalculatedTime();
            if (targetTime > 0) playerRef.current.seekTo(targetTime, true);
            if (room.is_playing) playerRef.current.playVideo();
          },
          onStateChange: (event: unknown) => {
            if (isSyncingFromRemoteRef.current) return;
            const data = (event as { data: number })?.data;
            if (!playerRef.current) return;
            const curTime = playerRef.current.getCurrentTime();
            const safeTime = curTime > 0 ? curTime : room.position_seconds;

            // 1 = PLAYING, 2 = PAUSED
            if (data === 1 && !room.is_playing) {
              onLocalAction("play", safeTime);
            } else if (data === 2 && room.is_playing) {
              onLocalAction("pause", safeTime);
            }
          },
        },
      });
    });

    return () => {
      mounted = false;
      try {
        playerRef.current?.destroy();
      } catch {
        /* noop */
      }
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  // Apply remote broadcast actions smoothly without loopback
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !remoteAction) return;

    isSyncingFromRemoteRef.current = true;
    try {
      const cur = p.getCurrentTime() || 0;
      const elapsed = remoteAction.is_playing
        ? Math.max(0, (Date.now() - new Date(remoteAction.last_sync_at).getTime()) / 1000)
        : 0;
      const target = remoteAction.position_seconds + elapsed;

      if (remoteAction.action === "pause") {
        p.pauseVideo();
        if (Math.abs(cur - target) > 1.0) p.seekTo(target, true);
      } else if (remoteAction.action === "play") {
        if (Math.abs(cur - target) > 1.5) p.seekTo(target, true);
        p.playVideo();
      } else if (remoteAction.action === "seek") {
        p.seekTo(target, true);
      }
    } catch {
      /* noop */
    } finally {
      setTimeout(() => {
        isSyncingFromRemoteRef.current = false;
      }, 800);
    }
  }, [remoteAction]);

  // Strict 10-second continuous synchronization:
  // Every 10 seconds, checks both players. If drift > 1.5 seconds, corrects immediately!
  useEffect(() => {
    if (!room.is_playing) return;

    const interval = setInterval(() => {
      const p = playerRef.current;
      if (!p || isSyncingFromRemoteRef.current) return;

      try {
        const cur = p.getCurrentTime() || 0;
        const target = getCalculatedTime();
        const drift = Math.abs(cur - target);

        // If drift is over 1.5 seconds, snap to exact target immediately
        if (drift > 1.5 && drift < 3600) {
          isSyncingFromRemoteRef.current = true;
          p.seekTo(target, true);
          setTimeout(() => {
            isSyncingFromRemoteRef.current = false;
          }, 800);
        }
      } catch {
        /* noop */
      }
    }, 10000); // Checked every 10 seconds

    return () => clearInterval(interval);
  }, [room.is_playing, getCalculatedTime]);
          
          
/* ---------------- WebRTC Voice Chat ---------------- */

const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
];

function VoicePanel({ roomId, userId }: { roomId: string; userId: string }) {
  const [on, setOn] = useState(false);
  const [muted, setMuted] = useState(false);
  const [peerCount, setPeerCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const audioContainerRef = useRef<HTMLDivElement | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);

  const send = useCallback((payload: unknown) => {
    channelRef.current?.send({ type: "broadcast", event: "signal", payload });
  }, []);

  const cleanupPeer = useCallback((remoteId: string) => {
    const pc = peersRef.current.get(remoteId);
    if (pc) {
      try {
        pc.close();
      } catch {
        /* noop */
      }
      peersRef.current.delete(remoteId);
    }
    const a = audiosRef.current.get(remoteId);
    if (a) {
      a.srcObject = null;
      a.remove();
      audiosRef.current.delete(remoteId);
    }
    setPeerCount(peersRef.current.size);
  }, []);

  const createPeer = useCallback(
    (remoteId: string) => {
      cleanupPeer(remoteId);
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      peersRef.current.set(remoteId, pc);
      setPeerCount(peersRef.current.size);

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => pc.addTrack(track, streamRef.current!));
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          send({ kind: "ice", from: userId, to: remoteId, candidate: ev.candidate.toJSON() });
        }
      };

      pc.ontrack = (ev) => {
        let el = audiosRef.current.get(remoteId);
        if (!el) {
          el = document.createElement("audio");
          el.autoplay = true;
          audiosRef.current.set(remoteId, el);
          audioContainerRef.current?.appendChild(el);
        }
        el.srcObject = ev.streams[0] ?? new MediaStream([ev.track]);
        el.play().catch(() => {});
      };

      return pc;
    },
    [userId, send, cleanupPeer],
  );

  const startVoice = useCallback(async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      setOn(true);
    } catch {
      setError("Microphone permission denied");
      return;
    }

    const channel = supabase.channel(`voice-${roomId}`, { config: { broadcast: { self: false } } });
    channelRef.current = channel;

    channel.on("broadcast", { event: "signal" }, async ({ payload }) => {
      const p = payload as { kind: string; from: string; to?: string; sdp?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit };
      if (!p || p.from === userId) return;
      if (p.to && p.to !== userId) return;

      if (p.kind === "hello") {
        const pc = createPeer(p.from);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        send({ kind: "offer", from: userId, to: p.from, sdp: offer });
      } else if (p.kind === "offer" && p.sdp) {
        const pc = createPeer(p.from);
        await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        send({ kind: "answer", from: userId, to: p.from, sdp: answer });
      } else if (p.kind === "answer" && p.sdp) {
        const pc = peersRef.current.get(p.from);
        if (pc) await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
      } else if (p.kind === "ice" && p.candidate) {
        const pc = peersRef.current.get(p.from);
        if (pc) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(p.candidate));
          } catch {
            /* noop */
          }
        }
      } else if (p.kind === "bye") {
        cleanupPeer(p.from);
      }
    });

    await new Promise<void>((resolve) => {
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED") resolve();
      });
    });

    send({ kind: "hello", from: userId });
  }, [roomId, userId, createPeer, send, cleanupPeer]);

  const stopVoice = useCallback(() => {
    if (channelRef.current) {
      try {
        channelRef.current.send({ type: "broadcast", event: "signal", payload: { kind: "bye", from: userId } });
      } catch {
        /* noop */
      }
      supabase.removeChannel(channelRef.current);
      channelRef.current = null;
    }
    peersRef.current.forEach((pc) => {
      try {
        pc.close();
      } catch {
        /* noop */
      }
    });
    peersRef.current.clear();
    audiosRef.current.forEach((el) => {
      el.srcObject = null;
      el.remove();
    });
    audiosRef.current.clear();
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setOn(false);
    setMuted(false);
    setPeerCount(0);
  }, [userId]);

  const toggleMute = useCallback(() => {
    const s = streamRef.current;
    if (!s) return;
    const next = !muted;
    s.getAudioTracks().forEach((t) => (t.enabled = !next));
    setMuted(next);
  }, [muted]);

  useEffect(() => () => stopVoice(), [stopVoice]);

      const statusText = on
    ? muted
      ? "Muted"
      : peerCount > 0
        ? `Live (${peerCount + 1})`
        : "Live"
    : "Off";

  return (
    <div className="rounded-2xl border border-border/40 bg-card/80 px-3.5 py-2 backdrop-blur-md" style={{ boxShadow: "var(--shadow-card)" }}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mic className={`h-3.5 w-3.5 ${on ? "text-green-500 animate-pulse" : "text-muted-foreground"}`} />
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium">Voice call</span>
            <span className="text-[11px] text-muted-foreground">· {statusText}</span>
          </div>
        </div>
        
        
        <div className="flex gap-2">
          {on && (
            <Button onClick={toggleMute} variant={muted ? "outline" : "default"} size="sm" className="rounded-full">
              {muted ? <MicOff className="mr-1 h-3.5 w-3.5" /> : <Mic className="mr-1 h-3.5 w-3.5" />}
              {muted ? "Unmute" : "Mute"}
            </Button>
          )}
          <Button onClick={on ? stopVoice : startVoice} variant={on ? "ghost" : "outline"} size="sm" className="rounded-full">
            {on ? "Leave voice" : "Join voice"}
          </Button>
        </div>
      </div>
      {error && (
        <div className="mt-2 flex items-center gap-2 rounded-2xl border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <div ref={audioContainerRef} className="hidden" aria-hidden />
    </div>
  );
}

/* ---------------- Chat with Dedicated Voice Preview & Discard ---------------- */
function parseReply(raw: string) {
  const match = raw.match(/^\[reply:([^:]+):([^\]]+)\]\n([\s\S]*)$/);
  if (!match) return null;
  return { replyAuthor: match[1], replyText: match[2], body: match[3] };
}

function SwipeableChatMessage({
  message,
  mine,
  isVoice,
  audioUrl,
  senderName,
  onReply,
  onDelete,
}: {
  message: Message;
  mine: boolean;
  isVoice: boolean;
  audioUrl?: string;
  senderName: string;
  onReply: (m: Message) => void;
  onDelete: (m: Message) => void;
}) {
  const [offsetX, setOffsetX] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const startX = useRef(0);
  const startY = useRef(0);
  const isHorizontalSwipe = useRef<boolean | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    startX.current = touch.clientX;
    startY.current = touch.clientY;
    isHorizontalSwipe.current = null;
    setSwiping(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    if (!touch) return;
    const dx = touch.clientX - startX.current;
    const dy = touch.clientY - startY.current;

    if (isHorizontalSwipe.current === null) {
      if (Math.abs(dx) > 8 || Math.abs(dy) > 8) {
        isHorizontalSwipe.current = Math.abs(dx) > Math.abs(dy);
      }
    }

    if (!isHorizontalSwipe.current) return;
    if (dx > 0) {
      setOffsetX(Math.min(dx, 70));
    }
  };

  const handleTouchEnd = () => {
    if (offsetX > 40) {
      if (typeof navigator !== "undefined" && navigator.vibrate) {
        navigator.vibrate(20);
      }
      onReply(message);
    }
    setOffsetX(0);
    setSwiping(false);
    isHorizontalSwipe.current = null;
  };

  const parsed = parseReply(message.message);

  return (
    <div className={`relative flex flex-col gap-1 ${mine ? "items-end" : "items-start"}`}>
      {/* Curved reply icon revealed while swiping right */}
      <div
        className="pointer-events-none absolute left-1 top-1/2 -translate-y-1/2 text-primary transition-opacity"
        style={{
          opacity: offsetX > 15 ? Math.min(1, (offsetX - 15) / 25) : 0,
          transform: `scale(${Math.min(1.15, 0.7 + offsetX / 50)})`,
        }}
      >
        <Reply className="h-4 w-4" />
      </div>

      <div
        className={`group flex items-center gap-1.5 ${mine ? "flex-row-reverse" : "flex-row"}`}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: swiping ? "none" : "transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1)",
          touchAction: "pan-y",
        }}
      >
        {mine && (
          <ConfirmDialog
            title={isVoice ? "Delete this voice note?" : "Delete this message?"}
            description="It will disappear for both of you right away."
            onConfirm={() => onDelete(message)}
            trigger={
              <button
                aria-label="Delete message"
                className="press-pop rounded-full p-1.5 text-muted-foreground opacity-70 transition hover:bg-destructive/10 hover:text-destructive sm:opacity-0 sm:group-hover:opacity-100"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            }
          />
        )}

        <button
          type="button"
          onClick={() => onReply(message)}
          aria-label="Reply to message"
          className="press-pop rounded-full p-1.5 text-muted-foreground opacity-70 transition hover:bg-primary/10 hover:text-primary sm:opacity-0 sm:group-hover:opacity-100"
        >
          <Reply className="h-3.5 w-3.5" />
        </button>

        {/* Message Bubble */}
        <div
          className={`max-w-[82%] rounded-2xl px-3 py-2 text-sm select-text ${mine ? "text-primary-foreground" : "bg-muted"}`}
          style={mine ? { background: "var(--gradient-primary)" } : undefined}
        >
          {!mine && <div className="text-[10px] font-semibold opacity-80">{senderName}</div>}

          {/* Quoted Preview inside bubble */}
          {parsed && (
            <div
              className={`mb-1.5 rounded-lg border-l-2 px-2 py-1 text-[11px] ${
                mine
                  ? "border-primary-foreground/70 bg-black/25 text-primary-foreground/90"
                  : "border-primary/70 bg-background/60 text-foreground/90"
              }`}
            >
              <div className="font-semibold">{parsed.replyAuthor}</div>
              <div className="line-clamp-1 italic opacity-85">{parsed.replyText}</div>
            </div>
          )}

          {isVoice && audioUrl ? (
            <div className="mt-1 flex items-center gap-2">
              <audio controls src={audioUrl} className="h-8 w-52 max-w-full" />
            </div>
          ) : (
            <div className="whitespace-pre-wrap break-words">{parsed ? parsed.body : message.message}</div>
          )}

          <div className={`mt-0.5 text-[10px] ${mine ? "opacity-80" : "text-muted-foreground"}`}>
            {new Date(message.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </div>
        </div>
      </div>

      {/* Emoji Reactions Bar */}
      <div className="px-1">
        <ReactionBar targetId={message.id} align={mine ? "end" : "start"} />
      </div>
    </div>
  );
}

function ChatPanel({
  roomId,
  userId,
  messages,
  members,
  setMessages,
  onNewMessageSent,
}: {
  roomId: string;
  userId: string;
  messages: Message[];
  members: Member[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  onNewMessageSent: (msg: Message) => void;
}) {
  const [text, setText] = useState("");
    const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState<{ blob: Blob; seconds: number; url: string } | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [audioUrls, setAudioUrls] = useState<Record<string, string>>({});

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Signed URLs for voice notes
  useEffect(() => {
    const missing = messages.filter((m) => m.kind === "voice" && m.audio_path && !audioUrls[m.id]);
    if (missing.length === 0) return;
    const paths = missing.flatMap((m) => (m.audio_path ? [m.audio_path] : []));
    void signedUrls("voice-notes", paths).then((byPath) => {
      const entries = missing.map((m) => [m.id, m.audio_path ? byPath[m.audio_path] ?? "" : ""] as const);
      setAudioUrls((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
  }, [messages, audioUrls]);

  // Clean up preview blob URL on unmount
  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url);
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [preview]);

    const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll to newest message immediately when any message arrives or is sent
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);
  
  const nameMap = useMemo(() => {
    const m = new Map<string, string>();
    members.forEach((mem) => mem.display_name && m.set(mem.user_id, mem.display_name));
    return m;
  }, [members]);

    const send = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");

    let message = trimmed;
    if (replyingTo) {
      const author = replyingTo.sender_id === userId ? "You" : (nameMap.get(replyingTo.sender_id) ?? "Partner");
      const rawSnippet = replyingTo.kind === "voice" ? "🎤 Voice note" : replyingTo.message.replace(/^\[reply:[^\]]+\]\n/, "");
      const snippet = rawSnippet.slice(0, 50).replace(/[\]\n]/g, " ");
      message = `[reply:${author}:${snippet}]\n${message}`;
      setReplyingTo(null);
    }

    const { data, error } = await supabase
      .from("watch_messages")
      .insert({ room_id: roomId, sender_id: userId, message, kind: "text" })
      .select()
      .single();

    if (error || !data) {
      toast.error("Failed to send");
      setText(trimmed);
      return;
    }
    const msg = data as Message;
    setMessages((cur) => (cur.some((item) => item.id === msg.id) ? cur : [...cur, msg]));
    onNewMessageSent(msg);
  };
  

    const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      setRecordSeconds(0);
      let elapsedSeconds = 0;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) window.clearInterval(timerRef.current);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || "audio/webm" });
        
        setRecording(false);

        if (blob.size < 100) {
          toast.error("Recording was too short");
          return;
        }

        // Create preview URL for instant playback before sending
        const url = URL.createObjectURL(blob);
        setPreview({ blob, seconds: elapsedSeconds || 1, url });
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);

      timerRef.current = window.setInterval(() => {
        elapsedSeconds += 1;
        setRecordSeconds(elapsedSeconds);
      }, 1000);
    } catch {
      toast.error("Microphone unavailable or blocked");
    }
  };
  

  const stopRecording = () => {
    recorderRef.current?.stop();
  };

  const discardPreview = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
    }
    setPreviewPlaying(false);
    if (preview) {
      URL.revokeObjectURL(preview.url);
      setPreview(null);
    }
    toast.info("Recording discarded");
  };

  const togglePlayPreview = () => {
    if (!preview) return;
    if (!previewAudioRef.current) {
      const audio = new Audio(preview.url);
      audio.onended = () => setPreviewPlaying(false);
      previewAudioRef.current = audio;
    }
    const audio = previewAudioRef.current;
    if (previewPlaying) {
      audio.pause();
      setPreviewPlaying(false);
    } else {
      audio.play().then(() => setPreviewPlaying(true)).catch(() => setPreviewPlaying(false));
    }
  };

  const sendVoice = async () => {
    if (!preview) return;
    setUploading(true);
    const path = `${userId}/${crypto.randomUUID()}.webm`;
    const { error: upErr } = await supabase.storage
      .from("voice-notes")
      .upload(path, preview.blob, { contentType: preview.blob.type });

    if (upErr) {
      setUploading(false);
      toast.error("Couldn't send voice note", { description: upErr.message });
      return;
    }

    const { data, error } = await supabase
      .from("watch_messages")
      .insert({
        room_id: roomId,
        sender_id: userId,
        message: `Voice note · ${preview.seconds}s`,
        kind: "voice",
        audio_path: path,
        duration_seconds: preview.seconds,
      })
      .select()
      .single();

    setUploading(false);
    if (error || !data) {
      toast.error("Couldn't save voice note");
      return;
    }

    const msg = data as Message;
    setMessages((cur) => (cur.some((item) => item.id === msg.id) ? cur : [...cur, msg]));
    onNewMessageSent(msg);
    discardPreview();
    toast.success("Voice note sent");
  };

  const removeMessage = async (m: Message) => {
    setMessages((cur) => cur.filter((message) => message.id !== m.id));
    await supabase.from("watch_messages").delete().eq("id", m.id).eq("sender_id", userId);
    if (m.audio_path) {
      void supabase.storage.from("voice-notes").remove([m.audio_path]);
    }
  };
  return (
    <ReactionsProvider targetType="watch_message" userId={userId}>
      <div className="watch-chat-panel rounded-3xl border border-border/50 bg-card p-4" style={{ boxShadow: "var(--shadow-card)" }}>
        <div className="mb-2 text-sm font-medium">Live Chat</div>

        {/* Messages Scroll Area */}
        <div ref={scrollRef} className="watch-chat-messages mb-3 max-h-56 space-y-3 overflow-y-auto pr-1">
          {messages.length === 0 && (
            <div className="py-6 text-center text-xs text-muted-foreground">
              No messages yet. Send a message or record a voice note!
            </div>
          )}
          {messages.map((m) => (
            <SwipeableChatMessage
              key={m.id}
              message={m}
              mine={m.sender_id === userId}
              isVoice={m.kind === "voice"}
              audioUrl={audioUrls[m.id]}
              senderName={nameMap.get(m.sender_id) ?? "Partner"}
              onReply={setReplyingTo}
              onDelete={removeMessage}
            />
          ))}
          <div ref={messagesEndRef} />
        </div>

        {/* Reply-To Preview Banner */}
        {replyingTo && (
          <div className="mb-2 flex items-center justify-between rounded-2xl border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs animate-in fade-in slide-in-from-bottom-1 duration-150">
            <div className="flex items-center gap-2 min-w-0">
              <Reply className="h-3.5 w-3.5 text-primary shrink-0" />
              <div className="min-w-0 flex-1 truncate">
                <span className="font-semibold text-primary">
                  Replying to {replyingTo.sender_id === userId ? "yourself" : (nameMap.get(replyingTo.sender_id) ?? "Partner")}:
                </span>{" "}
                <span className="text-muted-foreground">
                  {replyingTo.kind === "voice" ? "🎤 Voice note" : replyingTo.message.replace(/^\[reply:[^\]]+\]\n/, "")}
                </span>
              </div>
            </div>
            <button
              onClick={() => setReplyingTo(null)}
              className="p-1 rounded-full text-muted-foreground hover:bg-background/40 hover:text-foreground shrink-0 transition"
              aria-label="Cancel reply"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Voice Recording Preview & Discard UI */}
        {preview && (
          <div className="animate-fade-up mb-3 flex items-center gap-2.5 rounded-2xl border border-primary/40 bg-primary/10 p-2.5 shadow-sm">
            <Button
              size="icon"
              onClick={togglePlayPreview}
              className="h-8 w-8 shrink-0 rounded-full"
              aria-label={previewPlaying ? "Pause preview" : "Play preview"}
            >
              {previewPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </Button>

            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium">Voice note preview</div>
              <div className="text-[10px] text-muted-foreground">{preview.seconds} seconds recorded</div>
            </div>

            <Button
              onClick={discardPreview}
              size="sm"
              variant="ghost"
              disabled={uploading}
              className="h-8 rounded-full px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="mr-1 h-3.5 w-3.5" /> Discard
            </Button>

            <Button
              onClick={sendVoice}
              size="sm"
              disabled={uploading}
              className="btn-romantic h-8 rounded-full px-3 text-xs"
            >
              <Send className="mr-1 h-3.5 w-3.5" /> Send
            </Button>
          </div>
        )}

        {/* Recording Status Bar */}
        {recording && (
          <div className="animate-fade-up mb-3 flex items-center justify-between rounded-2xl border border-destructive/40 bg-destructive/10 px-4 py-2 text-xs text-destructive">
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 animate-ping rounded-full bg-destructive" />
              <span className="font-medium">Recording voice note...</span>
            </div>
            <span className="font-mono">{recordSeconds}s</span>
          </div>
        )}

        {/* Input Bar */}
        <div className="flex gap-2">
          <Input
            data-watch-chat-input="true"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Type a message while watching…"
            className="rounded-full"
            disabled={recording}
          />
          <Button
            onClick={recording ? stopRecording : startRecording}
            size="icon"
            variant={recording ? "destructive" : "secondary"}
            className="press-pop shrink-0 rounded-full"
            disabled={uploading}
            aria-label={recording ? "Stop recording" : "Record voice note"}
          >
            {recording ? <Square className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
          </Button>
          <Button
            onClick={send}
            size="icon"
            disabled={!text.trim() || uploading}
            className="btn-romantic press-pop shrink-0 rounded-full"
            aria-label="Send message"
          >
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </ReactionsProvider>
  );
}
