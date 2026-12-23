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
  Phone,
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
  const [roomDialogOpen, setRoomDialogOpen] = useState(false);
  const [voiceOpen, setVoiceOpen] = useState(false);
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

  // Partner's real display name (independent of who sent the last chat message)
  const partnerName = useMemo(
    () => members.find((m) => m.user_id !== user.id)?.display_name ?? "Partner",
    [members, user.id],
  );

  return (
    <div className="space-y-2.5 pb-28">
      {notice && (
        <div className="rounded-2xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          {notice}
        </div>
      )}

      {/* Video + compact toolbar (only video & chat visible by default) */}
      <div className="watch-video-sticky sticky top-2 z-20">
        <VideoPanel
          room={room}
          setRoom={setRoom}
          userId={user.id}
          latestMessage={latestMessage}
          senderName={latestMessage ? nameMap.get(latestMessage.sender_id) ?? "Partner" : ""}
          partnerName={partnerName}
          isCurrentUser={latestMessage?.sender_id === user.id}
          membersCount={members.length}
          voiceOpen={voiceOpen}
          onToggleVoice={() => setVoiceOpen((v) => !v)}
          onOpenRoom={() => setRoomDialogOpen(true)}
        />
      </div>

      {/* Collapsible Voice Call panel — stays mounted so calls never drop */}
      <div className={voiceOpen ? "block" : "hidden"}>
        <VoicePanel roomId={room.id} userId={user.id} />
      </div>

      {/* Room details modal (code, copy, share, members, leave) */}
      <Dialog open={roomDialogOpen} onOpenChange={setRoomDialogOpen}>
        <DialogContent className="max-w-sm rounded-3xl">
          <DialogHeader>
            <DialogTitle className="font-serif text-lg">Room Details</DialogTitle>
            <DialogDescription className="text-xs">
              Share your code or leave this Watch Together room.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 pt-1">
            <div className="rounded-2xl border border-border/50 bg-background/60 p-3 text-center">
              <div className="text-[10px] uppercase tracking-widest text-muted-foreground">Room code</div>
              <div className="font-mono text-2xl font-semibold tracking-widest text-primary">{room.code}</div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
              <Users className="h-3.5 w-3.5 text-primary" />
              <span>{members.map((m) => m.display_name).join(", ") || "Loading..."}</span>
              <span className="text-border/60">•</span>
              {members.length >= 2 ? (
                <span className="flex items-center gap-1 font-medium text-emerald-400">
                  <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                  Both connected
                </span>
              ) : (
                <span className="flex items-center gap-1 font-medium text-amber-400">
                  <span className="inline-block h-2 w-2 rounded-full bg-amber-400/80" />
                  Waiting for partner...
                </span>
              )}
            </div>

            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={copyCode} className="flex-1 rounded-full">
                {copied ? <Check className="mr-1.5 h-4 w-4" /> : <Copy className="mr-1.5 h-4 w-4" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              <Button variant="outline" size="sm" onClick={shareCode} className="flex-1 rounded-full">
                Share
              </Button>
            </div>

            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full rounded-full text-destructive hover:text-destructive"
                >
                  <LogOut className="mr-1.5 h-4 w-4" /> Leave Room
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
        </DialogContent>
      </Dialog>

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
  partnerName,
  isCurrentUser,
  membersCount,
  voiceOpen,
  onToggleVoice,
  onOpenRoom,
}: {
  room: Room;
  setRoom: (r: Room) => void;
  userId: string;
  latestMessage: Message | null;
  senderName: string;
  partnerName: string;
  isCurrentUser: boolean;
  membersCount: number;
  voiceOpen: boolean;
  onToggleVoice: () => void;
  onOpenRoom: () => void;
}) {
  const [urlInput, setUrlInput] = useState(room.video_url ?? "");
  const [driveInput, setDriveInput] = useState("");
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [screenTimeOpen, setScreenTimeOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytPlayerRef = useRef<YTPlayer | null>(null);
  const broadcastChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const [remoteAction, setRemoteAction] = useState<PlaybackEvent | null>(null);

  // Refs prevent the broadcast channel & Drive ping interval from restarting on every tick/chat
  const roomRef = useRef(room);
  const partnerNameRef = useRef(partnerName);
  useEffect(() => {
    roomRef.current = room;
  }, [room]);
  useEffect(() => {
    partnerNameRef.current = partnerName;
  }, [partnerName]);

  // Google Drive Live Screen Time Sharing state
  const [myDriveTime, setMyDriveTime] = useState<number>(room.position_seconds || 0);
  const [myDrivePlaying, setMyDrivePlaying] = useState<boolean>(room.is_playing || false);
  const myDriveTimeRef = useRef(myDriveTime);
  const myDrivePlayingRef = useRef(myDrivePlaying);
  useEffect(() => {
    myDriveTimeRef.current = myDriveTime;
  }, [myDriveTime]);
  useEffect(() => {
    myDrivePlayingRef.current = myDrivePlaying;
  }, [myDrivePlaying]);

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

  // Persistent broadcast channel — only reconnects if room.id or userId changes
  useEffect(() => {
    const ch = supabase.channel(`watch-playback-${room.id}`, {
      config: { broadcast: { self: false } },
    });

    ch.on("broadcast", { event: "playback_sync" }, ({ payload }) => {
      const event = payload as PlaybackEvent;
      if (!event || event.sender_id === userId) return;

      const current = roomRef.current;
      setRoom({
        ...current,
        is_playing: event.is_playing,
        position_seconds: event.position_seconds,
        last_sync_at: event.last_sync_at,
        video_url: event.video_url !== undefined ? event.video_url : current.video_url,
      });

      setRemoteAction(event);
    });

    ch.on("broadcast", { event: "drive_time_ping" }, ({ payload }) => {
      if (!payload || payload.sender_id === userId) return;
      setPartnerDriveState({
        time: Number(payload.time) || 0,
        isPlaying: Boolean(payload.is_playing),
        updatedAt: Number(payload.updated_at) || Date.now(),
      });
    });

    ch.on("broadcast", { event: "drive_action" }, ({ payload }) => {
      if (!payload || payload.sender_id === userId) return;
      const partner = partnerNameRef.current || "Partner";
      const t = Number(payload.time) || 0;
      if (payload.action === "pause") {
        toast.info(`⏸ ${partner} paused at ${formatTime(t)}`);
      } else if (payload.action === "play") {
        toast.info(`▶ ${partner} resumed at ${formatTime(t)}`);
      } else if (payload.action === "seek") {
        toast.info(`⏩ ${partner} jumped to ${formatTime(t)}`);
      }
      setPartnerDriveState({
        time: t,
        isPlaying: payload.action === "play" ? true : payload.action === "pause" ? false : Boolean(payload.is_playing),
        updatedAt: Date.now(),
      });
    });

    ch.subscribe();
    broadcastChannelRef.current = ch;

    return () => {
      supabase.removeChannel(ch);
      broadcastChannelRef.current = null;
    };
  }, [room.id, userId, setRoom]);

  // Dual-dispatch: fast realtime broadcast + persist to database
  const executeSync = useCallback(
    async (
      action: "play" | "pause" | "seek" | "change_video",
      patch: { is_playing?: boolean; position_seconds?: number; video_url?: string | null },
    ) => {
      const current = roomRef.current;
      const now = new Date().toISOString();
      const updatedIsPlaying = patch.is_playing !== undefined ? patch.is_playing : current.is_playing;
      const updatedPos = patch.position_seconds !== undefined ? patch.position_seconds : current.position_seconds;
      const updatedUrl = patch.video_url !== undefined ? patch.video_url : current.video_url;

      setRoom({
        ...current,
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
        .eq("id", current.id);
    },
    [userId, setRoom],
  );

  // Google Drive: local timer tick when playing
  useEffect(() => {
    if (!driveId || !myDrivePlaying) return;
    const interval = setInterval(() => {
      setMyDriveTime((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [driveId, myDrivePlaying]);

  // Google Drive: send screen-time ping reliably every 1.5s (never resets on tick!)
  const sendDrivePing = useCallback(
    (time: number, isPlaying: boolean) => {
      broadcastChannelRef.current?.send({
        type: "broadcast",
        event: "drive_time_ping",
        payload: {
          sender_id: userId,
          time,
          is_playing: isPlaying,
          updated_at: Date.now(),
        },
      });
    },
    [userId],
  );

  useEffect(() => {
    if (!driveId) return;
    sendDrivePing(myDriveTimeRef.current, myDrivePlayingRef.current);
    const interval = setInterval(() => {
      sendDrivePing(myDriveTimeRef.current, myDrivePlayingRef.current);
    }, 1500);
    return () => clearInterval(interval);
  }, [driveId, sendDrivePing]);

  const toggleDrivePlay = () => {
    const nextPlay = !myDrivePlayingRef.current;
    const t = myDriveTimeRef.current;
    setMyDrivePlaying(nextPlay);
    sendDrivePing(t, nextPlay);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: { sender_id: userId, action: nextPlay ? "play" : "pause", time: t, is_playing: nextPlay },
    });
  };

  const seekDriveRelative = (delta: number) => {
    const next = Math.max(0, myDriveTimeRef.current + delta);
    const playing = myDrivePlayingRef.current;
    setMyDriveTime(next);
    sendDrivePing(next, playing);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: { sender_id: userId, action: "seek", time: next, is_playing: playing },
    });
  };

  const matchPartnerDriveTime = () => {
    if (!partnerDriveState) return;
    const t = partnerDriveState.time;
    const playing = myDrivePlayingRef.current;
    setMyDriveTime(t);
    sendDrivePing(t, playing);
    toast.success(`Matched ${partnerName}'s time (${formatTime(t)})`);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: { sender_id: userId, action: "seek", time: t, is_playing: playing },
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

    const playing = myDrivePlayingRef.current;
    setMyDriveTime(seconds);
    sendDrivePing(seconds, playing);
    setSetDriveTimeOpen(false);
    setManualDriveTimeInput("");
    toast.success(`Set your time to ${formatTime(seconds)}`);
    broadcastChannelRef.current?.send({
      type: "broadcast",
      event: "drive_action",
      payload: { sender_id: userId, action: "seek", time: seconds, is_playing: playing },
    });
  };

  // HTML5 Video synchronization (direct .mp4 / Dropbox ?raw=1)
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
    setLinkDialogOpen(false);
    toast.success("Loaded video on both devices");
  };

  const handleDriveLoad = async () => {
    const input = driveInput.trim();
    if (!input) return;
    const extracted = parseDriveFileId(input) ?? input;
    const fullUrl = `https://drive.google.com/file/d/${extracted}/preview`;
    setMyDriveTime(0);
    setMyDrivePlaying(false);
    await executeSync("change_video", { video_url: fullUrl, position_seconds: 0, is_playing: false });
    setLinkDialogOpen(false);
    setDriveInput("");
    toast.success("Loaded Drive video on both devices");
  };
  // YouTube / Direct Play/Pause
  const togglePlay = () => {
    let current = roomRef.current.position_seconds;
    const nextPlay = !roomRef.current.is_playing;

    if (ytId && ytPlayerRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && !isNaN(t) && t > 0) current = t;
        if (nextPlay) ytPlayerRef.current.playVideo();
        else ytPlayerRef.current.pauseVideo();
      } catch {
        /* noop */
      }
    } else if (videoRef.current) {
      current = videoRef.current.currentTime;
      if (nextPlay) void videoRef.current.play().catch(() => {});
      else videoRef.current.pause();
    }

    executeSync(nextPlay ? "play" : "pause", { is_playing: nextPlay, position_seconds: current });
  };

  // YouTube / Direct Seeking
  const seekRelative = (delta: number) => {
    let current = roomRef.current.position_seconds;
    if (ytId && ytPlayerRef.current) {
      try {
        const t = ytPlayerRef.current.getCurrentTime();
        if (typeof t === "number" && !isNaN(t)) current = t;
      } catch {
        /* noop */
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

  // YouTube Catch Up button
  
  const catchUpToPartner = useCallback(async () => {
    const { data } = await supabase
      .from("watch_rooms")
      .select("position_seconds, is_playing, last_sync_at")
      .eq("id", roomRef.current.id)
      .single();

    if (data) {
      const elapsed = data.is_playing ? Math.max(0, (Date.now() - new Date(data.last_sync_at).getTime()) / 1000) : 0;
      const target = data.position_seconds + elapsed;
      if (ytPlayerRef.current) ytPlayerRef.current.seekTo(target, true);
      if (videoRef.current) videoRef.current.currentTime = target;
      await executeSync("seek", { position_seconds: target, is_playing: data.is_playing });
      toast.success(`Synced to ${formatTime(target)}`);
    }
  }, [executeSync]);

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
            } catch {
        /* noop */
      }
    }
  }, [room.video_url, room.position_seconds, driveId, myDriveTime]);
    
  const driveDiff = partnerDriveState ? Math.round(partnerDriveState.time - myDriveTime) : null;

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-border/50 bg-card/95 backdrop-blur-xl transition-all"
      style={{ boxShadow: "var(--shadow-card)" }}
    >
      {/* Large Edge-to-Edge Video Container */}
      <div className="watch-video-frame relative aspect-video w-full overflow-hidden bg-black">
        {!room.video_url ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center text-xs text-muted-foreground">
            <Tv className="h-8 w-8 text-primary opacity-50" />
            <span>Tap <b>Video Link</b> below to load a YouTube or Google Drive video.</span>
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

      {/* Compact single-row action buttons under the video */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Video Link button */}
          <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-[11px]">
                <Link2 className="mr-1 h-3 w-3 text-primary" /> Link
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md rounded-3xl">
              <DialogHeader>
                <DialogTitle className="font-serif text-lg">Load Video</DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground">
                  Paste a YouTube link (auto-synced) or a Google Drive link (with live Screen Time sharing).
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 pt-1">
                <div className="space-y-2">
                  <div className="text-xs font-medium text-foreground">YouTube or direct video link</div>
                  <div className="flex gap-2">
                    <Input
                      value={urlInput}
                      onChange={(e) => setUrlInput(e.target.value)}
                      placeholder="Paste YouTube, Drive or .mp4 link"
                      className="rounded-full text-xs"
                    />
                    <Button onClick={setUrl} size="sm" className="shrink-0 rounded-full">
                      Load
                    </Button>
                  </div>
                </div>

                <div className="space-y-2 rounded-2xl border border-primary/20 bg-primary/5 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <HardDrive className="h-4 w-4 text-primary" /> Google Drive Video
                  </div>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Share the file in Drive as <b>"Anyone with the link can view"</b>, then paste it below.
                  </p>
                  <div className="flex gap-2">
                    <Input
                      value={driveInput}
                      onChange={(e) => setDriveInput(e.target.value)}
                      placeholder="https://drive.google.com/file/d/.../view"
                      className="rounded-full text-xs"
                    />
                    <Button onClick={handleDriveLoad} size="sm" className="shrink-0 rounded-full">
                      Load
                    </Button>
                  </div>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          {/* Drive-only Screen Time button (opens the Screen Time card) */}
          {driveId && (
            <Dialog open={screenTimeOpen} onOpenChange={setScreenTimeOpen}>
              <DialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 rounded-full border-primary/40 px-2.5 text-[11px] text-primary"
                >
                  <Clock className="mr-1 h-3 w-3" /> Screen Time
                </Button>
              </DialogTrigger>
              <DialogContent className="max-w-sm rounded-3xl">
                <DialogHeader>
                  <DialogTitle className="flex items-center gap-2 font-serif text-lg">
          
                               <Clock className="h-4 w-4 text-primary" /> Screen Time Sharing </DialogTitle> <DialogDescription className="text-xs"> Google Drive blocks automatic sync — use this card to match timestamps together. </DialogDescription> </DialogHeader> <div className="space-y-3 pt-1"> <div className="grid grid-cols-2 gap-2 text-center"> <div className="rounded-xl border border-border/50 bg-background/60 p-2.5"> <div className="text-[10px] uppercase tracking-wider text-muted-foreground">My Screen</div> <div className="flex items-center justify-center gap-1.5 font-mono text-lg font-bold text-primary"> {formatTime(myDriveTime)} <span className={`inline-block h-2 w-2 rounded-full ${ myDrivePlaying ? "animate-pulse bg-emerald-400" : "bg-amber-400" }`} /> </div> <div className="text-[10px] text-muted-foreground"> {myDrivePlaying ? "Playing" : "Paused"} </div> </div> <div className="rounded-xl border border-border/50 bg-background/60 p-2.5"> <div className="text-[10px] uppercase tracking-wider text-muted-foreground"> {partnerName}'s Screen </div> <div className="flex items-center justify-center gap-1.5 font-mono text-lg font-bold text-foreground"> {partnerDriveState ? formatTime(partnerDriveState.time) : "--:--"} {partnerDriveState && ( <span className={`inline-block h-2 w-2 rounded-full ${ partnerDriveState.isPlaying ? "animate-pulse bg-emerald-400" : "bg-amber-400" }`} /> )} </div> <div className="text-[10px] text-muted-foreground"> {partnerDriveState ? (partnerDriveState.isPlaying ? "Playing" : "Paused") : "Connecting..."} </div> </div> </div> {partnerDriveState ? ( <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-background/80 px-3 py-2 text-xs"> {Math.abs(driveDiff ?? 0) <= 2 ? ( <span className="font-medium text-emerald-400">🟢 In sync (within 2s)</span> ) : (driveDiff ?? 0) > 2 ? ( <span className="font-medium text-amber-300"> ⚡ {partnerName} is {driveDiff}s ahead </span> ) : ( <span className="font-medium text-sky-300"> ⏳ You are {Math.abs(driveDiff ?? 0)}s ahead </span> )} {Math.abs(driveDiff ?? 0) > 2 && ( <Button size="sm" variant="secondary" onClick={matchPartnerDriveTime} className="h-6 rounded-full px-2.5 text-[11px] font-medium text-primary" > <Zap className="mr-1 h-3 w-3" /> Match ({formatTime(partnerDriveState.time)}) </Button> )} </div> ) : ( <div className="text-center text-[11px] text-muted-foreground"> Waiting for {partnerName} to open this room... </div> )} <div className="flex flex-wrap items-center justify-center gap-1.5"> <Button variant="outline" size="sm" onClick={() => seekDriveRelative(-60)} className="h-7 rounded-full px-2 text-xs"> -1m </Button> <Button variant="outline" size="sm" onClick={() => seekDriveRelative(-10)} className="h-7 rounded-full px-2 text-xs"> -10s </Button> <Button size="sm" onClick={toggleDrivePlay} className="btn-romantic h-7 rounded-full px-3 text-xs font-medium"> {myDrivePlaying ? <Pause className="mr-1 h-3.5 w-3.5" /> : <Play className="mr-1 h-3.5 w-3.5" />} {myDrivePlaying ? "Pause" : "Play"} </Button> <Button variant="outline" size="sm" onClick={() => seekDriveRelative(10)} className="h-7 rounded-full px-2 text-xs"> +10s </Button> <Button variant="outline" size="sm" onClick={() => seekDriveRelative(60)} className="h-7 rounded-full px-2 text-xs"> +1m </Button> <Dialog open={setDriveTimeOpen} onOpenChange={setSetDriveTimeOpen}> <DialogTrigger asChild> <Button variant="outline" size="sm" className="h-7 rounded-full px-2.5 text-xs"> Set Time </Button> </DialogTrigger> <DialogContent className="max-w-xs rounded-2xl"> <DialogHeader> <DialogTitle className="font-serif text-base">Set Your Timestamp</DialogTitle> <DialogDescription className="text-xs"> Enter where you are on Drive (e.g. <code>14:20</code> or <code>860</code>). </DialogDescription> </DialogHeader> <div className="space-y-3 pt-2"> <Input value={manualDriveTimeInput} onChange={(e) => setManualDriveTimeInput(e.target.value)} placeholder="mm:ss or seconds" className="rounded-full text-xs" /> <Button onClick={applyManualDriveTime} className="w-full rounded-full"> Update My Time </Button> </div> </DialogContent> </Dialog> </div> </div> </DialogContent> </Dialog> )} {/* Voice Call toggle button */} <Button variant={voiceOpen ? "secondary" : "outline"} size="sm" onClick={onToggleVoice} className="h-7 rounded-full px-2.5 text-[11px]" > <Phone className="mr-1 h-3 w-3 text-primary" /> Voice </Button> {/* Room button (code + connection dot) */} <Button variant="outline" size="sm" onClick={onOpenRoom} className="h-7 rounded-full px-2.5 text-[11px]" > <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${ membersCount >= 2 ? "animate-pulse bg-emerald-400" : "bg-amber-400" }`} /> {room.code} </Button> </div> {/* Compact inline YouTube sync controls (only for YouTube videos) */} {ytId && ( <div className="flex items-center gap-1"> <Button variant="ghost" size="sm" onClick={() => seekRelative(-10)} className="h-7 rounded-full px-2 text-[11px]"> -10s </Button> <Button size="sm" onClick={togglePlay} className="btn-romantic h-7 rounded-full px-3 text-[11px] font-medium"> {room.is_playing ? <Pause className="mr-1 h-3 w-3" /> : <Play className="mr-1 h-3 w-3" />} {room.is_playing ? "Pause" : "Play"} </Button> <Button variant="ghost" size="sm" onClick={() => seekRelative(10)} className="h-7 rounded-full px-2 text-[11px]"> +10s </Button> <Button variant="secondary" size="sm" onClick={catchUpToPartner} className="h-7 rounded-full px-2.5 text-[11px] text-primary"> Sync </Button> </div> )} </div> </div> ); }
 




        
    
        
           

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
    const roomRef = useRef(room);
  useEffect(() => {
    roomRef.current = room;
  }, [room]);
  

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
            const latestRoom = roomRef.current;
            const safeTime = curTime > 0 ? curTime : latestRoom.position_seconds;

            // 1 = PLAYING, 2 = PAUSED
            if (data === 1 && !latestRoom.is_playing) {
              onLocalAction("play", safeTime);
            } else if (data === 2 && latestRoom.is_playing) {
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
    return <div ref={containerRef} className="h-full w-full" />;
}

          
          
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
