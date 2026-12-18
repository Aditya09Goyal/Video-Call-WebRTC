import React, { useRef, useState, useEffect } from "react";
import io from "socket.io-client";
import { useNavigate, useParams } from "react-router-dom";
import { Gauge, MessageSquare, Mic, MicOff, MonitorUp, PhoneOff, SendHorizontal, Users, Video, VideoOff, WifiOff, X } from "lucide-react";
import SiteHeader from "../components/SiteHeader";
import ThemeSwitcher from "../components/ThemeSwitcher";
import ui from "../styles/ui.module.css";
import lobbyStyles from "../styles/lobby.module.css";
import roomStyles from "../styles/room.module.css";
import { initialsOf } from "../utils/initials";

import { server } from "../environment";
import { clearToken, getToken, readTokenPayload } from "../utils/auth";
import { applyQuality, nextQuality, QUALITY_LEVELS, readPeerStats } from "../utils/callStats";

const STATS_INTERVAL_MS = 2000;
const ICE_RESTART_DELAY_MS = 4000; // a "disconnected" connection often recovers by itself — wait this long first

const formatStat = (value, unit, digits = 0) =>
    typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : "–";

// call timer: "4:07", "12:48", "1:02:05"
const formatDuration = (totalSeconds) => {
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor((totalSeconds % 3600) / 60);
    const s = String(totalSeconds % 60).padStart(2, "0");
    return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};

// chat time: "4:12 pm"
const formatClock = (time) => {
    const d = new Date(time);
    const h = d.getHours() % 12 || 12;
    return `${h}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "am" : "pm"}`;
};

// video grid: 1 → full, 2 → 2 columns, 3–4 → 2×2, 5–6 → 3×2, more → 3 columns that scroll
const gridLayoutFor = (count) => (count <= 1 ? "1" : count === 2 ? "2" : count <= 4 ? "4" : count <= 6 ? "6" : "many");

// the name typed on the landing page, else the account's name
const initialDisplayName = () => {
    try {
        const saved = sessionStorage.getItem("vc-name");
        if (saved) return saved;
    } catch { /* storage blocked */ }
    return readTokenPayload(getToken() || "")?.name || "";
};

// Used only if the backend can't give us TURN credentials: STUN works on most home networks.
const FALLBACK_ICE_SERVERS = [{ urls: "stun:stun.l.google.com:19302" }];

// A black video track and a silent audio track. We always send exactly ONE video and ONE audio
// track to every peer; when the camera / mic is off we send these instead. That way turning
// things on/off is just a track swap (replaceTrack) — no new offer/answer needed.
const makeBlackTrack = ({ width = 640, height = 480 } = {}) => {
    const canvas = Object.assign(document.createElement("canvas"), { width, height });
    const ctx = canvas.getContext("2d");
    ctx.fillRect(0, 0, width, height);
    const track = canvas.captureStream().getVideoTracks()[0];
    // keep painting so the other side really shows black (not the last camera frame frozen)
    const timer = setInterval(() => ctx.fillRect(0, 0, width, height), 500);
    const stopTrack = track.stop.bind(track);
    track.stop = () => { clearInterval(timer); stopTrack(); };
    return track;
};

const makeSilentTrack = () => {
    const ctx = new AudioContext();
    const oscillator = ctx.createOscillator();
    const dst = oscillator.connect(ctx.createMediaStreamDestination());
    oscillator.start();
    const track = dst.stream.getAudioTracks()[0];
    track.enabled = false; // silence
    return track;
};

export default function VideoMeetComponent() {

    const { url: meetingCode } = useParams(); // the room is ONLY the meeting code from /:url

    const socketRef = useRef(null);
    const socketIdRef = useRef(null);
    const localVideoRef = useRef(null);

    // one entry per other participant: { pc, polite, makingOffer, ignoreOffer, videoSender, audioSender }
    const peersRef = useRef({});
    const iceServersRef = useRef(FALLBACK_ICE_SERVERS);

    // the real devices (null when off / not allowed) + the placeholders
    const cameraTrackRef = useRef(null);
    const micTrackRef = useRef(null);
    const screenTrackRef = useRef(null);
    const blackTrackRef = useRef(null);
    const silentTrackRef = useRef(null);
    const sendStreamRef = useRef(null); // stable stream id that groups our 2 tracks for the other side
    const leftRef = useRef(false); // true once the call was left (ended, declined, logged out)

    const videoRef = useRef([]);

    let [video, setVideo] = useState(false); // camera currently on
    let [audio, setAudio] = useState(false); // mic currently on
    let [screen, setScreen] = useState(false); // screen share active
    let [showModal, setModal] = useState(true);
    const [screenAvailable] = useState(() => Boolean(navigator.mediaDevices?.getDisplayMedia)); // browser supports screen sharing
    let [messages, setMessages] = useState([]); // all chat messages
    let [message, setMessage] = useState(""); // current chat message
    let [newMessages, setNewMessages] = useState(0); // unread messages
    let [askForUsername, setaskForUsername] = useState(true); // lobby screen
    let [username, setUsername] = useState(initialDisplayName);
    let [videos, setVideos] = useState([]);
    let [participants, setParticipants] = useState([]);
    let [showPeople, setShowPeople] = useState(false);

    // waiting room: "connecting" → ("waiting" →) "joined", or "denied"
    const [joinState, setJoinState] = useState("connecting");
    const [joinError, setJoinError] = useState("");
    const [myId, setMyId] = useState(null);
    const [lobby, setLobby] = useState([]); // people waiting to be let in (only the host gets this list)
    const [reconnecting, setReconnecting] = useState(false);

    // call quality overlay (#9) + adaptive quality (#10)
    const [showStats, setShowStats] = useState(false);
    const [peerStats, setPeerStats] = useState({}); // peerId -> numbers shown on that person's tile
    const statsPrevRef = useRef({}); // peerId -> previous getStats snapshot

    const amHost = participants.some((p) => p.id === myId && p.isHost);

    // call timer shown in the control bar (seconds since we got into the meeting)
    const [callSeconds, setCallSeconds] = useState(0);
    useEffect(() => {
        if (joinState !== "joined") return;
        const start = Date.now();
        const timer = setInterval(() => setCallSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
        return () => clearInterval(timer);
    }, [joinState]);

    // ---------- tracks ----------

    const getBlackTrack = () => {
        if (!blackTrackRef.current) blackTrackRef.current = makeBlackTrack();
        return blackTrackRef.current;
    };

    const getSilentTrack = () => {
        if (!silentTrackRef.current) silentTrackRef.current = makeSilentTrack();
        return silentTrackRef.current;
    };

    // what we send right now: screen > camera > black
    const currentVideoTrack = () => screenTrackRef.current || cameraTrackRef.current || getBlackTrack();
    const currentAudioTrack = () => micTrackRef.current || getSilentTrack();

    const showLocalPreview = () => {
        if (!localVideoRef.current) return;
        const tracks = [screenTrackRef.current || cameraTrackRef.current].filter(Boolean);
        localVideoRef.current.srcObject = tracks.length ? new MediaStream(tracks) : null;
    };

    // swap the outgoing video track on every connection — no renegotiation needed
    const applyVideoTrack = () => {
        const track = currentVideoTrack();
        Object.values(peersRef.current).forEach((peer) => {
            peer.videoSender?.replaceTrack(track).catch((e) => console.log(e));
        });
        showLocalPreview();
    };

    const applyAudioTrack = () => {
        const track = currentAudioTrack();
        Object.values(peersRef.current).forEach((peer) => {
            peer.audioSender?.replaceTrack(track).catch((e) => console.log(e));
        });
    };

    // ---------- 1) ask for camera + mic ONCE (in the lobby) ----------

    const getPermissions = async (isCancelled) => {
        let stream = null;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        } catch {
            // maybe only one of the two is allowed / present — try them separately
            const onlyVideo = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
            const onlyAudio = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null);
            stream = new MediaStream([...(onlyVideo?.getTracks() ?? []), ...(onlyAudio?.getTracks() ?? [])]);
        }
        if (isCancelled() || leftRef.current) {
            // the page was already left (or React re-ran the effect) — release the devices
            stream.getTracks().forEach((t) => t.stop());
            return;
        }
        cameraTrackRef.current = stream.getVideoTracks()[0] || null;
        micTrackRef.current = stream.getAudioTracks()[0] || null;
        setVideo(Boolean(cameraTrackRef.current));
        setAudio(Boolean(micTrackRef.current));
        showLocalPreview();
        // the user clicked "Connect" before the browser's permission popup was answered:
        // switch the running call over to the real camera + mic now
        if (sendStreamRef.current) {
            applyVideoTrack();
            applyAudioTrack();
        }
    };

    // ---------- 2) leave properly (End call button AND leaving the page) ----------

    const closePeer = (peer) => {
        clearTimeout(peer.iceRestartTimer);
        try { peer.pc.close(); } catch (e) { console.log(e); }
    };

    const closeAllPeers = () => {
        Object.values(peersRef.current).forEach(closePeer);
        peersRef.current = {};
        statsPrevRef.current = {};
    };

    const leaveCall = () => {
        leftRef.current = true; // a camera/mic that is granted later is released right away
        closeAllPeers();
        if (socketRef.current) {
            socketRef.current.disconnect(); // the server tells everyone "user-left"
            socketRef.current = null;
        }
        [cameraTrackRef, micTrackRef, screenTrackRef, blackTrackRef, silentTrackRef].forEach((ref) => {
            ref.current?.stop();
            ref.current = null;
        });
    };

    useEffect(() => {
        let cancelled = false;
        leftRef.current = false;
        getPermissions(() => cancelled);
        return () => {
            cancelled = true;
            leaveCall(); // runs when this page is left in ANY way
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // each screen (name form / waiting room / meeting) has its own <video> element — attach our preview after switching
    useEffect(() => {
        showLocalPreview();
    }, [askForUsername, joinState]);

    // ---------- 3) one RTCPeerConnection per other participant ("perfect negotiation") ----------

    const sendSignal = (toId, payload) => {
        const socket = socketRef.current;
        // while the socket is reconnecting, don't queue signals: they would go out under the NEW socket id
        // for connections that are rebuilt from scratch after the reconnect anyway
        if (!socket?.connected) return;
        socket.emit("signal", toId, JSON.stringify(payload));
    };

    const upsertRemoteVideo = (peerId, stream) => {
        setVideos((list) => {
            const exists = list.some((v) => v.socketId === peerId);
            const updated = exists
                ? list.map((v) => (v.socketId === peerId ? { ...v, stream } : v))
                : [...list, { socketId: peerId, stream, autoPlay: true, playsinline: true }];
            videoRef.current = updated;
            return updated;
        });
    };

    const createPeer = (peerId) => {
        const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
        const peer = {
            pc,
            // both sides compute the same answer, so exactly one of them is "polite"
            polite: socketIdRef.current < peerId,
            makingOffer: false,
            ignoreOffer: false,
            pendingCandidates: [], // ICE candidates that arrived before the offer/answer
        };
        peersRef.current[peerId] = peer;

        // modern API (addTrack / ontrack) instead of the deprecated addStream / onaddstream
        peer.videoSender = pc.addTrack(currentVideoTrack(), sendStreamRef.current);
        peer.audioSender = pc.addTrack(currentAudioTrack(), sendStreamRef.current);

        pc.onicecandidate = ({ candidate }) => {
            if (candidate) sendSignal(peerId, { candidate });
        };

        // fires when tracks are first added; both sides may fire at once — handled below
        pc.onnegotiationneeded = async () => {
            try {
                peer.makingOffer = true;
                const offer = await pc.createOffer();
                if (pc.signalingState !== "stable") return; // the other side's offer arrived first
                await pc.setLocalDescription(offer);
                sendSignal(peerId, { description: pc.localDescription });
            } catch (e) {
                // if the other side's offer won the race, perfect negotiation answers it instead
                if (pc.signalingState !== "have-remote-offer") console.log(e);
            } finally {
                peer.makingOffer = false;
            }
        };

        pc.ontrack = ({ streams }) => {
            if (streams[0]) upsertRemoteVideo(peerId, streams[0]);
        };

        // network changed (Wi-Fi → mobile data): find a new network path without ending the call.
        // restartIce() fires onnegotiationneeded, so the new offer goes through perfect negotiation above.
        const restartIce = () => {
            if (pc.signalingState === "closed") return;
            if (typeof pc.restartIce === "function") pc.restartIce();
        };
        pc.onconnectionstatechange = () => {
            clearTimeout(peer.iceRestartTimer);
            if (pc.connectionState === "failed") {
                restartIce();
            } else if (pc.connectionState === "disconnected") {
                peer.iceRestartTimer = setTimeout(() => {
                    if (pc.connectionState === "disconnected") restartIce();
                }, ICE_RESTART_DELAY_MS);
            }
        };

        return peer;
    };

    const gotMessageFromServer = async (fromId, raw) => {
        if (fromId === socketIdRef.current) return;
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }

        const peer = peersRef.current[fromId] || createPeer(fromId);
        const { pc } = peer;

        try {
            if (msg.description) {
                // "glare": both sides sent an offer at the same time.
                // The impolite side ignores the other's offer; the polite side rolls back and answers.
                const offerCollision =
                    msg.description.type === "offer" && (peer.makingOffer || pc.signalingState !== "stable");
                const ignoreOffer = !peer.polite && offerCollision;
                peersRef.current[fromId].ignoreOffer = ignoreOffer;
                if (ignoreOffer) return;

                if (offerCollision) {
                    // polite side: undo our own offer, then accept theirs
                    await pc.setLocalDescription({ type: "rollback" });
                }
                await pc.setRemoteDescription(msg.description);
                // now that the remote description exists, add candidates that arrived too early
                const early = peersRef.current[fromId]?.pendingCandidates.splice(0) || [];
                for (const c of early) {
                    await pc.addIceCandidate(c).catch(() => {});
                }
                if (msg.description.type === "offer") {
                    await pc.setLocalDescription(await pc.createAnswer());
                    sendSignal(fromId, { description: pc.localDescription });
                }
            } else if (msg.candidate) {
                // a candidate can overtake its offer on the way here — keep it until the offer is set
                if (!pc.remoteDescription) {
                    peersRef.current[fromId].pendingCandidates.push(msg.candidate);
                    return;
                }
                try {
                    await pc.addIceCandidate(msg.candidate);
                } catch (e) {
                    if (!peersRef.current[fromId]?.ignoreOffer) throw e;
                }
            }
        } catch (e) {
            console.log(e);
        }
    };

    // ---------- chat ----------

    const addMessage = (data, sender, socketIdSender) => {
        setMessages((prev) => [...prev, { sender, data, time: Date.now() }]);
        if (socketIdSender !== socketIdRef.current) {
            setNewMessages((n) => n + 1);
        }
    };

    // earlier messages, sent once when we enter the meeting (replaces the list, so a rejoin doesn't duplicate them)
    const setChatHistory = (list) => {
        setMessages(Array.isArray(list) ? list.map((m) => ({ sender: m.sender, data: m.data })) : []);
    };

    // ---------- waiting room (host side) ----------

    const admitUser = (id) => socketRef.current?.emit("admit", id);
    const denyUser = (id) => socketRef.current?.emit("deny", id);

    // ---------- 4) connect to the signaling server ----------

    const loadIceServers = async () => {
        try {
            const res = await fetch(`${server}/api/v1/ice-servers`, {
                headers: { Authorization: `Bearer ${getToken()}` },
            });
            const list = res.ok ? await res.json() : null;
            if (Array.isArray(list) && list.length) iceServersRef.current = list;
        } catch (e) {
            console.log("Using fallback STUN server:", e);
        }
    };

    const removeRemoteVideo = (id) => {
        setVideos((list) => {
            const updated = list.filter((v) => v.socketId !== id);
            videoRef.current = updated;
            return updated;
        });
    };

    const connectToSocketServer = () => {
        // the token is read on every (re)connect, and the server rejects the connection without a valid one
        const socket = io(server, { auth: (cb) => cb({ token: getToken() }) });
        socketRef.current = socket;

        socket.on("signal", gotMessageFromServer);
        socket.on("participants", (list) => setParticipants(list));
        socket.on("chat-message", addMessage);
        socket.on("chat-history", setChatHistory);
        socket.on("lobby", (list) => setLobby(Array.isArray(list) ? list : []));
        socket.on("waiting-for-host", () => setJoinState("waiting"));

        socket.on("join-denied", (reason) => {
            setJoinError(String(reason || "The host didn't let you in."));
            setJoinState("denied");
            leaveCall(); // release camera + mic and close the socket
        });

        socket.on("user-left", (id) => {
            removeRemoteVideo(id);
            const peer = peersRef.current[id];
            if (peer) {
                closePeer(peer);
                delete peersRef.current[id];
            }
            delete statsPrevRef.current[id];
        });

        socket.on("user-joined", (id, clients) => {
            if (id === socketIdRef.current) {
                // I just joined: connect to everyone already in the meeting
                setJoinState("joined");
                clients.forEach((otherId) => {
                    if (otherId !== socketIdRef.current && !peersRef.current[otherId]) createPeer(otherId);
                });
            } else if (!peersRef.current[id]) {
                // someone new joined: connect to them
                createPeer(id);
            }
        });

        socket.on("connect", () => {
            // After a reconnect the server gives us a NEW socket id and the others see us as a new person.
            // The old connections are dead (and stored under ids that block new ones), so start clean.
            closeAllPeers();
            setVideos([]);
            videoRef.current = [];
            setParticipants([]);
            setLobby([]);
            setReconnecting(false);

            socketIdRef.current = socket.id;
            setMyId(socket.id);
            socket.emit("join-call", meetingCode, username || "Guest");
        });

        socket.on("disconnect", (reason) => {
            if (reason !== "io client disconnect") setReconnecting(true); // socket.io reconnects by itself
        });

        socket.on("connect_error", (err) => {
            if (err.message === "unauthorized") {
                // token expired or invalid: log in again, then come back to this meeting
                leaveCall();
                clearToken();
                routeTo("/auth", { replace: true, state: { from: `/${meetingCode}` } });
            }
        });
    };

    // ---------- 6) call quality: stats overlay (#9) + adaptive video quality (#10) ----------

    useEffect(() => {
        if (joinState !== "joined") return;
        let stopped = false;

        const tick = async () => {
            const shown = {};
            for (const [peerId, peer] of Object.entries(peersRef.current)) {
                if (peer.pc.connectionState === "closed") continue;
                try {
                    const { stats, snapshot } = await readPeerStats(peer.pc, statsPrevRef.current[peerId]);
                    statsPrevRef.current[peerId] = snapshot;

                    // too many of our packets lost → send lower bitrate / resolution to this person
                    peer.quality = nextQuality(peer.quality, stats.sendLoss);
                    await applyQuality(peer.videoSender, peer.quality.level, Boolean(screenTrackRef.current));

                    shown[peerId] = { ...stats, quality: QUALITY_LEVELS[peer.quality.level].label };
                } catch (e) {
                    console.log("stats:", e); // connection closed while reading
                }
            }
            if (!stopped && showStats) setPeerStats(shown);
        };

        const timer = setInterval(tick, STATS_INTERVAL_MS);
        return () => {
            stopped = true;
            clearInterval(timer);
        };
    }, [joinState, showStats]);

    let routeTo = useNavigate();

    let connect = async () => {
        setJoinState("connecting");
        setJoinError("");
        setaskForUsername(false);
        setVideo(Boolean(cameraTrackRef.current));
        setAudio(Boolean(micTrackRef.current?.enabled)); // a mic muted in the lobby stays muted
        sendStreamRef.current = new MediaStream();
        await loadIceServers(); // TURN credentials come from OUR backend now, never from the code
        connectToSocketServer();
    };

    // ---------- 5) camera / mic / screen = track swaps, not new offers ----------

    let handleVideo = async () => {
        if (video) {
            cameraTrackRef.current?.stop(); // camera light turns off
            cameraTrackRef.current = null;
            setVideo(false);
            applyVideoTrack(); // others see black
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true });
            cameraTrackRef.current = stream.getVideoTracks()[0];
            setVideo(true);
            applyVideoTrack();
        } catch (e) {
            console.log(e); // camera blocked or unplugged
        }
    };

    let handlleAudio = async () => {
        if (micTrackRef.current) {
            const next = !audio;
            micTrackRef.current.enabled = next; // instant mute / unmute
            setAudio(next);
            return;
        }
        // no mic yet (permission was not given at the start): ask now and swap it in
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            micTrackRef.current = stream.getAudioTracks()[0];
            setAudio(true);
            applyAudioTrack();
        } catch (e) {
            console.log(e); // microphone blocked or missing
        }
    };

    const stopScreenShare = () => {
        screenTrackRef.current?.stop();
        screenTrackRef.current = null;
        setScreen(false);
        applyVideoTrack(); // back to camera (or black)
    };

    let handleScreen = async () => {
        if (screenTrackRef.current) {
            stopScreenShare();
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
            const track = stream.getVideoTracks()[0];
            track.onended = stopScreenShare; // browser's own "Stop sharing" button
            screenTrackRef.current = track;
            setScreen(true);
            applyVideoTrack();
        } catch (e) {
            console.log(e); // user cancelled the picker
        }
    };

    let sendMessage = () => {
        const text = (message || "").trim();
        if (!text || !socketRef.current) return;
        socketRef.current.emit("chat-message", text, username);
        setMessage("");
    };

    let handleEndCall = () => {
        leaveCall();
        routeTo("/home");
    };


    return (
        <div>
            {askForUsername === true ?
                <div className={lobbyStyles.page}>
                    <SiteHeader>
                        <button type="button" className={ui.link} onClick={handleEndCall}>Cancel</button>
                    </SiteHeader>

                    <main className={lobbyStyles.main}>
                        <div className={lobbyStyles.previewCol}>
                            <div className={lobbyStyles.preview}>
                                <video
                                    ref={localVideoRef}
                                    className={video ? lobbyStyles.video : `${lobbyStyles.video} ${lobbyStyles.hidden}`}
                                    autoPlay
                                    muted
                                    playsInline
                                ></video>
                                {!video ?
                                    <div className={lobbyStyles.cameraOff}>
                                        <span className={lobbyStyles.bigInitials} aria-hidden="true">{initialsOf(username) || "You"}</span>
                                        <span>Your camera is off</span>
                                    </div> : null}
                                <span className={lobbyStyles.tag}>Preview — only you can see this</span>
                                <div className={lobbyStyles.previewControls}>
                                    <button
                                        type="button"
                                        className={audio ? lobbyStyles.roundBtn : `${lobbyStyles.roundBtn} ${lobbyStyles.off}`}
                                        aria-label="Mute microphone"
                                        aria-pressed={!audio}
                                        onClick={handlleAudio}
                                    >
                                        {audio
                                            ? <Mic size={22} strokeWidth={1.8} aria-hidden="true" />
                                            : <MicOff size={22} strokeWidth={1.8} aria-hidden="true" />}
                                    </button>
                                    <button
                                        type="button"
                                        className={video ? lobbyStyles.roundBtn : `${lobbyStyles.roundBtn} ${lobbyStyles.off}`}
                                        aria-label="Turn off camera"
                                        aria-pressed={!video}
                                        onClick={handleVideo}
                                    >
                                        {video
                                            ? <Video size={22} strokeWidth={1.8} aria-hidden="true" />
                                            : <VideoOff size={22} strokeWidth={1.8} aria-hidden="true" />}
                                    </button>
                                </div>
                            </div>
                            <p className={lobbyStyles.deviceStatus} role="status">
                                Microphone: {audio ? "on" : "off"} · Camera: {video ? "on" : "off"}
                            </p>
                        </div>

                        <form
                            className={lobbyStyles.joinCol}
                            onSubmit={(e) => { e.preventDefault(); connect(); }}
                        >
                            <p className={lobbyStyles.joining}>You&apos;re joining</p>
                            <h1 className={lobbyStyles.code}>{meetingCode}</h1>
                            <div className={lobbyStyles.field}>
                                <label className={ui.label} htmlFor="lobby-username">Your name</label>
                                <input
                                    id="lobby-username"
                                    className={ui.input}
                                    autoComplete="name"
                                    aria-describedby="lobby-name-hint"
                                    value={username}
                                    onChange={e => setUsername(e.target.value)}
                                />
                                <p id="lobby-name-hint" className={`${ui.hint} ${lobbyStyles.hint}`}>
                                    Everyone in the call will see this name.
                                </p>
                            </div>
                            <button type="submit" className={`${ui.btn} ${ui.green} ${ui.full}`}>Join meeting</button>
                            <p className={`${ui.hint} ${lobbyStyles.help}`}>
                                Can&apos;t see yourself? Check that your browser is allowed to use the camera, then reload.
                            </p>
                        </form>
                    </main>
                </div> :
                joinState !== "joined" ?
                <div className={lobbyStyles.page}>
                    <SiteHeader>
                        <button type="button" className={ui.link} onClick={handleEndCall}>
                            {joinState === "denied" ? "Back to home" : "Cancel"}
                        </button>
                    </SiteHeader>

                    <main className={lobbyStyles.statusMain}>
                        <p className={lobbyStyles.joining}>{meetingCode}</p>
                        <h1 className={lobbyStyles.statusTitle}>
                            {joinState === "denied" ? "You can't join this meeting"
                                : joinState === "waiting" ? "Asking to join…" : "Connecting…"}
                        </h1>
                        {joinState === "denied" ?
                            <p className={ui.error} role="alert">{joinError}</p> :
                            <p className={lobbyStyles.statusText} role="status">
                                {joinState === "waiting" ? "You'll join as soon as the host lets you in."
                                    : "Getting the meeting ready…"}
                            </p>}

                        {joinState !== "denied" ?
                            <div className={`${lobbyStyles.preview} ${lobbyStyles.smallPreview}`}>
                                <video
                                    ref={localVideoRef}
                                    className={video ? lobbyStyles.video : `${lobbyStyles.video} ${lobbyStyles.hidden}`}
                                    autoPlay
                                    muted
                                    playsInline
                                ></video>
                                {!video ?
                                    <div className={lobbyStyles.cameraOff}>
                                        <span className={lobbyStyles.bigInitials} aria-hidden="true">{initialsOf(username) || "You"}</span>
                                        <span>Your camera is off</span>
                                    </div> : null}
                            </div> : null}

                        <button
                            type="button"
                            className={`${ui.btn} ${ui.outline} ${ui.full}`}
                            onClick={handleEndCall}
                        >
                            {joinState === "denied" ? "Back to home" : "Cancel"}
                        </button>
                    </main>
                </div> :
                <div className={roomStyles.room}>
                    <h1 className={ui.srOnly}>Meeting {meetingCode}</h1>

                    {reconnecting ?
                        <div className={roomStyles.reconnectBanner} role="status">
                            <WifiOff size={18} strokeWidth={1.8} aria-hidden="true" />
                            Connection lost — reconnecting…
                        </div> : null}

                    {amHost && lobby.length > 0 ?
                        <div className={roomStyles.lobbyBanner} role="status">
                            <span className={roomStyles.lobbyBannerText}>
                                <b>{lobby[0].name}</b> (@{lobby[0].username}) wants to join
                                {lobby.length > 1 ? ` · +${lobby.length - 1} more` : ""}
                            </span>
                            <span className={roomStyles.bannerActions}>
                                <button type="button" className={`${roomStyles.smallBtn} ${roomStyles.admit}`} onClick={() => admitUser(lobby[0].id)}>
                                    Admit
                                </button>
                                <button type="button" className={roomStyles.smallBtn} onClick={() => denyUser(lobby[0].id)}>
                                    Deny
                                </button>
                                {lobby.length > 1 ?
                                    <button type="button" className={roomStyles.textBtn} onClick={() => { setShowPeople(true); setModal(false); }}>
                                        View all
                                    </button> : null}
                            </span>
                        </div> : null}

                    <div className={roomStyles.stage}>
                        <div className={roomStyles.grid} data-layout={gridLayoutFor(videos.length + 1)}>
                            {videos.map((v) => {
                                const stats = showStats ? peerStats[v.socketId] : null;
                                return (
                                    // TODO: 3px --speaking outline on the active speaker (needs audioLevel from getStats)
                                    <div key={v.socketId} className={roomStyles.tile}>
                                        <video
                                            className={roomStyles.tileVideo}
                                            data-socket={v.socketId}
                                            ref={ref => {
                                                // only when it changed: re-assigning the same stream restarts the video (flicker)
                                                if (ref && v.stream && ref.srcObject !== v.stream) {
                                                    ref.srcObject = v.stream;
                                                }
                                            }}
                                            autoPlay
                                            playsInline
                                        ></video>
                                        {stats ?
                                            <div className={roomStyles.statsOverlay}>
                                                <span>Latency {formatStat(stats.rttMs, " ms")}</span>
                                                <span>Loss {formatStat(stats.lossPct, "%", 1)}</span>
                                                <span>Jitter {formatStat(stats.jitterMs, " ms")}</span>
                                                <span>↓ {formatStat(stats.recvKbps, " kbps")} · ↑ {formatStat(stats.sendKbps, " kbps")}</span>
                                                <span>Sending: {stats.quality}</span>
                                            </div> : null}
                                        <span className={roomStyles.nameTag}>
                                            {(participants.find((p) => p.id === v.socketId) || {}).name || "Guest"}
                                        </span>
                                    </div>
                                );
                            })}

                            <div className={roomStyles.tile}>
                                <video
                                    ref={localVideoRef}
                                    className={[
                                        roomStyles.tileVideo,
                                        video && !screen ? roomStyles.mirror : "",
                                        !video && !screen ? roomStyles.hidden : "",
                                    ].join(" ")}
                                    autoPlay
                                    muted
                                    playsInline
                                ></video>
                                {!video && !screen ?
                                    <div className={roomStyles.cameraOff}>
                                        <span className={roomStyles.initials} aria-hidden="true">{initialsOf(username) || "You"}</span>
                                    </div> : null}
                                <span className={roomStyles.nameTag}>You</span>
                            </div>
                        </div>

                        {showModal ?
                            <aside className={roomStyles.panel} aria-labelledby="chat-title">
                                <div className={roomStyles.panelHead}>
                                    <h2 id="chat-title" className={roomStyles.panelTitle}>Chat</h2>
                                    <button
                                        type="button"
                                        className={roomStyles.closeBtn}
                                        aria-label="Close chat"
                                        onClick={() => { setModal(false); setNewMessages(0); }}
                                    >
                                        <X size={20} strokeWidth={1.8} aria-hidden="true" />
                                    </button>
                                </div>

                                {/* column-reverse keeps the newest message in view without any scrolling code */}
                                <div className={roomStyles.messages} role="log" aria-label="Chat messages">
                                    <div className={roomStyles.messageList}>
                                        {messages.length > 0 ? messages.map((item, index) => (
                                            <div key={index} className={roomStyles.message}>
                                                <p className={roomStyles.messageMeta}>
                                                    <span className={roomStyles.sender}>{item.sender}</span>
                                                    {item.time ? <span className={roomStyles.time}>{formatClock(item.time)}</span> : null}
                                                </p>
                                                <p className={roomStyles.messageText}>{item.data}</p>
                                            </div>
                                        )) : <p className={roomStyles.empty}>No messages yet.</p>}
                                    </div>
                                </div>

                                <form className={roomStyles.chatForm} onSubmit={(e) => { e.preventDefault(); sendMessage(); }}>
                                    <label className={ui.srOnly} htmlFor="chat-input">Message</label>
                                    <input
                                        id="chat-input"
                                        className={roomStyles.chatInput}
                                        placeholder="Send a message"
                                        autoComplete="off"
                                        value={message}
                                        onChange={(e) => setMessage(e.target.value)}
                                    />
                                    <button type="submit" className={roomStyles.sendBtn} aria-label="Send message">
                                        <SendHorizontal size={20} strokeWidth={1.8} aria-hidden="true" />
                                    </button>
                                </form>
                            </aside> : null}

                        {showPeople ?
                            <aside className={roomStyles.panel} aria-labelledby="people-title">
                                <div className={roomStyles.panelHead}>
                                    <h2 id="people-title" className={roomStyles.panelTitle}>People ({participants.length})</h2>
                                    <button
                                        type="button"
                                        className={roomStyles.closeBtn}
                                        aria-label="Close people list"
                                        onClick={() => { setShowPeople(false); }}
                                    >
                                        <X size={20} strokeWidth={1.8} aria-hidden="true" />
                                    </button>
                                </div>

                                <div className={roomStyles.panelBody}>
                                    {amHost && lobby.length > 0 ? <>
                                        <h3 className={roomStyles.sectionTitle}>Waiting to join ({lobby.length})</h3>
                                        <ul className={roomStyles.peopleList}>
                                            {lobby.map((w) => (
                                                <li key={w.id} className={roomStyles.personRow}>
                                                    <span className={roomStyles.personName}>
                                                        {w.name} <span className={roomStyles.username}>@{w.username}</span>
                                                    </span>
                                                    <button type="button" className={`${roomStyles.smallBtn} ${roomStyles.admit}`}
                                                        aria-label={`Admit ${w.name}`} onClick={() => admitUser(w.id)}>
                                                        Admit
                                                    </button>
                                                    <button type="button" className={roomStyles.smallBtn}
                                                        aria-label={`Deny ${w.name}`} onClick={() => denyUser(w.id)}>
                                                        Deny
                                                    </button>
                                                </li>
                                            ))}
                                        </ul>
                                        <h3 className={roomStyles.sectionTitle}>In the meeting ({participants.length})</h3>
                                    </> : null}
                                    <ul className={roomStyles.peopleList}>
                                        {participants.map((p) => (
                                            <li key={p.id} className={roomStyles.personRow}>
                                                <span className={roomStyles.smallInitials} aria-hidden="true">{initialsOf(p.name) || "?"}</span>
                                                <span className={roomStyles.personName}>{p.name}{p.id === myId ? " (You)" : ""}</span>
                                                {p.isHost ? <span className={roomStyles.hostTag}>Host</span> : null}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </aside> : null}
                    </div>

                    <div className={roomStyles.bar}>
                        <div className={roomStyles.barLeft}>
                            <span className={roomStyles.barCode}>{meetingCode}</span>
                            <span className={roomStyles.timer}>{formatDuration(callSeconds)}</span>
                            <ThemeSwitcher variant="room" placement="up" align="start" />
                        </div>

                        <div className={roomStyles.barCenter}>
                            <button
                                type="button"
                                className={audio ? roomStyles.roundBtn : `${roomStyles.roundBtn} ${roomStyles.off}`}
                                aria-label="Mute microphone"
                                aria-pressed={!audio}
                                onClick={handlleAudio}
                            >
                                {audio
                                    ? <Mic size={22} strokeWidth={1.8} aria-hidden="true" />
                                    : <MicOff size={22} strokeWidth={1.8} aria-hidden="true" />}
                            </button>
                            <button
                                type="button"
                                className={video ? roomStyles.roundBtn : `${roomStyles.roundBtn} ${roomStyles.off}`}
                                aria-label="Turn off camera"
                                aria-pressed={!video}
                                onClick={handleVideo}
                            >
                                {video
                                    ? <Video size={22} strokeWidth={1.8} aria-hidden="true" />
                                    : <VideoOff size={22} strokeWidth={1.8} aria-hidden="true" />}
                            </button>
                            {screenAvailable === true ?
                                <button
                                    type="button"
                                    className={screen ? `${roomStyles.roundBtn} ${roomStyles.on}` : roomStyles.roundBtn}
                                    aria-label="Share screen"
                                    aria-pressed={screen}
                                    onClick={handleScreen}
                                >
                                    <MonitorUp size={22} strokeWidth={1.8} aria-hidden="true" />
                                </button> : null}
                            <button
                                type="button"
                                className={showModal ? `${roomStyles.roundBtn} ${roomStyles.on}` : roomStyles.roundBtn}
                                aria-label={!showModal && newMessages > 0 ? `Chat, ${newMessages} unread` : "Chat"}
                                aria-pressed={showModal}
                                onClick={() => { setModal(!showModal); setShowPeople(false); setNewMessages(0); }}
                            >
                                <MessageSquare size={22} strokeWidth={1.8} aria-hidden="true" />
                                {!showModal && newMessages > 0 ?
                                    <span className={roomStyles.badge} aria-hidden="true">{newMessages > 99 ? "99+" : newMessages}</span> : null}
                            </button>
                            <button
                                type="button"
                                className={showPeople ? `${roomStyles.pill} ${roomStyles.on}` : roomStyles.pill}
                                aria-label={`People, ${participants.length}`}
                                aria-pressed={showPeople}
                                onClick={() => { setShowPeople(!showPeople); setModal(false); }}
                            >
                                <Users size={22} strokeWidth={1.8} aria-hidden="true" />
                                <span>{participants.length}</span>
                            </button>
                            <button
                                type="button"
                                className={showStats ? `${roomStyles.roundBtn} ${roomStyles.on}` : roomStyles.roundBtn}
                                aria-label="Call quality"
                                aria-pressed={showStats}
                                onClick={() => setShowStats((s) => !s)}
                            >
                                <Gauge size={22} strokeWidth={1.8} aria-hidden="true" />
                            </button>
                        </div>

                        <div className={roomStyles.barRight}>
                            <button type="button" className={roomStyles.leave} onClick={handleEndCall}>
                                <PhoneOff size={20} strokeWidth={1.8} aria-hidden="true" />
                                Leave
                            </button>
                        </div>
                    </div>
                </div>}
        </div>
    );
}
