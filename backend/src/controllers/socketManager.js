import { Server } from "socket.io";
import { verifyToken } from "../middleware/auth.js";

// ---- limits so one meeting can't fill the server's memory ----
const MAX_MESSAGE_LENGTH = 1000;   // characters per chat message
const MAX_MESSAGES_PER_ROOM = 200; // only the latest messages are kept for late joiners
const MAX_NAME_LENGTH = 40;
const MAX_ROOM_LENGTH = 100;
const MAX_WAITING_PER_ROOM = 50;   // people in one meeting's waiting room

let connections = {}   // room -> [socketId, ...]  people IN the meeting
let messages = {}      // room -> [{ sender, data, socket-id-sender }]
let roomOf = {}        // socketId -> room   (who is in which meeting)
let names = {}         // socketId -> display name
let usernameOf = {}    // socketId -> account username (from the verified JWT)
let hostOf = {}        // room -> socketId of the host (the person who lets others in)
let waiting = {}       // room -> [socketId, ...]  people in the waiting room (lobby)
let waitingRoomOf = {} // socketId -> room they are waiting for
let admittedUsers = {} // room -> Set(username): accounts already let in, so a reconnect doesn't need the host again

export const connectToSocket = (server, { allowedOrigins }) => {
    const io = new Server(server, { // this is to handle error related to CORS policy as the error will occur to the IO and not the express server
        cors: {
            origin: allowedOrigins,
            methods: ["GET", "POST"]
        }
    });

    // Runs BEFORE a connection is accepted: no valid login token, no socket.
    io.use((socket, next) => {
        const user = verifyToken(socket.handshake.auth?.token);
        if (!user) return next(new Error("unauthorized"));
        socket.data.user = user;
        next();
    });

    const sendParticipants = (room) => {
        if (connections[room] === undefined) return;
        const list = connections[room].map((id) => ({
            id: id,
            name: names[id] || "Guest",
            username: usernameOf[id],
            isHost: hostOf[room] === id,
        }));
        connections[room].forEach((id) => io.to(id).emit("participants", list));
    }

    // only the host sees who is waiting
    const sendLobby = (room) => {
        const host = hostOf[room];
        if (host === undefined) return;
        const list = (waiting[room] || []).map((id) => ({ id: id, name: names[id] || "Guest", username: usernameOf[id] }));
        io.to(host).emit("lobby", list);
    }

    // puts a socket into the meeting (it's empty, they were admitted, or they were admitted before)
    const enterRoom = (socketId, room) => {
        if (connections[room] === undefined) connections[room] = [];
        connections[room].push(socketId);
        roomOf[socketId] = room;
        if (hostOf[room] === undefined) hostOf[room] = socketId; // first one in is the host

        if (admittedUsers[room] === undefined) admittedUsers[room] = new Set();
        admittedUsers[room].add(usernameOf[socketId]);

        connections[room].forEach((id) => io.to(id).emit("user-joined", socketId, connections[room]));

        // earlier messages in ONE event: the client replaces its list, so a rejoin doesn't duplicate them
        io.to(socketId).emit("chat-history", (messages[room] || []).map((m) => ({ sender: m['sender'], data: m['data'] })));

        sendParticipants(room);
    }

    // removes a socket from a waiting room (admitted, declined, or gone)
    const leaveLobby = (socketId) => {
        const room = waitingRoomOf[socketId];
        if (room === undefined) return;
        delete waitingRoomOf[socketId];

        const list = waiting[room] || [];
        const index = list.indexOf(socketId);
        if (index !== -1) list.splice(index, 1);
        if (list.length === 0) delete waiting[room];

        sendLobby(room);
    }

    // removes a socket from its meeting; when the meeting is empty, its chat is deleted too
    const leaveRoom = (socketId) => {
        const room = roomOf[socketId];
        if (room === undefined) return;
        delete roomOf[socketId];

        const list = connections[room] || [];
        const index = list.indexOf(socketId);
        if (index !== -1) list.splice(index, 1);

        list.forEach((id) => io.to(id).emit("user-left", socketId));

        if (hostOf[room] === socketId) {
            if (list.length > 0) hostOf[room] = list[0]; // hand the host role to the next person
            else delete hostOf[room];
        }

        if (list.length === 0) {
            delete connections[room];
            delete messages[room]; // FIX: before, every meeting's chat stayed in memory forever
            delete admittedUsers[room];

            // nobody is left to let people in: the first person waiting becomes the new host
            const next = (waiting[room] || [])[0];
            if (next !== undefined) {
                leaveLobby(next);
                enterRoom(next, room);
                sendLobby(room);
            }
        } else {
            sendParticipants(room);
            sendLobby(room); // a new host must see who is waiting
        }
    }

    io.on("connection", (socket) => {
        const user = socket.data.user;
        usernameOf[socket.id] = user.username;

        socket.on("join-call", (path, name) => {
            const room = String(path || "").trim().slice(0, MAX_ROOM_LENGTH);
            if (!room) return;

            // one meeting per socket
            leaveRoom(socket.id);
            leaveLobby(socket.id);

            names[socket.id] = String(name || user.name || "Guest").trim().slice(0, MAX_NAME_LENGTH) || "Guest";

            const meetingIsEmpty = !connections[room] || connections[room].length === 0;
            if (meetingIsEmpty || admittedUsers[room]?.has(user.username)) {
                enterRoom(socket.id, room);
                return;
            }

            if ((waiting[room] || []).length >= MAX_WAITING_PER_ROOM) {
                socket.emit("join-denied", "This meeting's waiting room is full. Try again later.");
                return;
            }

            if (waiting[room] === undefined) waiting[room] = [];
            waiting[room].push(socket.id);
            waitingRoomOf[socket.id] = room;
            socket.emit("waiting-for-host");
            sendLobby(room);
        })

        // host only: let someone from the waiting room in
        socket.on("admit", (id) => {
            const room = roomOf[socket.id];
            if (room === undefined || hostOf[room] !== socket.id) return;
            if (waitingRoomOf[id] !== room) return;
            leaveLobby(id);
            enterRoom(id, room);
        })

        // host only: turn someone away
        socket.on("deny", (id) => {
            const room = roomOf[socket.id];
            if (room === undefined || hostOf[room] !== socket.id) return;
            if (waitingRoomOf[id] !== room) return;
            leaveLobby(id);
            io.to(id).emit("join-denied", "The host didn't let you in.");
        })

        // FIX: only forward WebRTC signals between two people in the SAME meeting
        socket.on("signal", (toId, message) => {
            const room = roomOf[socket.id];
            if (room === undefined || roomOf[toId] !== room) return;
            io.to(toId).emit("signal", socket.id, message);
        })

        socket.on("chat-message", (data) => {
            const room = roomOf[socket.id]; // O(1) lookup instead of scanning every room
            if (room === undefined) return;

            const text = String(data ?? "").trim().slice(0, MAX_MESSAGE_LENGTH);
            if (!text) return;
            const sender = names[socket.id] || "Guest"; // the name the server knows, so it can't be faked

            if (messages[room] === undefined) messages[room] = [];
            messages[room].push({ 'sender': sender, 'data': text, 'socket-id-sender': socket.id });
            if (messages[room].length > MAX_MESSAGES_PER_ROOM) {
                messages[room].splice(0, messages[room].length - MAX_MESSAGES_PER_ROOM);
            }

            connections[room].forEach((id) => io.to(id).emit("chat-message", text, sender, socket.id));
        })

        socket.on("disconnect", () => {
            leaveRoom(socket.id);
            leaveLobby(socket.id);
            delete names[socket.id];
            delete usernameOf[socket.id];
        })
    })

    return io;
}
