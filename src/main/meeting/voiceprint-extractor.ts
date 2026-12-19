import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { app } from 'electron';
import { VOICEPRINT_MODEL_FILENAME } from './meeting-cloud-voiceprints';
import { l2Normalize } from './voiceprint-matcher';

type SherpaStream = {
  acceptWaveform(input: { sampleRate: number; samples: Float32Array }): void;
  inputFinished(): void;
};

type SherpaExtractorInstance = {
  dim: number;
  createStream(): SherpaStream;
  isReady(stream: SherpaStream): boolean;
  compute(stream: SherpaStream, enableExternalBuffer?: boolean): Float32Array;
};

type SherpaModule = {
  SpeakerEmbeddingExtractor: new (config: {
    model: string;
    numThreads?: number;
    debug?: number;
    provider?: string;
  }) => SherpaExtractorInstance;
};

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, fsConstants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function bundledVoiceprintModelPath(): string {
  const baseDir = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources');
  return join(baseDir, 'models', 'voiceprint', VOICEPRINT_MODEL_FILENAME);
}

/** Lazily loads `sherpa-onnx-node` + built-in client ONNX model for 100% local speaker embedding extraction. */
export class VoiceprintExtractor {
  readonly modelPath: string;
  private extractor: SherpaExtractorInstance | null = null;

  constructor(customModelPath?: string) {
    this.modelPath = customModelPath ?? bundledVoiceprintModelPath();
  }

  async isReady(): Promise<boolean> {
    if (this.extractor) return true;
    return await exists(this.modelPath);
  }

  private async ensureExtractor(): Promise<SherpaExtractorInstance | null> {
    if (this.extractor) return this.extractor;
    if (!(await exists(this.modelPath))) return null;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const sherpa = require('sherpa-onnx-node') as SherpaModule;
      this.extractor = new sherpa.SpeakerEmbeddingExtractor({
        model: this.modelPath,
        numThreads: 2,
        debug: 0,
        provider: 'cpu',
      });
      return this.extractor;
    } catch {
      return null;
    }
  }

  async extractEmbedding(samples16k: Float32Array): Promise<number[] | null> {
    if (samples16k.length < 16_000) return null;
    const extractor = await this.ensureExtractor();
    if (!extractor) return null;
    const stream = extractor.createStream();
    stream.acceptWaveform({ sampleRate: 16_000, samples: samples16k });
    stream.inputFinished();
    if (!extractor.isReady(stream)) return null;
    const raw = extractor.compute(stream, false);
    return l2Normalize(raw);
  }
}
