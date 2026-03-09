import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import path from "path";
import { fileURLToPath } from "url";
import fetch from "node-fetch";
import fs from "fs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database("chat.db");

// Initialize Database
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE,
    role TEXT DEFAULT 'user',
    banned INTEGER DEFAULT 0,
    github_token TEXT
  );

  CREATE TABLE IF NOT EXISTS rooms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE,
    topic TEXT
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_id INTEGER,
    user_id INTEGER,
    content TEXT,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'approved',
    reason TEXT,
    FOREIGN KEY(room_id) REFERENCES rooms(id),
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
`);

// Seed initial rooms if empty
const roomCount = db.prepare("SELECT COUNT(*) as count FROM rooms").get() as { count: number };
if (roomCount.count === 0) {
  const insertRoom = db.prepare("INSERT INTO rooms (name, topic) VALUES (?, ?)");
  insertRoom.run("Python Learning", "Python programming language, syntax, libraries, and best practices.");
  insertRoom.run("Machine Learning", "AI, machine learning algorithms, data science, and neural networks.");
  insertRoom.run("UI/UX Design", "User interface design, user experience, Figma, and design principles.");
}

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
    },
  });

  app.use(express.json());

  app.get("/api/ping", (req, res) => {
    res.json({ status: "ok", time: new Date().toISOString() });
  });

  // API Routes
  app.post("/api/login", (req, res) => {
    const { username } = req.body;
    if (!username) return res.status(400).json({ error: "Username required" });

    let user = db.prepare("SELECT * FROM users WHERE username = ?").get(username) as any;
    if (!user) {
      const info = db.prepare("INSERT INTO users (username, role) VALUES (?, ?)").run(username, username === 'admin' ? 'admin' : 'user');
      user = { id: info.lastInsertRowid, username, role: username === 'admin' ? 'admin' : 'user', banned: 0 };
    }

    if (user.banned) {
      return res.status(403).json({ error: "User is banned" });
    }

    res.json(user);
  });

  // GitHub OAuth Endpoints
  app.get("/api/auth/github/url", (req, res) => {
    const params = new URLSearchParams({
      client_id: process.env.GITHUB_CLIENT_ID || "",
      redirect_uri: `${process.env.APP_URL}/auth/github/callback`,
      scope: "repo gist",
      state: req.query.userId as string
    });
    res.json({ url: `https://github.com/login/oauth/authorize?${params}` });
  });

  app.get("/auth/github/callback", async (req, res) => {
    const { code, state: userId } = req.query;
    
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        code
      })
    });
    
    const tokenData = await tokenRes.json() as any;
    
    if (tokenData.access_token) {
      db.prepare("UPDATE users SET github_token = ? WHERE id = ?").run(tokenData.access_token, userId);
    }

    res.send(`
      <html>
        <body>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'GITHUB_AUTH_SUCCESS' }, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
          <p>GitHub connected! Closing window...</p>
        </body>
      </html>
    `);
  });

  app.post("/api/github/post-issue", async (req, res) => {
    const { userId, repo, title, body } = req.body;
    const user = db.prepare("SELECT github_token FROM users WHERE id = ?").get(userId) as any;
    
    if (!user?.github_token) return res.status(401).json({ error: "GitHub not connected" });

    const ghRes = await fetch(`https://api.github.com/repos/${repo}/issues`, {
      method: "POST",
      headers: {
        Authorization: `token ${user.github_token}`,
        Accept: "application/vnd.github.v3+json",
        "User-Agent": "Reenai-AI-Chat"
      },
      body: JSON.stringify({ title, body })
    });

    const data = await ghRes.json();
    res.json(data);
  });

  app.get("/api/rooms", (req, res) => {
    const rooms = db.prepare("SELECT * FROM rooms").all();
    res.json(rooms);
  });

  app.get("/api/messages/:roomId", (req, res) => {
    const messages = db.prepare(`
      SELECT m.*, u.username 
      FROM messages m 
      JOIN users u ON m.user_id = u.id 
      WHERE m.room_id = ? AND m.status = 'approved'
      ORDER BY m.timestamp ASC
    `).all(req.params.roomId);
    res.json(messages);
  });

  app.get("/api/admin/flagged", (req, res) => {
    const flagged = db.prepare(`
      SELECT m.*, u.username, r.name as room_name 
      FROM messages m 
      JOIN users u ON m.user_id = u.id 
      JOIN rooms r ON m.room_id = r.id
      WHERE m.status != 'approved'
      ORDER BY m.timestamp DESC
    `).all();
    res.json(flagged);
  });

  app.post("/api/admin/ban", (req, res) => {
    const { userId, ban } = req.body;
    db.prepare("UPDATE users SET banned = ? WHERE id = ?").run(ban ? 1 : 0, userId);
    res.json({ success: true });
  });

  app.post("/api/admin/room-topic", (req, res) => {
    const { roomId, topic } = req.body;
    db.prepare("UPDATE rooms SET topic = ? WHERE id = ?").run(topic, roomId);
    res.json({ success: true });
  });

  // Socket.io
  io.on("connection", (socket) => {
    socket.on("join_room", (roomId) => {
      socket.join(`room_${roomId}`);
    });

    socket.on("send_message", (data) => {
      const { roomId, userId, content, status, reason } = data;
      
      // Save to DB
      const info = db.prepare("INSERT INTO messages (room_id, user_id, content, status, reason) VALUES (?, ?, ?, ?, ?)")
        .run(roomId, userId, content, status, reason);
      
      const user = db.prepare("SELECT username FROM users WHERE id = ?").get(userId) as any;

      if (status === 'approved') {
        io.to(`room_${roomId}`).emit("message_received", {
          id: info.lastInsertRowid,
          room_id: roomId,
          user_id: userId,
          username: user.username,
          content,
          timestamp: new Date().toISOString(),
          status
        });
      } else {
        // Only send to the user who sent it if it's blocked/warning
        socket.emit("moderation_alert", { status, reason, content });
      }
    });

    socket.on("typing", (data) => {
      socket.to(`room_${data.roomId}`).emit("user_typing", data);
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, "dist")));
    app.get("*", (req, res) => {
      res.sendFile(path.join(__dirname, "dist", "index.html"));
    });
  }

  const PORT = 3000;
  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
