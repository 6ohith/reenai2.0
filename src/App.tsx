import React, { useState, useEffect, useRef } from 'react';
import { 
  MessageSquare, 
  Shield, 
  Users, 
  Send, 
  LogOut, 
  AlertTriangle, 
  CheckCircle2, 
  XCircle,
  Settings,
  User as UserIcon,
  Search,
  Hash,
  Clock,
  Ban,
  Unlock,
  Edit3,
  Github,
  ExternalLink
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import socket from './lib/socket';
import { moderateMessage } from './lib/gemini';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Types ---
interface User {
  id: number;
  username: string;
  role: 'user' | 'admin';
  banned: number;
  github_token?: string;
}

interface Room {
  id: number;
  name: string;
  topic: string;
}

interface Message {
  id: number;
  room_id: number;
  user_id: number;
  username: string;
  content: string;
  timestamp: string;
  status: 'approved' | 'blocked' | 'warning';
}

interface FlaggedMessage extends Message {
  room_name: string;
  reason: string;
}

// --- Main App Component ---
export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [activeRoom, setActiveRoom] = useState<Room | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [inputText, setInputText] = useState('');
  const [isAdminView, setIsAdminView] = useState(false);
  const [flaggedMessages, setFlaggedMessages] = useState<FlaggedMessage[]>([]);
  const [isModerating, setIsModerating] = useState(false);
  const [typingUsers, setTypingUsers] = useState<string[]>([]);
  const [alert, setAlert] = useState<{ type: 'error' | 'success' | 'warning', message: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'GITHUB_AUTH_SUCCESS') {
        setAlert({ type: 'success', message: 'GitHub connected successfully!' });
        // Refresh user data to get token
        handleLogin(user?.username || '');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [user]);

  useEffect(() => {
    if (user) {
      fetchRooms();
    }
  }, [user]);

  useEffect(() => {
    if (activeRoom) {
      fetchMessages(activeRoom.id);
      socket.emit('join_room', activeRoom.id);
    }
  }, [activeRoom]);

  useEffect(() => {
    socket.on('message_received', (msg: Message) => {
      if (activeRoom && msg.room_id === activeRoom.id) {
        setMessages(prev => [...prev, msg]);
      }
    });

    socket.on('moderation_alert', (data: { status: string, reason: string, content: string }) => {
      setAlert({
        type: data.status === 'blocked' ? 'error' : 'warning',
        message: `Message ${data.status}: ${data.reason}. "${data.content}"`
      });
      setTimeout(() => setAlert(null), 5000);
    });

    socket.on('user_typing', (data: { username: string, isTyping: boolean, roomId: number }) => {
      if (activeRoom && data.roomId === activeRoom.id) {
        setTypingUsers(prev => {
          if (data.isTyping) {
            return prev.includes(data.username) ? prev : [...prev, data.username];
          } else {
            return prev.filter(u => u !== data.username);
          }
        });
      }
    });

    return () => {
      socket.off('message_received');
      socket.off('moderation_alert');
      socket.off('user_typing');
    };
  }, [activeRoom]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  const fetchRooms = async () => {
    const res = await fetch('/api/rooms');
    const data = await res.json();
    setRooms(data);
    if (data.length > 0 && !activeRoom) setActiveRoom(data[0]);
  };

  const fetchMessages = async (roomId: number) => {
    const res = await fetch(`/api/messages/${roomId}`);
    const data = await res.json();
    setMessages(data);
  };

  const fetchFlagged = async () => {
    const res = await fetch('/api/admin/flagged');
    const data = await res.json();
    setFlaggedMessages(data);
  };

  const handleLogin = async (username: string) => {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username })
    });
    const data = await res.json();
    if (res.ok) {
      setUser(data);
    } else {
      setAlert({ type: 'error', message: data.error });
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputText.trim() || !user || !activeRoom || isModerating) return;

    setIsModerating(true);
    const moderation = await moderateMessage(inputText, activeRoom.topic);
    setIsModerating(false);

    socket.emit('send_message', {
      roomId: activeRoom.id,
      userId: user.id,
      content: inputText,
      status: moderation.allowed ? 'approved' : 'blocked',
      reason: moderation.reason
    });

    setInputText('');
    socket.emit('typing', { username: user.username, isTyping: false, roomId: activeRoom.id });
  };

  const handleTyping = (e: React.ChangeEvent<HTMLInputElement>) => {
    setInputText(e.target.value);
    if (user && activeRoom) {
      socket.emit('typing', { username: user.username, isTyping: e.target.value.length > 0, roomId: activeRoom.id });
    }
  };

  const toggleAdmin = () => {
    if (isAdminView) {
      setIsAdminView(false);
    } else {
      setIsAdminView(true);
      fetchFlagged();
    }
  };

  const handleGitHubConnect = async () => {
    if (!user) return;
    const res = await fetch(`/api/auth/github/url?userId=${user.id}`);
    const { url } = await res.json();
    window.open(url, 'github_oauth', 'width=600,height=700');
  };

  const handlePostToGitHub = async (msg: FlaggedMessage) => {
    if (!user) return;
    const repo = prompt("Enter GitHub repository (e.g., owner/repo):");
    if (!repo) return;

    const res = await fetch('/api/github/post-issue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: user.id,
        repo,
        title: `Moderation Report: ${msg.reason} in #${msg.room_name}`,
        body: `**User:** ${msg.username}\n**Message:** ${msg.content}\n**AI Reason:** ${msg.reason}\n**Timestamp:** ${msg.timestamp}`
      })
    });

    if (res.ok) {
      setAlert({ type: 'success', message: 'Report posted to GitHub Issues!' });
    } else {
      const data = await res.json();
      setAlert({ type: 'error', message: data.error || 'Failed to post to GitHub' });
    }
  };

  if (!user) {
    return <LoginPage onLogin={handleLogin} alert={alert} />;
  }

  return (
    <div className="flex h-screen bg-[#0F172A] text-slate-200 font-sans overflow-hidden">
      {/* Sidebar */}
      <div className="w-72 bg-[#1E293B] border-r border-slate-700/50 flex flex-col">
        <div className="p-6 border-b border-slate-700/50 flex items-center gap-3">
          <div className="w-10 h-10 bg-indigo-500 rounded-xl flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <Shield className="text-white w-6 h-6" />
          </div>
          <div>
            <h1 className="font-bold text-lg tracking-tight">Reenai AI</h1>
            <p className="text-xs text-slate-400 font-medium uppercase tracking-wider">Smart Guard</p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-6">
          <div>
            <h2 className="px-2 mb-3 text-xs font-semibold text-slate-500 uppercase tracking-widest">Chat Rooms</h2>
            <div className="space-y-1">
              {rooms.map(room => (
                <button
                  key={room.id}
                  onClick={() => { setActiveRoom(room); setIsAdminView(false); }}
                  className={cn(
                    "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 group",
                    activeRoom?.id === room.id && !isAdminView
                      ? "bg-indigo-500/10 text-indigo-400 border border-indigo-500/20"
                      : "hover:bg-slate-800 text-slate-400 border border-transparent"
                  )}
                >
                  <Hash className={cn("w-4 h-4", activeRoom?.id === room.id ? "text-indigo-400" : "text-slate-500 group-hover:text-slate-400")} />
                  <span className="font-medium text-sm">{room.name}</span>
                </button>
              ))}
            </div>
          </div>

          {user.role === 'admin' && (
            <div>
              <h2 className="px-2 mb-3 text-xs font-semibold text-slate-500 uppercase tracking-widest">Administration</h2>
              <button
                onClick={toggleAdmin}
                className={cn(
                  "w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200",
                  isAdminView
                    ? "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                    : "hover:bg-slate-800 text-slate-400 border border-transparent"
                )}
              >
                <Shield className="w-4 h-4" />
                <span className="font-medium text-sm">Mod Dashboard</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-4 border-t border-slate-700/50 bg-slate-800/30">
          <div className="flex items-center gap-3 px-2 py-2">
            <div className="w-9 h-9 bg-slate-700 rounded-full flex items-center justify-center border border-slate-600">
              <UserIcon className="w-5 h-5 text-slate-400" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold truncate">{user.username}</p>
              <p className="text-[10px] text-slate-500 uppercase font-bold tracking-tighter">{user.role}</p>
            </div>
            <button 
              onClick={() => window.location.reload()}
              className="p-2 hover:bg-slate-700 rounded-lg text-slate-400 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 flex flex-col relative">
        {alert && (
          <motion.div 
            initial={{ opacity: 0, y: -20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -20 }}
            className={cn(
              "absolute top-4 left-1/2 -translate-x-1/2 z-50 px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-3 border backdrop-blur-md",
              alert.type === 'error' ? "bg-rose-500/90 border-rose-400 text-white" : 
              alert.type === 'warning' ? "bg-amber-500/90 border-amber-400 text-white" : 
              "bg-emerald-500/90 border-emerald-400 text-white"
            )}
          >
            {alert.type === 'error' ? <XCircle className="w-5 h-5" /> : 
             alert.type === 'warning' ? <AlertTriangle className="w-5 h-5" /> : 
             <CheckCircle2 className="w-5 h-5" />}
            <span className="font-medium">{alert.message}</span>
          </motion.div>
        )}

        {isAdminView ? (
          <AdminDashboard 
            flaggedMessages={flaggedMessages} 
            onRefresh={fetchFlagged}
            rooms={rooms}
            user={user}
            onGitHubConnect={handleGitHubConnect}
            onPostToGitHub={handlePostToGitHub}
            onUpdateTopic={async (id, topic) => {
              await fetch('/api/admin/room-topic', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ roomId: id, topic })
              });
              fetchRooms();
            }}
          />
        ) : activeRoom ? (
          <>
            {/* Chat Header */}
            <div className="h-20 border-b border-slate-700/50 flex items-center justify-between px-8 bg-[#0F172A]/80 backdrop-blur-md sticky top-0 z-10">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-indigo-500/10 rounded-2xl flex items-center justify-center border border-indigo-500/20">
                  <Hash className="text-indigo-400 w-6 h-6" />
                </div>
                <div>
                  <h2 className="font-bold text-xl">{activeRoom.name}</h2>
                  <p className="text-sm text-slate-400 flex items-center gap-2">
                    <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full animate-pulse"></span>
                    Topic: {activeRoom.topic}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="flex -space-x-2">
                  {[1, 2, 3].map(i => (
                    <div key={i} className="w-8 h-8 rounded-full border-2 border-[#0F172A] bg-slate-700 flex items-center justify-center text-[10px] font-bold">
                      {String.fromCharCode(64 + i)}
                    </div>
                  ))}
                </div>
                <button className="p-2 hover:bg-slate-800 rounded-xl text-slate-400 transition-colors">
                  <Settings className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Messages Area */}
            <div 
              ref={scrollRef}
              className="flex-1 overflow-y-auto p-8 space-y-6 scroll-smooth"
            >
              {messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-slate-500 space-y-4">
                  <div className="w-20 h-20 bg-slate-800/50 rounded-full flex items-center justify-center">
                    <MessageSquare className="w-10 h-10 opacity-20" />
                  </div>
                  <p className="font-medium italic">No messages yet. Start the conversation!</p>
                </div>
              ) : (
                messages.map((msg, idx) => (
                  <MessageBubble 
                    key={msg.id} 
                    message={msg} 
                    isOwn={msg.user_id === user.id} 
                    showAvatar={idx === 0 || messages[idx-1].user_id !== msg.user_id}
                  />
                ))
              )}
              {typingUsers.length > 0 && (
                <div className="flex items-center gap-2 text-xs text-slate-500 font-medium animate-pulse">
                  <div className="flex gap-1">
                    <span className="w-1 h-1 bg-slate-500 rounded-full animate-bounce"></span>
                    <span className="w-1 h-1 bg-slate-500 rounded-full animate-bounce [animation-delay:0.2s]"></span>
                    <span className="w-1 h-1 bg-slate-500 rounded-full animate-bounce [animation-delay:0.4s]"></span>
                  </div>
                  {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
                </div>
              )}
            </div>

            {/* Input Area */}
            <div className="p-6 bg-[#0F172A]">
              <form 
                onSubmit={handleSendMessage}
                className="relative max-w-4xl mx-auto"
              >
                <div className="absolute left-4 top-1/2 -translate-y-1/2 flex items-center gap-2">
                  <div className={cn(
                    "w-2 h-2 rounded-full",
                    isModerating ? "bg-amber-500 animate-pulse" : "bg-emerald-500"
                  )}></div>
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-tighter">
                    {isModerating ? "AI Checking..." : "AI Protected"}
                  </span>
                </div>
                <input
                  type="text"
                  value={inputText}
                  onChange={handleTyping}
                  placeholder={`Message #${activeRoom.name}...`}
                  className="w-full bg-[#1E293B] border border-slate-700/50 rounded-2xl py-4 pl-32 pr-16 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500/50 transition-all text-slate-200 placeholder:text-slate-500"
                />
                <button
                  type="submit"
                  disabled={!inputText.trim() || isModerating}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-12 h-12 bg-indigo-500 hover:bg-indigo-600 disabled:bg-slate-700 disabled:opacity-50 text-white rounded-xl flex items-center justify-center transition-all shadow-lg shadow-indigo-500/20 active:scale-95"
                >
                  <Send className="w-5 h-5" />
                </button>
              </form>
              <p className="text-center mt-3 text-[10px] text-slate-500 font-medium tracking-wide">
                All messages are moderated by Google Gemini AI for safety and topic relevance.
              </p>
            </div>
          </>
        ) : (
          <div className="flex-1 flex items-center justify-center">
            <p className="text-slate-500">Select a room to start chatting</p>
          </div>
        )}
      </div>
    </div>
  );
}

// --- Sub-components ---

function LoginPage({ onLogin, alert }: { onLogin: (u: string) => void, alert: any }) {
  const [username, setUsername] = useState('');

  return (
    <div className="min-h-screen bg-[#0F172A] flex items-center justify-center p-6 relative overflow-hidden">
      {/* Background blobs */}
      <div className="absolute top-0 left-0 w-full h-full overflow-hidden pointer-events-none">
        <div className="absolute -top-24 -left-24 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl"></div>
        <div className="absolute -bottom-24 -right-24 w-96 h-96 bg-rose-500/10 rounded-full blur-3xl"></div>
      </div>

      <motion.div 
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        className="w-full max-w-md bg-[#1E293B] border border-slate-700/50 rounded-3xl p-10 shadow-2xl relative z-10"
      >
        <div className="flex flex-col items-center mb-10">
          <div className="w-20 h-20 bg-indigo-500 rounded-3xl flex items-center justify-center shadow-2xl shadow-indigo-500/40 mb-6 rotate-3">
            <Shield className="text-white w-10 h-10" />
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Welcome Back</h1>
          <p className="text-slate-400 mt-2 font-medium">Join the educational community</p>
        </div>

        {alert && (
          <div className="mb-6 p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-400 text-sm font-medium flex items-center gap-3">
            <AlertTriangle className="w-5 h-5" />
            {alert.message}
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); onLogin(username); }} className="space-y-6">
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 ml-1">Username</label>
            <div className="relative">
              <UserIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-slate-500" />
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter your username..."
                className="w-full bg-slate-900 border border-slate-700 rounded-2xl py-4 pl-12 pr-4 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500 transition-all text-white placeholder:text-slate-600"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            className="w-full bg-indigo-500 hover:bg-indigo-600 text-white font-bold py-4 rounded-2xl transition-all shadow-xl shadow-indigo-500/20 active:scale-[0.98]"
          >
            Enter Platform
          </button>
        </form>

        <div className="mt-10 pt-8 border-t border-slate-700/50 text-center">
          <p className="text-xs text-slate-500 font-medium">
            By entering, you agree to our community guidelines and AI-moderated topic enforcement.
          </p>
        </div>
      </motion.div>
    </div>
  );
}

interface MessageBubbleProps {
  message: Message;
  isOwn: boolean;
  showAvatar: boolean;
  key?: any;
}

function MessageBubble({ message, isOwn, showAvatar }: MessageBubbleProps) {
  return (
    <motion.div 
      initial={{ opacity: 0, x: isOwn ? 20 : -20 }}
      animate={{ opacity: 1, x: 0 }}
      className={cn(
        "flex gap-4",
        isOwn ? "flex-row-reverse" : "flex-row"
      )}
    >
      {showAvatar ? (
        <div className={cn(
          "w-10 h-10 rounded-2xl flex items-center justify-center text-sm font-bold shadow-lg shrink-0",
          isOwn ? "bg-indigo-500 text-white" : "bg-slate-700 text-slate-300"
        )}>
          {message.username[0].toUpperCase()}
        </div>
      ) : (
        <div className="w-10 shrink-0"></div>
      )}

      <div className={cn(
        "flex flex-col max-w-[70%]",
        isOwn ? "items-end" : "items-start"
      )}>
        {showAvatar && (
          <div className="flex items-center gap-2 mb-1 px-1">
            <span className="text-xs font-bold text-slate-300">{message.username}</span>
            <span className="text-[10px] text-slate-500 font-medium">{new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
        )}
        <div className={cn(
          "px-5 py-3 rounded-2xl text-sm leading-relaxed shadow-sm",
          isOwn 
            ? "bg-indigo-500 text-white rounded-tr-none" 
            : "bg-[#1E293B] text-slate-200 border border-slate-700/50 rounded-tl-none"
        )}>
          {message.content}
        </div>
      </div>
    </motion.div>
  );
}

function AdminDashboard({ flaggedMessages, onRefresh, rooms, onUpdateTopic, user, onGitHubConnect, onPostToGitHub }: { 
  flaggedMessages: FlaggedMessage[], 
  onRefresh: () => void,
  rooms: Room[],
  onUpdateTopic: (id: number, topic: string) => void,
  user: User,
  onGitHubConnect: () => void,
  onPostToGitHub: (msg: FlaggedMessage) => void
}) {
  const [editingRoom, setEditingRoom] = useState<number | null>(null);
  const [newTopic, setNewTopic] = useState('');

  return (
    <div className="flex-1 flex flex-col bg-[#0F172A] overflow-hidden">
      <div className="h-20 border-b border-slate-700/50 flex items-center justify-between px-8 bg-[#0F172A]/80 backdrop-blur-md">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 bg-rose-500/10 rounded-2xl flex items-center justify-center border border-rose-500/20">
            <Shield className="text-rose-400 w-6 h-6" />
          </div>
          <div>
            <h2 className="font-bold text-xl">Moderation Dashboard</h2>
            <p className="text-sm text-slate-400">Manage community safety and topics</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {!user.github_token ? (
            <button 
              onClick={onGitHubConnect}
              className="flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-black rounded-xl text-sm font-bold transition-all border border-slate-700 text-white"
            >
              <Github className="w-4 h-4" />
              Connect GitHub
            </button>
          ) : (
            <div className="flex items-center gap-2 px-4 py-2 bg-emerald-500/10 rounded-xl text-xs font-bold border border-emerald-500/20 text-emerald-400">
              <Github className="w-4 h-4" />
              GitHub Connected
            </div>
          )}
          <button 
            onClick={onRefresh}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 rounded-xl text-sm font-bold transition-colors border border-slate-700"
          >
            Refresh Data
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-8 space-y-10">
        {/* Room Management */}
        <section>
          <div className="flex items-center gap-3 mb-6">
            <Edit3 className="w-5 h-5 text-indigo-400" />
            <h3 className="text-lg font-bold">Room Topic Management</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {rooms.map(room => (
              <div key={room.id} className="bg-[#1E293B] border border-slate-700/50 rounded-2xl p-6 shadow-sm">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="font-bold text-indigo-400">#{room.name}</h4>
                  <button 
                    onClick={() => {
                      if (editingRoom === room.id) {
                        onUpdateTopic(room.id, newTopic);
                        setEditingRoom(null);
                      } else {
                        setEditingRoom(room.id);
                        setNewTopic(room.topic);
                      }
                    }}
                    className="p-2 hover:bg-slate-700 rounded-lg text-slate-400 transition-colors"
                  >
                    {editingRoom === room.id ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Edit3 className="w-4 h-4" />}
                  </button>
                </div>
                {editingRoom === room.id ? (
                  <textarea
                    value={newTopic}
                    onChange={(e) => setNewTopic(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-sm text-slate-300 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                    rows={3}
                  />
                ) : (
                  <p className="text-sm text-slate-400 leading-relaxed">{room.topic}</p>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Flagged Messages */}
        <section>
          <div className="flex items-center gap-3 mb-6">
            <AlertTriangle className="w-5 h-5 text-rose-400" />
            <h3 className="text-lg font-bold">AI Flagged Messages</h3>
          </div>
          <div className="bg-[#1E293B] border border-slate-700/50 rounded-2xl overflow-hidden shadow-sm">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-800/50 border-b border-slate-700/50">
                  <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-widest">User</th>
                  <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-widest">Room</th>
                  <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-widest">Message</th>
                  <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-widest">AI Reason</th>
                  <th className="px-6 py-4 text-xs font-bold text-slate-500 uppercase tracking-widest">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-700/50">
                {flaggedMessages.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-12 text-center text-slate-500 italic">
                      No flagged messages found. The community is safe!
                    </td>
                  </tr>
                ) : (
                  flaggedMessages.map(msg => (
                    <tr key={msg.id} className="hover:bg-slate-800/30 transition-colors">
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 bg-slate-700 rounded-lg flex items-center justify-center text-xs font-bold">
                            {msg.username[0].toUpperCase()}
                          </div>
                          <span className="text-sm font-semibold">{msg.username}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <span className="text-xs font-bold text-indigo-400 bg-indigo-500/10 px-2 py-1 rounded-md border border-indigo-500/20">
                          #{msg.room_name}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <p className="text-sm text-slate-300 max-w-xs truncate">{msg.content}</p>
                      </td>
                      <td className="px-6 py-4">
                        <span className={cn(
                          "text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded-md border",
                          msg.reason === 'toxic' ? "bg-rose-500/10 text-rose-400 border-rose-500/20" :
                          msg.reason === 'offtopic' ? "bg-amber-500/10 text-amber-400 border-amber-500/20" :
                          "bg-slate-500/10 text-slate-400 border-slate-500/20"
                        )}>
                          {msg.reason}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          <button 
                            onClick={() => onPostToGitHub(msg)}
                            disabled={!user.github_token}
                            className="p-2 hover:bg-indigo-500/10 rounded-lg text-indigo-400 transition-colors group relative disabled:opacity-30"
                          >
                            <Github className="w-4 h-4" />
                            <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 bg-slate-800 text-[10px] rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">Post to GitHub</span>
                          </button>
                          <button 
                            onClick={async () => {
                              await fetch('/api/admin/ban', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ userId: msg.user_id, ban: true })
                              });
                              onRefresh();
                            }}
                            className="p-2 hover:bg-rose-500/10 rounded-lg text-rose-400 transition-colors group relative"
                          >
                            <Ban className="w-4 h-4" />
                            <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 bg-slate-800 text-[10px] rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">Ban User</span>
                          </button>
                          <button className="p-2 hover:bg-emerald-500/10 rounded-lg text-emerald-400 transition-colors group relative">
                            <CheckCircle2 className="w-4 h-4" />
                            <span className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 px-2 py-1 bg-slate-800 text-[10px] rounded opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap">Approve</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
