/**
 * Conductor PWA - Voice Recorder Module
 *
 * Records user voice via MediaRecorder, processes recordings into trimmed mono-24k AudioBuffers.
 * Part of the "My Voice" synthetic pack system for recording custom cues.
 *
 * Requires: audioContext provider (wired by app), audioBake.js for encodeAudioBufferToWav.
 * Does not require: any external libraries.
 */

// ─── Module state ───────────────────────────────────────────────────────────

/** @type {function(): AudioContext|null} */
let _audioContextProvider = null;

/**
 * The take in progress. Its recorder events only ever touch their own take, so
 * a late event from an abandoned one cannot reach the next.
 * @type {{recorder: MediaRecorder, stream: MediaStream, chunks: Blob[], error: (Error|null),
 *         result: ({blob: Blob}|{error: Error}|null), waiter: (function()|null)}|null}
 */
let _take = null;

/** Bumped by start, stop and cancel; a start that is no longer current gives up. */
let _startGen = 0;

/** @type {string} 'idle' | 'recording' | 'stopping' */
let _state = 'idle';

/** The recorder instance that made the latest start(); only it can stop that take. */
let _owner = null;

/** How long stop() waits for a stop event before giving up on it. */
const STOP_WAIT_MS = 2000;

/** How long an errored recorder gets to hand over the audio it already has. */
const ERROR_WAIT_MS = 500;

// ─── Public API ──────────────────────────────────────────────────────────

/**
 * Set the AudioContext provider function.
 * Call this once at app boot to wire the shared AudioContext.
 * @param {function(): AudioContext|null} providerFn
 */
function setAudioContextProvider(providerFn) {
    _audioContextProvider = providerFn;
}

/**
 * Check whether this browser supports voice recording.
 * @returns {boolean}
 */
function isVoiceRecorderSupported() {
    return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia &&
              typeof MediaRecorder !== 'undefined');
}

/**
 * Factory: create a voice recorder instance. All instances share one microphone:
 * starting one abandons whatever another was doing, and that one's `onReplaced`
 * (if set) is called so its UI can go back to idle.
 * @returns {VoiceRecorder}
 */
function createVoiceRecorder() {
    const instance = {
        isSupported: isVoiceRecorderSupported,
        start: () => voiceRecorderStart(instance),
        stop: () => voiceRecorderStop(instance),
        cancel: () => voiceRecorderCancel(instance),
        getState: () => voiceRecorderGetState(instance),
        onReplaced: null,
    };
    return instance;
}

/** Release the microphone behind a stream. */
function _stopTracks(stream) {
    for (const track of stream.getTracks()) {
        try { track.stop(); } catch (e) { /* ignore */ }
    }
}

/** The error for a take that was cancelled or replaced. Callers ignore it. */
function _abortError() {
    return new DOMException('Recording cancelled', 'AbortError');
}

/** What a take has to show: its audio, or the error if an error left it none. */
function _takeResult(take) {
    const blob = new Blob(take.chunks, { type: take.recorder.mimeType });
    return (take.error && blob.size === 0) ? { error: take.error } : { blob };
}

/** Record how a take ended, release its mic, and wake a waiting stop(). */
function _finishTake(take, result) {
    if (take.result) return;
    take.result = result;
    _stopTracks(take.stream);
    if (take.waiter) take.waiter();
}

/**
 * Force the recorder back to a clean idle state, tearing down any dangling
 * MediaRecorder / mic stream. Used to recover when a previous session was left
 * mid-flight — e.g. a recording that was started but never stopped, or (a known
 * iOS Safari quirk) a stop() whose onstop/onerror never fired. Only one recording
 * can be active at a time, so this is always safe to call before a new start.
 */
function _forceResetRecorder() {
    const take = _take;
    _take = null;
    _state = 'idle';
    if (!take) return;
    try {
        if (take.recorder.state !== 'inactive') take.recorder.stop();
    } catch (e) { /* recorder already torn down — ignore */ }
    _finishTake(take, { error: _abortError() });
}

/** Drop any take or pending start and tell the instance that had it. */
function _abandon(nextOwner) {
    const previous = _owner;
    const busy = _state !== 'idle';
    _startGen++;
    _forceResetRecorder();
    if (busy && previous !== nextOwner && previous.onReplaced) {
        try { previous.onReplaced(); } catch (e) { console.warn(e); }
    }
}

/** Release the microphone no matter which instance holds it. */
function releaseMicrophone() {
    _abandon(null);
}

/**
 * Start recording from the user's microphone.
 * @returns {Promise<void>} Resolves when recording has begun.
 * @throws {Error} If mic access is denied or not available. An 'AbortError' means
 *   stop(), cancel() or a newer start() arrived while access was still being
 *   asked for; nothing is recording and there is nothing to report.
 */
async function voiceRecorderStart(owner) {
    // A prior session may be left dangling (started-but-not-stopped, or a stop
    // that never fired its onstop). Recover instead of wedging the recorder.
    _abandon(owner);
    _owner = owner;
    const gen = _startGen;
    _state = 'recording';

    let stream = null;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // Given up on while the permission prompt was open: hand the mic back.
        if (gen !== _startGen) throw _abortError();

        // Create MediaRecorder with MIME type negotiation
        const recorder = new MediaRecorder(stream, { mimeType: negotiateMimeType() });
        const take = { recorder, stream, chunks: [], error: null, result: null, waiter: null };

        recorder.ondataavailable = (e) => {
            if (e.data.size > 0) take.chunks.push(e.data);
        };
        // Attached now, not in stop(): the browser can stop a recorder on its own.
        recorder.onstop = () => _finishTake(take, _takeResult(take));
        // The audio captured so far usually follows an error; wait for it.
        recorder.onerror = (e) => {
            take.error = (e && e.error) || new DOMException('Recording failed', 'UnknownError');
            setTimeout(() => _finishTake(take, _takeResult(take)), ERROR_WAIT_MS);
        };

        recorder.start();
        _take = take;
    } catch (e) {
        if (stream) _stopTracks(stream);
        // A stale start must not reset the state a newer one now owns.
        if (gen !== _startGen) throw _abortError();
        _state = 'idle';
        throw e;
    }
}

/**
 * Stop recording and return the recorded Blob.
 * @returns {Promise<Blob>} The recorded audio as a Blob.
 * @throws {Error} If not currently recording. An 'AbortError' means recording had
 *   not begun yet (permission still pending), was cancelled, or another instance
 *   has the microphone; nothing to report.
 */
async function voiceRecorderStop(owner) {
    if (owner !== _owner) throw _abortError();
    if (_state !== 'recording') {
        throw new Error('Cannot stop recording: not in recording state');
    }

    _startGen++;
    const take = _take;
    if (!take) {
        _state = 'idle';
        throw _abortError();
    }
    _state = 'stopping';

    return new Promise((resolve, reject) => {
        let timer = null;
        take.waiter = () => {
            clearTimeout(timer);
            take.waiter = null;
            if (_take === take) {
                _take = null;
                _state = 'idle';
            }
            if (take.result.error) reject(take.result.error);
            else resolve(take.result.blob);
        };

        if (take.result) {
            take.waiter();
            return;
        }
        // Some browsers never fire the stop event; don't wait on it forever.
        timer = setTimeout(() => _finishTake(take, _takeResult(take)), STOP_WAIT_MS);
        // Inactive already means the browser stopped it and the event is queued.
        if (take.recorder.state !== 'inactive') {
            try {
                take.recorder.stop();
            } catch (e) {
                take.error = e;
                _finishTake(take, _takeResult(take));
            }
        }
    });
}

/**
 * Cancel recording without saving.
 * Immediately stops and discards data, including a start still waiting for
 * microphone permission.
 * @returns {void}
 */
function voiceRecorderCancel(owner) {
    if (owner !== _owner) return;
    _startGen++;
    _forceResetRecorder();
}

/**
 * Get current recording state.
 * @returns {'idle' | 'recording' | 'stopping'}
 */
function voiceRecorderGetState(owner) {
    return owner === _owner ? _state : 'idle';
}

// ─── Processing helpers ──────────────────────────────────────────────────────

/**
 * Decode a recorded Blob (any browser-native container) to an AudioBuffer.
 * The browser always decodes its own recording format.
 * @param {Blob} blob
 * @returns {Promise<AudioBuffer>}
 * @throws {Error} If decoding fails or no AudioContext available.
 */
async function decodeRecordingBlob(blob) {
    const ctx = _audioContextProvider ? _audioContextProvider() : null;
    if (!ctx) {
        throw new Error('No AudioContext available');
    }

    const arrayBuffer = await blob.arrayBuffer();
    return await ctx.decodeAudioData(arrayBuffer);
}

/**
 * Trim leading/trailing silence from an AudioBuffer using RMS-based detection.
 * Applies ~50ms linear fade-in/out at trimmed edges.
 *
 * Error contract: If all audio is below the silence threshold, throws an error
 * with message containing "No audio detected" (UI phase can catch and display).
 *
 * @param {AudioBuffer} audioBuffer
 * @param {Object} opts - { rmsThreshold: 0.01, windowMs: 50, fadeMs: 50 }
 * @returns {AudioBuffer} Trimmed buffer (mono-channel extraction, or pass-through if stereo used as-is).
 * @throws {Error} If the audio is entirely silent.
 */
function trimSilence(audioBuffer, opts = {}) {
    const threshold = opts.rmsThreshold ?? 0.01;
    const windowMs = opts.windowMs ?? 50;
    const fadeMs = opts.fadeMs ?? 50;

    const sr = audioBuffer.sampleRate;
    const ch = audioBuffer.getChannelData(0);
    const windowSamples = Math.max(1, Math.round(sr * windowMs / 1000));
    const fadeSamples = Math.max(1, Math.round(sr * fadeMs / 1000));

    // Find first non-silent window
    let startIdx = 0;
    let foundAudio = false;
    for (let i = 0; i + windowSamples <= ch.length; i++) {
        const rms = calculateRMS(ch, i, windowSamples);
        if (rms > threshold) {
            startIdx = Math.max(0, i - windowSamples);
            foundAudio = true;
            break;
        }
    }

    // If no audio found in first scan, the entire buffer is silent
    if (!foundAudio) {
        throw new Error('No audio detected: entire recording is below silence threshold');
    }

    // Find last non-silent window
    let endIdx = ch.length;
    for (let i = ch.length - windowSamples; i >= 0; i--) {
        const rms = calculateRMS(ch, i, windowSamples);
        if (rms > threshold) {
            endIdx = Math.min(ch.length, i + windowSamples * 2);
            break;
        }
    }

    // Check if anything is left (second check as safety)
    if (startIdx >= endIdx) {
        throw new Error('No audio detected: entire recording is below silence threshold');
    }

    // Require at least 100ms of audio
    const durationMs = (endIdx - startIdx) / sr * 1000;
    if (durationMs < 100) {
        throw new Error('No audio detected: recording too short after silence trim (' + Math.round(durationMs) + 'ms)');
    }

    const newLength = endIdx - startIdx;
    const ctx = _audioContextProvider ? _audioContextProvider() : null;
    if (!ctx) {
        throw new Error('No AudioContext available');
    }

    const trimmed = ctx.createBuffer(1, newLength, sr);
    const outCh = trimmed.getChannelData(0);

    // Copy trimmed audio
    for (let i = 0; i < newLength; i++) {
        outCh[i] = ch[startIdx + i];
    }

    // Apply fade-in
    for (let i = 0; i < Math.min(fadeSamples, newLength); i++) {
        const t = i / fadeSamples;
        outCh[i] *= t;
    }

    // Apply fade-out
    for (let i = Math.max(0, newLength - fadeSamples); i < newLength; i++) {
        const t = (newLength - i) / fadeSamples;
        outCh[i] *= t;
    }

    return trimmed;
}

/**
 * Resample and downmix an AudioBuffer to mono 24 kHz.
 * @param {AudioBuffer} audioBuffer
 * @returns {Promise<AudioBuffer>} Mono 24 kHz buffer.
 * @throws {Error} If no AudioContext available or resampling fails.
 */
async function resampleToMono24k(audioBuffer) {
    const ctx = _audioContextProvider ? _audioContextProvider() : null;
    if (!ctx) {
        throw new Error('No AudioContext available');
    }

    const sr = audioBuffer.sampleRate;
    const targetSr = 24000;

    // If already mono 24k, return as-is
    if (audioBuffer.numberOfChannels === 1 && sr === targetSr) {
        return audioBuffer;
    }

    // OfflineAudioContext for resampling + downmix
    const framesToRender = Math.ceil(audioBuffer.duration * targetSr);
    const Ctor = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Ctor) {
        throw new Error('OfflineAudioContext not available');
    }

    const offlineCtx = new Ctor(1, framesToRender, targetSr);

    // Create buffer source and connect to stereo-to-mono gainNode
    const source = offlineCtx.createBufferSource();
    source.buffer = audioBuffer;

    // Downmix by connecting each channel and averaging
    if (audioBuffer.numberOfChannels === 1) {
        // Already mono, just connect
        source.connect(offlineCtx.destination);
    } else {
        // Stereo → mono: create gains for each channel and average
        const gains = [];
        for (let i = 0; i < audioBuffer.numberOfChannels; i++) {
            const gain = offlineCtx.createGain();
            gain.gain.value = 1 / audioBuffer.numberOfChannels;
            gain.connect(offlineCtx.destination);
            gains.push(gain);
        }

        // Connect source channels to gains
        for (let i = 0; i < Math.min(audioBuffer.numberOfChannels, 2); i++) {
            source.connect(gains[i], i);
        }
    }

    source.start(0);
    return await offlineCtx.startRendering();
}

/**
 * Process a recording in one call: decode → trim → resample.
 * @param {Blob} recordingBlob
 * @returns {Promise<{audioBuffer: AudioBuffer, wavBytes: ArrayBuffer}>}
 * @throws {Error} If any step fails (including "No audio detected").
 */
async function processRecording(recordingBlob) {
    const decoded = await decodeRecordingBlob(recordingBlob);
    const trimmed = trimSilence(decoded);
    const resampled = await resampleToMono24k(trimmed);

    // WAV-encode using the existing global function from audioBake.js
    if (typeof encodeAudioBufferToWav === 'undefined') {
        throw new Error('encodeAudioBufferToWav not available: audioBake.js must load first');
    }

    const wavBytes = encodeAudioBufferToWav(resampled);

    return {
        audioBuffer: resampled,
        wavBytes: wavBytes,
    };
}

// ─── Helpers ────────────────────────────────────────────────────────────

/**
 * Calculate RMS energy of a slice.
 * @param {Float32Array} samples
 * @param {number} startIdx
 * @param {number} length
 * @returns {number}
 */
function calculateRMS(samples, startIdx, length) {
    let sum = 0;
    for (let i = 0; i < length; i++) {
        const s = samples[startIdx + i];
        sum += s * s;
    }
    return Math.sqrt(sum / length);
}

/**
 * Negotiate a MIME type for MediaRecorder.
 * Tries common formats in order of preference.
 * @returns {string} A MIME type string, or empty for browser default.
 */
function negotiateMimeType() {
    const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
    ];

    for (const mime of candidates) {
        if (MediaRecorder.isTypeSupported(mime)) {
            return mime;
        }
    }

    // Fall back to browser default (empty string)
    return '';
}
