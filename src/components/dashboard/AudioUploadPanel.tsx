import { useEffect, useRef, useState } from "react";
import { AudioLines, Download, Mic, Square, Upload, AlertCircle } from "lucide-react";
import { LiveSpeechTranscriber, MicWavRecorder, encodeMonoPcmWav, isSpeechRecognitionSupported } from "../../lib/audioWav";
import { isMLBackendConfigured } from "../../lib/mlApi";
import { useApp } from "../../context/AppContext";
import { useCallSimulator } from "../../hooks/useCallSimulator";
import type { ClaimType } from "../../types";

type Speaker = "caller" | "agent";
const languages = [
  ["en-IN", "English (India)"], ["en-US", "English (US)"], ["hi-IN", "Hindi"],
  ["mr-IN", "Marathi"], ["ta-IN", "Tamil"], ["te-IN", "Telugu"], ["bn-IN", "Bengali"],
  ["kn-IN", "Kannada"], ["gu-IN", "Gujarati"], ["ml-IN", "Malayalam"], ["pa-IN", "Punjabi"], ["ur-IN", "Urdu"],
];
const claimTypes: ClaimType[] = ["auto", "home", "health", "life", "commercial", "liability"];

export default function AudioUploadPanel() {
  const { state, dispatch } = useApp();
  const { analyzeAudioFile, submitUtterance, ensureActiveCall, updateLiveAudio } = useCallSimulator();
  const backend = isMLBackendConfigured();
  const browserSpeech = isSpeechRecognitionSupported();
  const [speaker, setSpeaker] = useState<Speaker>("caller");
  const speakerRef = useRef<Speaker>("caller");
  const [language, setLanguage] = useState(backend ? "auto" : "en-IN");
  const languageRef = useRef(language);
  const [claimType, setClaimType] = useState<ClaimType>("auto");
  const [consent, setConsent] = useState(false);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [level, setLevel] = useState(0);
  const [error, setError] = useState("");
  const [url, setUrl] = useState("");
  const recorder = useRef<MicWavRecorder | null>(null);
  const speech = useRef<LiveSpeechTranscriber | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);
  const switching = useRef(false);
  const previousCall = useRef<string | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void speech.current?.stop();
      if (recorder.current) void recorder.current.stop().catch(() => {});
      dispatch({ type: "SET_RECORDING", payload: false });
    };
  }, [dispatch]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  useEffect(() => {
    const id = state.activeCall.call?.id;
    if (previousCall.current && !id) setConsent(false);
    previousCall.current = id;
  }, [state.activeCall.call?.id]);

  const enqueue = (work: () => Promise<unknown>) => {
    queue.current = queue.current.then(work).catch(err => {
      if (mounted.current) setError(err instanceof Error ? err.message : "Transcription failed. Please try again.");
    });
  };
  const startBrowserSpeech = (lang = languageRef.current) => {
    if (!browserSpeech || backend) return;
    const stt = new LiveSpeechTranscriber();
    stt.start({
      lang,
      onInterim: text => dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: text ? speakerRef.current + ": " + text : "" }),
      onFinal: text => {
        const who = speakerRef.current;
        dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: "" });
        enqueue(() => submitUtterance(text, who, claimType));
      },
      onError: message => { if (mounted.current) setError(message); },
    });
    speech.current = stt;
  };
  const changeLanguage = async (next: string) => {
    if (switching.current || next === languageRef.current) return;
    switching.current = true;
    try {
      if (recording) {
        await speech.current?.stop();
        recorder.current?.flushSegment();
      }
      languageRef.current = next;
      setLanguage(next);
      if (recording) startBrowserSpeech(next);
    } finally { switching.current = false; }
  };
  const changeSpeaker = async (next: Speaker) => {
    if (next === speakerRef.current || switching.current) return;
    switching.current = true;
    try {
      if (recording) {
        await speech.current?.stop();
        recorder.current?.flushSegment();
      }
      speakerRef.current = next;
      setSpeaker(next);
      if (recording) startBrowserSpeech();
    } finally { switching.current = false; }
  };
  const start = async () => {
    if (!consent) return;
    setBusy(true); setError(""); setUrl(""); queue.current = Promise.resolve();
    try {
      const rec = new MicWavRecorder();
      await rec.start(setLevel, (samples, rate) => {
        if (!backend) return;
        const who = speakerRef.current;
        const blob = encodeMonoPcmWav(samples, rate);
        const file = new File([blob], "speech.wav", { type: "audio/wav" });
        enqueue(async () => {
          const result = await analyzeAudioFile(file, {
            consentGranted: true, speaker: who, claimType,
            languageHint: languageRef.current === "auto" ? undefined : languageRef.current.split("-")[0],
            rawSamples: samples, rawSampleRate: rate,
          });
          if (!result?.transcript_text && mounted.current) setError("No speech returned. Check the ML service and Whisper model.");
        });
      }, (samples, rate) => { updateLiveAudio(samples, rate, claimType, speakerRef.current); });
      if (!mounted.current) { await rec.stop(); return; }
      recorder.current = rec;
      ensureActiveCall("Live session", claimType);
      dispatch({ type: "SET_RECORDING", payload: true });
      setRecording(true);
      startBrowserSpeech();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Microphone access was denied.");
    } finally { if (mounted.current) setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try {
      await speech.current?.stop();
      const result = await recorder.current?.stop();
      recorder.current = null; speech.current = null;
      if (result) setUrl(URL.createObjectURL(result.file));
      await queue.current;
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save recording."); }
    finally {
      setRecording(false); setBusy(false); setLevel(0);
      dispatch({ type: "SET_RECORDING", payload: false });
      dispatch({ type: "SET_INTERIM_TRANSCRIPT", payload: "" });
    }
  };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]; event.target.value = "";
    if (!file || !consent) return;
    setBusy(true); setError("");
    try {
      const result = await analyzeAudioFile(file, { consentGranted: true, speaker, claimType,
        languageHint: language === "auto" ? undefined : language.split("-")[0] });
      if (!result?.transcript_text) setError("No transcript returned. Connect the ML service for audio transcription.");
    } catch (err) { setError(err instanceof Error ? err.message : "Unable to read audio."); }
    finally { setBusy(false); }
  };
  return <section className="panel capture-panel" id="audio-input" tabIndex={-1}>
    <div className="panel-heading"><span className="icon-tile"><AudioLines size={19}/></span><div><h2>Audio input</h2><p>Capture and transcribe speech</p></div></div>
    <div className="field-group"><span className="field-label">Current speaker</span>
      <div className="segmented" role="group" aria-label="Current speaker">
        {(["caller", "agent"] as const).map(s => <button key={s} type="button" aria-pressed={speaker === s}
          disabled={busy} className={speaker === s ? "selected" : ""} onClick={() => void changeSpeaker(s)}>{s === "caller" ? "Caller" : "Agent"}</button>)}
      </div>
      <p className="field-help">Switch when the speaker changes. Labels are selected manually.</p>
    </div>
    <div className="field-group"><label className="field-label" htmlFor="audio-language">Speech language</label>
      <select id="audio-language" className="control" value={language} disabled={busy} onChange={e => void changeLanguage(e.target.value)}>
        {backend && <option value="auto">Auto-detect language</option>}
        {languages.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
      </select>
    </div>
    <div className="field-group"><label className="field-label" htmlFor="claim-type">Claim type</label>
      <select id="claim-type" className="control" value={claimType} disabled={recording || busy} onChange={e => setClaimType(e.target.value as ClaimType)}>
        {claimTypes.map(t => <option key={t} value={t}>{t[0].toUpperCase() + t.slice(1)}</option>)}
      </select>
    </div>
    <label className="consent-check"><input type="checkbox" checked={consent} disabled={recording || busy} onChange={e => setConsent(e.target.checked)}/> <span>I have permission to record and transcribe.</span></label>
    {recording && <div className="record-meter" aria-label="Microphone level"><span style={{width: Math.max(3, Math.min(100, level * 100)) + "%"}}/></div>}
    <button className={"primary-action " + (recording ? "stop-action" : "")} disabled={busy || !consent}
      onClick={() => void (recording ? stop() : start())}>{recording ? <Square size={16}/> : <Mic size={17}/>}
      {busy ? "Working…" : recording ? "Stop recording" : "Start microphone"}</button>
    <button className="secondary-action" disabled={recording || busy || !consent || !backend} onClick={() => fileInput.current?.click()}><Upload size={16}/> Upload audio</button>
    <input ref={fileInput} type="file" accept="audio/*" hidden onChange={upload}/>
    {url && <a className="text-action" href={url} download="cypher-recording.wav"><Download size={15}/> Download recording</a>}
    <p className="field-help">{backend ? "Whisper transcribes speech at pauses. Auto-detect works best with one language per turn." :
      browserSpeech ? "Browser speech recognition uses the selected language and may send audio to the browser provider." :
      "Speech recognition is unavailable. Connect the ML API to transcribe audio."}</p>
    {error && <p role="alert" className="inline-error"><AlertCircle size={15}/>{error}</p>}
  </section>;
}
