export type VoiceStatus = "off" | "listening-deepgram" | "listening-webspeech" | "error";

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechResultEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface SpeechResultEvent {
  resultIndex: number;
  results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;
}

type SpeechWindow = Window & {
  SpeechRecognition?: new () => SpeechRecognitionLike;
  webkitSpeechRecognition?: new () => SpeechRecognitionLike;
};

/**
 * Dual-tier capture: Deepgram Nova-3 when a server-minted JWT exists,
 * otherwise Web Speech with resultIndex tracking and backoff restarts.
 * Keeps a rolling 10-second transcript.
 */
export class VoiceGuard {
  private buffer: Array<{ text: string; at: number }> = [];
  private recognition: SpeechRecognitionLike | null = null;
  private socket: WebSocket | null = null;
  private recorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private stopped = true;
  private backoffMs = 300;
  private restartTimer: number | null = null;

  constructor(private readonly onStatus: (status: VoiceStatus) => void) {}

  rollingTranscript(): string {
    const cutoff = Date.now() - 10_000;
    this.buffer = this.buffer.filter((entry) => entry.at >= cutoff);
    return this.buffer.map((entry) => entry.text).join(" ").replace(/\s+/g, " ").trim();
  }

  async start(): Promise<void> {
    this.stopped = false;
    try {
      const response = await fetch("/api/voice/token", { method: "POST" });
      const payload = (await response.json()) as { mode?: string; token?: string };
      if (payload.mode === "deepgram" && payload.token) {
        const started = await this.startDeepgram(payload.token);
        if (started) return;
      }
    } catch {
      /* Fall through to the browser recognizer. */
    }
    this.startWebSpeech();
  }

  stop(): void {
    this.stopped = true;
    if (this.restartTimer != null) window.clearTimeout(this.restartTimer);
    this.restartTimer = null;
    try {
      this.recognition?.stop();
    } catch {
      /* already stopped */
    }
    this.recognition = null;
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.close();
    }
    this.socket = null;
    this.recorder?.stop();
    this.recorder = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.onStatus("off");
  }

  private push(text: string): void {
    const cleaned = text.trim();
    if (!cleaned) return;
    this.buffer.push({ text: cleaned, at: Date.now() });
    this.rollingTranscript();
  }

  private async startDeepgram(token: string): Promise<boolean> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const url = "wss://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&interim_results=true";
      this.socket = new WebSocket(url, ["bearer", token]);
      await new Promise<void>((resolve, reject) => {
        const socket = this.socket;
        if (!socket) {
          reject(new Error("no socket"));
          return;
        }
        socket.onopen = () => resolve();
        socket.onerror = () => reject(new Error("deepgram socket"));
      });
      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";
      this.recorder = new MediaRecorder(this.stream, { mimeType });
      this.recorder.ondataavailable = (event) => {
        if (event.data.size > 0 && this.socket?.readyState === WebSocket.OPEN) {
          this.socket.send(event.data);
        }
      };
      this.socket.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            is_final?: boolean;
            channel?: { alternatives?: Array<{ transcript?: string }> };
          };
          const transcript = payload.channel?.alternatives?.[0]?.transcript ?? "";
          if (payload.is_final && transcript) this.push(transcript);
        } catch {
          /* ignore non-json frames */
        }
      };
      this.socket.onclose = () => {
        if (!this.stopped) this.startWebSpeech();
      };
      this.recorder.start(250);
      this.onStatus("listening-deepgram");
      return true;
    } catch {
      this.stream?.getTracks().forEach((track) => track.stop());
      this.stream = null;
      this.socket?.close();
      this.socket = null;
      return false;
    }
  }

  private startWebSpeech(): void {
    const speechWindow = window as SpeechWindow;
    const Ctor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Ctor) {
      this.onStatus("error");
      return;
    }
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-IN";
    recognition.onresult = (event) => {
      let chunk = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result?.isFinal) chunk += ` ${result[0]?.transcript ?? ""}`;
      }
      if (chunk.trim()) this.push(chunk);
    };
    recognition.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      this.onStatus("error");
    };
    recognition.onend = () => {
      if (this.stopped) return;
      this.restartTimer = window.setTimeout(() => {
        if (this.stopped) return;
        try {
          recognition.start();
          this.backoffMs = 300;
          this.onStatus("listening-webspeech");
        } catch {
          this.backoffMs = Math.min(this.backoffMs * 2, 8000);
        }
      }, this.backoffMs);
    };
    this.recognition = recognition;
    try {
      recognition.start();
      this.onStatus("listening-webspeech");
    } catch {
      this.onStatus("error");
    }
  }
}
