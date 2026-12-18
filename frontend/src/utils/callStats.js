// Call quality numbers from RTCPeerConnection.getStats(), and adaptive video quality.

// ---------- 1) reading the stats ----------

const delta = (now, prev, key) => (prev ? Math.max(0, now[key] - prev[key]) : null);

// Reads one connection's stats. `prev` is the snapshot from the previous reading (or undefined),
// so rates (kbps, loss %) are measured over the time between two readings.
export const readPeerStats = async (pc, prev) => {
    const report = await pc.getStats();

    const snapshot = {
        time: performance.now(),
        bytesReceived: 0,
        bytesSent: 0,
        packetsReceived: 0,
        packetsLost: 0,
    };
    let jitterMs = null;
    let rtcpRttMs = null;
    let sendLoss = null; // share of OUR video packets the other side lost (0..1)
    let selectedPairId = null;

    report.forEach((s) => {
        if (s.type === "inbound-rtp" && s.kind === "video") {
            snapshot.bytesReceived += s.bytesReceived || 0;
            snapshot.packetsReceived += s.packetsReceived || 0;
            snapshot.packetsLost += s.packetsLost || 0;
            if (typeof s.jitter === "number") jitterMs = s.jitter * 1000;
        } else if (s.type === "outbound-rtp" && s.kind === "video") {
            snapshot.bytesSent += s.bytesSent || 0;
        } else if (s.type === "remote-inbound-rtp" && s.kind === "video") {
            if (typeof s.fractionLost === "number") sendLoss = s.fractionLost;
            if (typeof s.roundTripTime === "number") rtcpRttMs = s.roundTripTime * 1000;
        } else if (s.type === "transport" && s.selectedCandidatePairId) {
            selectedPairId = s.selectedCandidatePairId;
        }
    });

    // latency: round-trip time of the network path actually in use
    let pair = selectedPairId ? report.get(selectedPairId) : null;
    if (!pair) {
        report.forEach((s) => {
            if (s.type === "candidate-pair" && s.nominated && s.state === "succeeded") pair = s;
        });
    }
    const rttMs = typeof pair?.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : rtcpRttMs;

    const seconds = prev ? (snapshot.time - prev.time) / 1000 : 0;
    const lost = delta(snapshot, prev, "packetsLost");
    const received = delta(snapshot, prev, "packetsReceived");
    const recvBytes = delta(snapshot, prev, "bytesReceived");
    const sentBytes = delta(snapshot, prev, "bytesSent");

    return {
        snapshot,
        stats: {
            rttMs,
            jitterMs,
            lossPct: lost !== null && lost + received > 0 ? (lost / (lost + received)) * 100 : null,
            recvKbps: recvBytes !== null && seconds > 0 ? (recvBytes * 8) / 1000 / seconds : null,
            sendKbps: sentBytes !== null && seconds > 0 ? (sentBytes * 8) / 1000 / seconds : null,
            sendLoss,
        },
    };
};

// ---------- 2) adaptive quality ----------

// "High" has no cap: on a good network the browser sends what it normally would.
export const QUALITY_LEVELS = [
    { label: "High", maxBitrate: null, scaleResolutionDownBy: 1 },
    { label: "Medium", maxBitrate: 600_000, scaleResolutionDownBy: 1.5 },
    { label: "Low", maxBitrate: 250_000, scaleResolutionDownBy: 2 },
    { label: "Very low", maxBitrate: 120_000, scaleResolutionDownBy: 4 },
];

const BAD_LOSS = 0.08;           // more than 8% of our packets lost → one level down
const GOOD_LOSS = 0.02;          // under 2% ...
const GOOD_READINGS_TO_RISE = 5; // ... for 5 readings in a row (10 s) → one level up

export const INITIAL_QUALITY = { level: 0, goodReadings: 0 };

// Goes down quickly and up slowly, so the quality doesn't keep jumping.
export const nextQuality = (current, sendLoss) => {
    const q = current || INITIAL_QUALITY;
    if (typeof sendLoss !== "number") return q; // no report from the other side yet

    if (sendLoss > BAD_LOSS) {
        return { level: Math.min(q.level + 1, QUALITY_LEVELS.length - 1), goodReadings: 0 };
    }
    if (sendLoss < GOOD_LOSS) {
        const goodReadings = q.goodReadings + 1;
        if (goodReadings >= GOOD_READINGS_TO_RISE && q.level > 0) {
            return { level: q.level - 1, goodReadings: 0 };
        }
        return { level: q.level, goodReadings };
    }
    return { level: q.level, goodReadings: 0 }; // in between: stay
};

// Applies a level to one video sender. Screen shares keep full resolution (so text stays readable)
// and only get a lower bitrate.
export const applyQuality = async (sender, level, isScreenShare) => {
    if (!sender) return;
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) return; // not negotiated yet

    const target = QUALITY_LEVELS[level];
    const scale = isScreenShare ? 1 : target.scaleResolutionDownBy;
    const encoding = params.encodings[0];

    const sameBitrate = target.maxBitrate === null
        ? encoding.maxBitrate === undefined
        : encoding.maxBitrate === target.maxBitrate;
    if (sameBitrate && (encoding.scaleResolutionDownBy ?? 1) === scale) return; // nothing to change

    if (target.maxBitrate === null) delete encoding.maxBitrate;
    else encoding.maxBitrate = target.maxBitrate;
    encoding.scaleResolutionDownBy = scale;

    await sender.setParameters(params);
};
