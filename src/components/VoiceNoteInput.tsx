import { useCallback, useEffect, useRef, useState } from 'react';
import { cleanSpokenTranscript } from '../lib/preLeadHelpers';
import { inputClass } from './ui';

export interface VoiceAudioAttachment {
  audioBase64: string;
  audioMime: string;
  audioDurationSec: number;
  previewUrl: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function formatRecTime(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, '0');
  return `${m}:${s}`;
}

const SPEECH_LANGS = [
  { code: 'en-IN', label: 'EN (India)' },
  { code: 'en-US', label: 'EN (US)' },
  { code: 'hi-IN', label: 'Hindi' },
] as const;

export function VoiceNoteInput({
  value,
  onChange,
  audio,
  onAudioChange,
  onVoiceTranscriptUsed,
  onSubmitShortcut,
  placeholder = 'Tap "Speak" to turn your voice into clear notes, record a voice clip, or type…',
  rows = 3,
  compact = false,
  disabled = false,
}: {
  value: string;
  onChange: (next: string) => void;
  audio: VoiceAudioAttachment | null;
  onAudioChange: (next: VoiceAudioAttachment | null) => void;
  onVoiceTranscriptUsed?: () => void;
  onSubmitShortcut?: () => void;
  placeholder?: string;
  rows?: number;
  compact?: boolean;
  disabled?: boolean;
}) {
  const speechSupported = getSpeechRecognitionCtor() !== null;
  const mediaSupported =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined';

  const [listening, setListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [speechLang, setSpeechLang] = useState<string>('en-IN');
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onVoiceUsedRef = useRef(onVoiceTranscriptUsed);

  useEffect(() => {
    valueRef.current = value;
    onChangeRef.current = onChange;
    onVoiceUsedRef.current = onVoiceTranscriptUsed;
  }, [value, onChange, onVoiceTranscriptUsed]);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const shouldKeepListeningRef = useRef(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<BlobPart[]>([]);
  const recTimerRef = useRef<number | null>(null);
  const recStartRef = useRef<number>(0);

  const stopListening = useCallback(() => {
    shouldKeepListeningRef.current = false;
    setListening(false);
    setInterimText('');
    try {
      recognitionRef.current?.stop();
    } catch {
      // Ignore already stopped
    }
    recognitionRef.current = null;
  }, []);

  const stopRecording = useCallback(() => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    setRecording(false);
  }, []);

  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        // Ignore
      }
      if (recTimerRef.current !== null) {
        window.clearInterval(recTimerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore
        }
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const startListening = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError(
        'Live voice-to-text is not supported in this browser. Try Chrome or Edge, or use Voice Clip.'
      );
      return;
    }
    if (recording) stopRecording();
    setVoiceError(null);

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = speechLang;

    rec.onresult = (event: SpeechRecognitionEventLike) => {
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) {
          finalChunk += ` ${transcript}`;
        } else {
          interim += ` ${transcript}`;
        }
      }
      setInterimText(interim.trim());
      if (finalChunk.trim()) {
        const updated = cleanSpokenTranscript(valueRef.current, finalChunk);
        valueRef.current = updated;
        onChangeRef.current(updated);
        onVoiceUsedRef.current?.();
      }
    };

    rec.onerror = (event: { error?: string }) => {
      const code = event?.error ?? '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setVoiceError(
          'Microphone access was blocked. Allow mic permission in your browser and try again.'
        );
        stopListening();
      } else if (code === 'no-speech') {
        // Silent pause — ignore
      } else if (code && code !== 'aborted') {
        setVoiceError(
          `Voice recognition error (${code}). You can still record a Voice Clip or type.`
        );
        stopListening();
      }
    };

    rec.onend = () => {
      if (shouldKeepListeningRef.current) {
        try {
          rec.start();
        } catch {
          stopListening();
        }
      } else {
        setListening(false);
        setInterimText('');
      }
    };

    try {
      shouldKeepListeningRef.current = true;
      recognitionRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setVoiceError('Could not start microphone dictation.');
      stopListening();
    }
  };

  const startRecording = async () => {
    if (!mediaSupported) {
      setVoiceError('Audio recording is not available in this browser.');
      return;
    }
    if (listening) stopListening();
    setVoiceError(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const chosenType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, {
        ...(chosenType ? { mimeType: chosenType } : {}),
        audioBitsPerSecond: 32000,
      });

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          audioChunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        const mime = (recorder.mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
        const blob = new Blob(audioChunksRef.current, { type: mime });
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        if (blob.size === 0) return;
        const durationSec = Math.max(1, Math.round((Date.now() - recStartRef.current) / 1000));
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!dataUrl) return;
          const previewUrl = URL.createObjectURL(blob);
          onAudioChange({
            audioBase64: dataUrl,
            audioMime: mime,
            audioDurationSec: durationSec,
            previewUrl,
          });
        };
        reader.readAsDataURL(blob);
      };

      mediaRecorderRef.current = recorder;
      recStartRef.current = Date.now();
      setRecSeconds(0);
      setRecording(true);
      recorder.start(250);

      recTimerRef.current = window.setInterval(() => {
        const elapsed = Math.round((Date.now() - recStartRef.current) / 1000);
        setRecSeconds(elapsed);
        if (elapsed >= 120) {
          stopRecording();
        }
      }, 500);
    } catch {
      setVoiceError('Microphone permission denied or no microphone found.');
      setRecording(false);
    }
  };

  return (
    <div className="space-y-2">
      {/* Voice Controls Bar */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled}
          onClick={() => (listening ? stopListening() : startListening())}
          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
            listening
              ? 'border-rose-400 bg-rose-600 text-white shadow-sm animate-pulse'
              : speechSupported
                ? 'border-teal-300 bg-teal-50 text-teal-800 hover:bg-teal-100'
                : 'border-slate-200 bg-slate-100 text-slate-500'
          }`}
        >
          <svg
            className="h-4 w-4 shrink-0"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
            <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="23" />
            <line x1="8" y1="23" x2="16" y2="23" />
          </svg>
          {listening ? 'Stop Speaking' : 'Speak (Voice → Words)'}
        </button>

        {speechSupported ? (
          <select
            aria-label="Speech language"
            value={speechLang}
            disabled={listening || disabled}
            onChange={(e) => setSpeechLang(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-semibold text-slate-600 outline-none focus:border-teal-600"
          >
            {SPEECH_LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        ) : null}

        {mediaSupported ? (
          <button
            type="button"
            disabled={disabled}
            onClick={() => (recording ? stopRecording() : void startRecording())}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer disabled:opacity-50 ${
              recording
                ? 'border-amber-400 bg-amber-600 text-white shadow-sm animate-pulse'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <span
              className={`h-2.5 w-2.5 rounded-full ${recording ? 'bg-white' : 'bg-rose-500'}`}
            />
            {recording ? `Stop Voice Clip (${formatRecTime(recSeconds)})` : 'Record Voice Clip'}
          </button>
        ) : null}

        {!compact && listening ? (
          <span className="text-[11px] font-semibold text-rose-600">
            Listening… speak naturally, words appear below automatically
          </span>
        ) : null}
      </div>

      {/* Textarea */}
      <textarea
        rows={rows}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && onSubmitShortcut) {
            e.preventDefault();
            onSubmitShortcut();
          }
        }}
        placeholder={placeholder}
        className={`${inputClass} resize-y text-sm leading-relaxed`}
      />

      {/* Live Interim Speech Preview */}
      {listening && interimText ? (
        <div className="rounded-lg border border-teal-200 bg-teal-50/70 px-3 py-1.5 text-xs text-teal-900">
          <span className="font-bold text-teal-700">Hearing: </span>
          <span className="italic">{interimText}</span>
        </div>
      ) : null}

      {/* Attached Recorded Voice Clip Preview */}
      {audio ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2">
          <span className="text-[11px] font-bold text-amber-900">
            🎙️ Voice Clip ({formatRecTime(audio.audioDurationSec)})
          </span>
          <audio controls src={audio.previewUrl} className="h-8 max-w-full flex-1" />
          <button
            type="button"
            onClick={() => {
              URL.revokeObjectURL(audio.previewUrl);
              onAudioChange(null);
            }}
            className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
          >
            Remove Clip
          </button>
        </div>
      ) : null}

      {voiceError ? (
        <p role="alert" className="text-xs font-medium text-rose-600">
          {voiceError}
        </p>
      ) : null}
    </div>
  );
}
