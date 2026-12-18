import React, { useRef, useState, useEffect } from "react";
import { TextField, Button, IconButton, Badge } from "@mui/material";
import io from "socket.io-client";
import { useNavigate, useParams } from "react-router-dom";
import styles from "../styles/videoComponent.module.css";
import VideocamOffTwoToneIcon from '@mui/icons-material/VideocamOffTwoTone';
import VideocamTwoToneIcon from '@mui/icons-material/VideocamTwoTone';
import CallEndTwoToneIcon from '@mui/icons-material/CallEndTwoTone';
import MicOffTwoToneIcon from '@mui/icons-material/MicOffTwoTone';
import MicNoneTwoToneIcon from '@mui/icons-material/MicNoneTwoTone';
import ScreenShare from '@mui/icons-material/ScreenShareTwoTone';
import ScreenShareOff from '@mui/icons-material/StopScreenShareTwoTone';
import ChatIcon from '@mui/icons-material/Chat';
import PeopleAltIcon from '@mui/icons-material/PeopleAlt';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import NetworkCheckIcon from '@mui/icons-material/NetworkCheck';
import '../App.css';
import { Mic, MicOff, Video, VideoOff } from "lucide-react";
import SiteHeader from "../components/SiteHeader";
import ui from "../styles/ui.module.css";
import lobbyStyles from "../styles/lobby.module.css";
import { initialsOf } from "../utils/initials";

import { server } from "../environment";
import { clearToken, getToken, readTokenPayload } from "../utils/auth";
import { applyQuality, nextQuality, QUALITY_LEVELS, readPeerStats } from "../utils/callStats";

const STATS_INTERVAL_MS = 2000;
const ICE_RESTART_DELAY_MS = 4000; // a "disconnected" connection often recovers by itself — wait this long first

const formatStat = (value, unit, digits = 0) =>
    typeof value === "number" && Number.isFinite(value) ? `${value.toFixed(digits)}${unit}` : "–";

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
        setMessages((prev) => [...prev, { sender, data }]);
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
                <div className={styles.meetVideoContainer}>

                    {reconnecting ? <div className={styles.reconnectBanner}>Connection lost — reconnecting…</div> : null}

                    {amHost && lobby.length > 0 ?
                        <div className={styles.lobbyBanner}>
                            <span className={styles.lobbyBannerText}>
                                <b>{lobby[0].name}</b> (@{lobby[0].username}) wants to join
                                {lobby.length > 1 ? ` · +${lobby.length - 1} more` : ""}
                            </span>
                            <Button size="small" variant="contained" onClick={() => admitUser(lobby[0].id)}
                                sx={{ background: '#22c55e', textTransform: 'none', fontWeight: 600, '&:hover': { background: '#16a34a' } }}>
                                Admit
                            </Button>
                            <Button size="small" variant="outlined" onClick={() => denyUser(lobby[0].id)}
                                sx={{ color: '#ff5e62', borderColor: 'rgba(255,94,98,0.5)', textTransform: 'none', fontWeight: 600 }}>
                                Deny
                            </Button>
                            {lobby.length > 1 ?
                                <Button size="small" onClick={() => { setShowPeople(true); setModal(false); }}
                                    sx={{ color: '#FF9839', textTransform: 'none', fontWeight: 600 }}>
                                    View all
                                </Button> : null}
                        </div> : null}

                    {showModal ? <div className={styles.chatRoom}>
                        <div className={styles.chatContainer}>
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '18px 24px 14px',
                                borderBottom: '1px solid rgba(255,255,255,0.06)',
                                flexShrink: 0,
                            }}>
                                <h1 style={{
                                    margin: 0,
                                    fontSize: '1.3rem',
                                    fontWeight: 700,
                                    color: '#fff',
                                    padding: 0,
                                    border: 'none',
                                }}>Chat</h1>
                                <IconButton
                                    onClick={() => { setModal(false); }}
                                    sx={{
                                        color: 'rgba(255,255,255,0.5)',
                                        '&:hover': { color: '#ff5e62', background: 'rgba(255,94,98,0.1)' },
                                    }}
                                    size="small"
                                >
                                    <CloseRoundedIcon />
                                </IconButton>
                            </div>

                            <div className={styles.chattingDisplay}>

                                {messages.length > 0 ? messages.map((item, index) => {
                                    return (
                                        <div key={index} style={{
                                            padding: '10px 14px',
                                            background: 'rgba(255,255,255,0.04)',
                                            borderRadius: '12px',
                                            border: '1px solid rgba(255,255,255,0.05)',
                                        }}>
                                            <p style={{
                                                fontWeight: 600,
                                                fontSize: '0.85rem',
                                                color: '#FF9839',
                                                margin: '0 0 4px 0',
                                            }}>{item.sender}</p>
                                            <p style={{
                                                margin: 0,
                                                fontSize: '0.9rem',
                                                color: 'rgba(255,255,255,0.85)',
                                                lineHeight: 1.5,
                                            }}>{item.data}</p>
                                        </div>
                                    )
                                }) : <p style={{
                                    color: 'rgba(255,255,255,0.3)',
                                    textAlign: 'center',
                                    marginTop: '2rem',
                                    fontSize: '0.9rem',
                                }}>Start a conversation</p>}

                            </div>
                            <div className={styles.chattingArea}>
                                <TextField
                                    value={message}
                                    onChange={(e) => setMessage(e.target.value)}
                                    onKeyDown={(e) => { if (e.key === 'Enter') sendMessage(); }}
                                    id="chat-input"
                                    placeholder="Type a message..."
                                    variant="outlined"
                                    fullWidth
                                    size="small"
                                    sx={{
                                        '& .MuiOutlinedInput-root': {
                                            backgroundColor: 'rgba(255,255,255,0.05)',
                                            borderRadius: '12px',
                                            color: '#fff',
                                            fontSize: '0.9rem',
                                            '& fieldset': { borderColor: 'rgba(255,255,255,0.1)' },
                                            '&:hover fieldset': { borderColor: 'rgba(255,152,57,0.3)' },
                                            '&.Mui-focused fieldset': { borderColor: '#FF9839' },
                                        },
                                        '& .MuiInputBase-input::placeholder': {
                                            color: 'rgba(255,255,255,0.3)',
                                            opacity: 1,
                                        },
                                    }}
                                />
                                <IconButton
                                    onClick={sendMessage}
                                    sx={{
                                        background: 'linear-gradient(135deg, #FF9839, #ff5e62)',
                                        color: '#fff',
                                        borderRadius: '12px',
                                        width: '42px',
                                        height: '42px',
                                        flexShrink: 0,
                                        '&:hover': {
                                            background: 'linear-gradient(135deg, #e68933, #e65050)',
                                        },
                                    }}
                                >
                                    <SendRoundedIcon fontSize="small" />
                                </IconButton>
                            </div>
                        </div>
                    </div> : <></>}

                    {showPeople ? <div className={styles.chatRoom}>
                        <div className={styles.chatContainer}>
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '18px 24px 14px',
                                borderBottom: '1px solid rgba(255,255,255,0.06)',
                                flexShrink: 0,
                            }}>
                                <h1 style={{
                                    margin: 0,
                                    fontSize: '1.3rem',
                                    fontWeight: 700,
                                    color: '#fff',
                                    padding: 0,
                                    border: 'none',
                                }}>Participants ({participants.length})</h1>
                                <IconButton
                                    onClick={() => { setShowPeople(false); }}
                                    sx={{
                                        color: 'rgba(255,255,255,0.5)',
                                        '&:hover': { color: '#ff5e62', background: 'rgba(255,94,98,0.1)' },
                                    }}
                                    size="small"
                                >
                                    <CloseRoundedIcon />
                                </IconButton>
                            </div>

                            <div className={styles.chattingDisplay}>
                                {amHost && lobby.length > 0 ? <>
                                    <p className={styles.panelSectionTitle}>Waiting to join ({lobby.length})</p>
                                    {lobby.map((w) => (
                                        <div key={w.id} className={styles.waitingRow}>
                                            <p className={styles.waitingName}>
                                                {w.name} <span className={styles.waitingUsername}>@{w.username}</span>
                                            </p>
                                            <Button size="small" variant="contained" onClick={() => admitUser(w.id)}
                                                sx={{ background: '#22c55e', minWidth: 0, textTransform: 'none', fontWeight: 600, '&:hover': { background: '#16a34a' } }}>
                                                Admit
                                            </Button>
                                            <Button size="small" variant="outlined" onClick={() => denyUser(w.id)}
                                                sx={{ color: '#ff5e62', borderColor: 'rgba(255,94,98,0.5)', minWidth: 0, textTransform: 'none', fontWeight: 600 }}>
                                                Deny
                                            </Button>
                                        </div>
                                    ))}
                                    <p className={styles.panelSectionTitle}>In the meeting ({participants.length})</p>
                                </> : null}
                                {participants.map((p) => (
                                    <div key={p.id} style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '12px',
                                        padding: '10px 14px',
                                        background: 'rgba(255,255,255,0.04)',
                                        borderRadius: '12px',
                                        border: '1px solid rgba(255,255,255,0.05)',
                                    }}>
                                        <div style={{
                                            width: '34px',
                                            height: '34px',
                                            borderRadius: '50%',
                                            background: 'linear-gradient(135deg, #FF9839, #ff5e62)',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            color: '#fff',
                                            fontWeight: 700,
                                            flexShrink: 0,
                                        }}>{p.name.charAt(0).toUpperCase()}</div>
                                        <p style={{
                                            margin: 0,
                                            fontSize: '0.95rem',
                                            color: 'rgba(255,255,255,0.85)',
                                        }}>{p.name}{p.id === myId ? ' (You)' : ''}{p.isHost ? ' · Host' : ''}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div> : <></>}


                    <div className={styles.buttonContainers}>
                        <IconButton
                            onClick={handleVideo}
                            sx={{
                                color: video ? '#fff' : '#ff5e62',
                                background: video ? 'rgba(255,255,255,0.08)' : 'rgba(255,94,98,0.15)',
                                borderRadius: '14px',
                                width: '52px',
                                height: '52px',
                                transition: 'all 0.2s ease',
                                '&:hover': { background: video ? 'rgba(255,255,255,0.14)' : 'rgba(255,94,98,0.25)' },
                            }}
                        >
                            {video ? <VideocamTwoToneIcon /> : <VideocamOffTwoToneIcon />}
                        </IconButton>

                        <IconButton
                            onClick={handlleAudio}
                            sx={{
                                color: audio ? '#fff' : '#ff5e62',
                                background: audio ? 'rgba(255,255,255,0.08)' : 'rgba(255,94,98,0.15)',
                                borderRadius: '14px',
                                width: '52px',
                                height: '52px',
                                transition: 'all 0.2s ease',
                                '&:hover': { background: audio ? 'rgba(255,255,255,0.14)' : 'rgba(255,94,98,0.25)' },
                            }}
                        >
                            {audio ? <MicNoneTwoToneIcon /> : <MicOffTwoToneIcon />}
                        </IconButton>

                        <IconButton
                            onClick={handleEndCall}
                            sx={{
                                background: 'linear-gradient(135deg, #ff5e62, #d63031)',
                                color: '#fff',
                                borderRadius: '14px',
                                width: '56px',
                                height: '56px',
                                boxShadow: '0 4px 18px rgba(255,94,98,0.35)',
                                transition: 'all 0.2s ease',
                                '&:hover': {
                                    background: 'linear-gradient(135deg, #e64c50, #b52828)',
                                    transform: 'scale(1.05)',
                                },
                            }}
                        >
                            <CallEndTwoToneIcon />
                        </IconButton>

                        {screenAvailable === true ?
                            <IconButton
                                onClick={handleScreen}
                                sx={{
                                    color: screen ? '#FF9839' : '#fff',
                                    background: screen ? 'rgba(255,152,57,0.15)' : 'rgba(255,255,255,0.08)',
                                    borderRadius: '14px',
                                    width: '52px',
                                    height: '52px',
                                    transition: 'all 0.2s ease',
                                    '&:hover': { background: screen ? 'rgba(255,152,57,0.25)' : 'rgba(255,255,255,0.14)' },
                                }}
                            >
                                {screen ? <ScreenShare /> : <ScreenShareOff />}
                            </IconButton> : <></>}

                        <IconButton
                            onClick={() => setShowStats((s) => !s)}
                            title="Call quality"
                            sx={{
                                color: showStats ? '#FF9839' : '#fff',
                                background: showStats ? 'rgba(255,152,57,0.15)' : 'rgba(255,255,255,0.08)',
                                borderRadius: '14px',
                                width: '52px',
                                height: '52px',
                                transition: 'all 0.2s ease',
                                '&:hover': { background: showStats ? 'rgba(255,152,57,0.25)' : 'rgba(255,255,255,0.14)' },
                            }}
                        >
                            <NetworkCheckIcon />
                        </IconButton>

                        <Badge
                            badgeContent={participants.length}
                            sx={{
                                '& .MuiBadge-badge': {
                                    background: 'rgba(255,255,255,0.9)',
                                    color: '#14141c',
                                    fontWeight: 700,
                                    fontSize: '0.7rem',
                                    minWidth: '20px',
                                    height: '20px',
                                    borderRadius: '10px',
                                },
                            }}
                        >
                            <IconButton
                                onClick={() => { setShowPeople(!showPeople); setModal(false); }}
                                sx={{
                                    color: showPeople ? '#FF9839' : '#fff',
                                    background: showPeople ? 'rgba(255,152,57,0.15)' : 'rgba(255,255,255,0.08)',
                                    borderRadius: '14px',
                                    width: '52px',
                                    height: '52px',
                                    transition: 'all 0.2s ease',
                                    '&:hover': { background: showPeople ? 'rgba(255,152,57,0.25)' : 'rgba(255,255,255,0.14)' },
                                }}
                            >
                                <PeopleAltIcon />
                            </IconButton>
                        </Badge>

                        <Badge
                            badgeContent={newMessages}
                            max={99}
                            sx={{
                                '& .MuiBadge-badge': {
                                    background: 'linear-gradient(135deg, #FF9839, #ff5e62)',
                                    color: '#fff',
                                    fontWeight: 700,
                                    fontSize: '0.7rem',
                                    minWidth: '20px',
                                    height: '20px',
                                    borderRadius: '10px',
                                    boxShadow: '0 2px 8px rgba(255,152,57,0.4)',
                                },
                            }}
                        >
                            <IconButton
                                onClick={() => { setModal(!showModal); setShowPeople(false); setNewMessages(0); }}
                                sx={{
                                    color: showModal ? '#FF9839' : '#fff',
                                    background: showModal ? 'rgba(255,152,57,0.15)' : 'rgba(255,255,255,0.08)',
                                    borderRadius: '14px',
                                    width: '52px',
                                    height: '52px',
                                    transition: 'all 0.2s ease',
                                    '&:hover': { background: showModal ? 'rgba(255,152,57,0.25)' : 'rgba(255,255,255,0.14)' },
                                }}
                            >
                                <ChatIcon />
                            </IconButton>
                        </Badge>
                    </div>

                    <video className={styles.meetUserVideo} ref={localVideoRef} autoPlay muted></video>
                    <div className={styles.conferenceView}>
                        {videos.map((video) => (

                            <div key={video.socketId} style={{ position: 'relative' }}>

                                <video
                                    data-socket={video.socketId}
                                    ref={ref => {
                                        // only when it changed: re-assigning the same stream restarts the video (flicker)
                                        if (ref && video.stream && ref.srcObject !== video.stream) {
                                            ref.srcObject = video.stream;
                                        }
                                    }} autoPlay></video>
                                {showStats && peerStats[video.socketId] ?
                                    <div className={styles.statsOverlay}>
                                        <span>Latency {formatStat(peerStats[video.socketId].rttMs, " ms")}</span>
                                        <span>Loss {formatStat(peerStats[video.socketId].lossPct, "%", 1)}</span>
                                        <span>Jitter {formatStat(peerStats[video.socketId].jitterMs, " ms")}</span>
                                        <span>↓ {formatStat(peerStats[video.socketId].recvKbps, " kbps")} · ↑ {formatStat(peerStats[video.socketId].sendKbps, " kbps")}</span>
                                        <span>Sending: {peerStats[video.socketId].quality}</span>
                                    </div> : null}
                                <span style={{
                                    position: 'absolute',
                                    left: '12px',
                                    bottom: '12px',
                                    padding: '4px 10px',
                                    borderRadius: '8px',
                                    background: 'rgba(0,0,0,0.55)',
                                    color: '#fff',
                                    fontSize: '0.8rem',
                                    fontWeight: 600,
                                }}>{(participants.find((p) => p.id === video.socketId) || {}).name || 'Guest'}</span>
                            </div>

                        ))}
                    </div>

                </div>}
        </div>
    );
}
