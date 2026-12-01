import { spawn } from "node:child_process";
import { BEAT_SAMPLE_RATE, detectBeats, type BeatAnalysis } from "./beatDetect.js";
import { EngineError } from "./errors.js";

export { BEAT_CONFIDENCE_MIN, BEAT_SAMPLE_RATE, detectBeats, type BeatAnalysis } from "./beatDetect.js";

const FFMPEG = process.env.FFMPEG_PATH ?? "ffmpeg";

/**
 * Lê um trecho do áudio como amostras mono (BEAT_SAMPLE_RATE Hz, float de 32 bits),
 * pelo FFmpeg com array de argumentos (nunca via shell).
 */
export function decodeMono(file: string, start: number, length: number): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const args = [
      "-hide_banner", "-nostdin", "-v", "error",
      "-ss", start.toFixed(6), "-t", length.toFixed(6), "-i", file,
      "-ac", "1", "-ar", String(BEAT_SAMPLE_RATE), "-f", "f32le", "pipe:1",
    ];
    const child = spawn(FFMPEG, args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
    child.stdout.on("data", (d: Buffer) => chunks.push(d));
    child.stderr.on("data", (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new EngineError("unreadable_audio", "Não foi possível ler o áudio para encontrar as batidas", { stderr }));
        return;
      }
      const data = Buffer.concat(chunks);
      const samples = new Float32Array(Math.floor(data.length / 4));
      for (let i = 0; i < samples.length; i++) samples[i] = data.readFloatLE(i * 4);
      resolve(samples);
    });
  });
}

/** Batidas do trecho [start, start + length) de um arquivo de áudio. */
export async function analyzeBeats(file: string, start: number, length: number): Promise<BeatAnalysis> {
  return detectBeats(await decodeMono(file, start, length), BEAT_SAMPLE_RATE);
}
