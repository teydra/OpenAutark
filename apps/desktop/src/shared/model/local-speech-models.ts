// B-047 D14: the local speech models this PC can download and run itself (sherpa-onnx in the runtime,
// runtime/voice/local/*) – speech to text, size-tiered, with the pinned files (size and SHA-256 each),
// the disk and memory it takes, its languages and licence – and how well each fits this PC (fitLocalSpeech: memory and
// CPU cores; int8 models run on the CPU, so the graphics card does not matter) with one recommended model
// per purpose. Checked on 28.10.2026 against the release assets (asr-models):
//   stt tiny   NVIDIA stt_de FastConformer hybrid large int8, transducer (B-058 G2: German only, punctuation
//              and capitals, token timestamps; CC-BY-4.0) – the German model
//   stt tiny   NVIDIA Canary-180M-Flash int8 (en/de/es/fr, punctuation and capitals; CC-BY-4.0) – English,
//              Spanish, French
//   stt small  NVIDIA Parakeet-TDT-0.6B-v3 int8 (25 European languages, token timestamps; CC-BY-4.0)
// Parakeet's release archive was replaced twice under the same name (14 and 24 Dec 2026). Download only the files
// the engine uses, from fixed revisions. Earlier archive hashes apply only to already installed copies.
// scripts/speech-models-watch.mjs checks the pins daily.
// B-058 G2, measured on the 8 GB reference PC (i3-1215U, 4 threads, 29.10.2026, the app's engine, synthetic
// German speech 41 s clean / echo + 20 dB / echo + 12 dB, the 16.8 s "Hallo." + run-on take; WER):
// FastConformer 0 / 0 / 5.6 / 2.9 %, RTF 0.10–0.20, process peak 460–520 MB; Canary (de) 2–9 %, RTF 0.45–0.65,
// peak ~500 MB, misspells German ("Project", "funktionirt"); Canary (en) 0 % on 33 s. Parakeet not measured
// (it needs ≥ 1.3 GB free; this PC had 0.4–1.0 GB). Whisper turbo is not offered (slower than real time here).
//   vad        Silero VAD (MIT) – fetched with every speech-to-text model, never listed on its own
//   turn       Smart Turn v3.2 (BSD-2-Clause, B-082) – fetched with Silero VAD; both run in the conversation page
//   tagging    CED Mini (B-058, sound events; Apache-2.0) – AUDIO_TAGGER, outside the fit rule and the voice settings
// 17.12.2026: the local reading voice (text to speech) is cut – the model providers' voices and the device's own voice speak.
// `ramMb` is the estimate while loaded (weights plus the ONNX runtime), `sizeMb` the files on disk.
// The same memory rule (memoryFit) rates the local embedding model and – by the usual size of a 4-bit build (localChatRamMb) –
// a local server's chat models; the graphics card is not read (a standard estimate, no benchmark).
// Owns: these ids, figures, files, the fit rule and the turn detector's fixed file names. Never: I/O.

export type LocalSpeechPurpose = 'stt';
export type LocalSpeechTier = 'tiny' | 'small' | 'medium';
/** How the runtime builds the model (runtime/voice/local/addon.ts configs); B-058 'ced': sherpa-onnx AudioTagging `{ model: { ced } }`. */
export type LocalSpeechKind = 'canary' | 'nemo-transducer' | 'silero-vad' | 'ced' | 'smart-turn';

export interface SpeechFile {
  file: string;
  url: string;
  sha256: string;
  bytes: number;
}

export interface LocalSpeechDownload {
  parts: readonly SpeechFile[];
  bytes: number;
  /** SHA-256 of earlier archives: installed copies stay valid. Never accepted for a new download. */
  earlier?: readonly string[];
}

export interface LocalSpeechModel {
  id: string;
  /** B-058 'tagging': sound-event labels (AUDIO_TAGGER), never ranked by fitLocalSpeech or accepted by voice settings. */
  purpose: LocalSpeechPurpose | 'vad' | 'tagging';
  tier: LocalSpeechTier;
  kind: LocalSpeechKind;
  label: string;
  publisher: string;
  /** ISO-639-1 codes. */
  languages: readonly string[];
  licence: string;
  licenceUrl: string;
  /** The files the model needs inside its folder (installed = all present). */
  files: readonly string[];
  download: LocalSpeechDownload;
  sizeMb: number;
  ramMb: number;
  /** The recognizer gives per-token timestamps (word marks, segments). */
  timestamps?: boolean;
  /** B-058 G2: languages this model measured best for among its tier (the fit's tie-break). */
  prefer?: readonly string[];
  note: string;
}

const CC_BY = 'https://creativecommons.org/licenses/by/4.0/';
const PARAKEET_LANGUAGES = ['bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'hr', 'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'ru', 'sk', 'sl', 'sv', 'uk'];
/** One revision per model. Keep the names, the download and the size shown in Settings together. */
function pinned(repository: string, revision: string, files: readonly [string, number, string][], earlier?: readonly string[]) {
  const base = `https://huggingface.co/${repository}/resolve/${revision}/`;
  const parts = files.map(([file, bytes, sha256]) => ({ file, bytes, sha256, url: base + file }));
  return { files: parts.map((part) => part.file), download: { parts, bytes: parts.reduce((sum, part) => sum + part.bytes, 0), earlier } };
}

/** The listed models (speech to text, smallest first – the order never changes with the fit). */
export const LOCAL_SPEECH_MODELS: readonly LocalSpeechModel[] = [
  {
    id: 'fastconformer-de-int8', purpose: 'stt', tier: 'tiny', kind: 'nemo-transducer', label: 'FastConformer German', publisher: 'NVIDIA',
    languages: ['de'], licence: 'CC-BY-4.0', licenceUrl: CC_BY,
    ...pinned('csukuangfj/sherpa-onnx-nemo-transducer-stt_de_fastconformer_hybrid_large_pc-int8', 'df32693bc4328136c455af24035a5ee1ec708df0', [
      ['encoder.int8.onnx', 131_114_014, '10fbb959c36c461afb02ea87c109119eb001f30e91a130663bd6d5bbcba74ba9'],
      ['decoder.int8.onnx', 3_955_863, '4633a4b0a3f21f7ace4df02e772f5b5e63d45f84a71ee1e2660998fc4beb46ad'],
      ['joiner.int8.onnx', 1_408_183, '80f493f2885f6ccbd9cf9c20f4b6c616c2eb6dae48df6a5d4a0653354f7fe66b'],
      ['tokens.txt', 10_686, 'abb1136142604d6d1766ad5060bd4f4b1048d7a096cd094b2d40eec3e666be9f'],
    ], ['73b3cce9f94a19fc04bc54b55abd576b622e3925a84ddd554a95e5984bc11677']),
    sizeMb: 136, ramMb: 450, timestamps: true, prefer: ['de'], note: 'German only, with punctuation and capitals; small, quick and the most accurate for German.',
  },
  {
    id: 'canary-180m-flash-int8', purpose: 'stt', tier: 'tiny', kind: 'canary', label: 'Canary 180M Flash', publisher: 'NVIDIA',
    languages: ['en', 'de', 'es', 'fr'], licence: 'CC-BY-4.0', licenceUrl: CC_BY,
    ...pinned('csukuangfj/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8', '9077164e0d3dd1d5353743e89ceaa1d3a770838c', [
      ['encoder.int8.onnx', 132_678_643, '7a75b4e2a5857a6dcc0819503bbe3fad66943db4a3ccf21d3f27c633667d303f'],
      ['decoder.int8.onnx', 74_437_848, 'e41a2ab9c0c2fe81a1e8ade5a45fb02a74bc4db7d1f91b89a54a25e2cf79cba2'],
      ['tokens.txt', 53_555, '2dae6fc7815f9640645e0c765522b278ee0cef49b482d91f6913e334628d3e77'],
    ], ['7a38ed8b13f014ad632b09ff8d22e0c6f1359dd046af9235d281dfae841b9ab9']),
    sizeMb: 207, ramMb: 500, prefer: ['en'], note: 'English, German, Spanish and French with punctuation; small and quick.',
  },
  {
    id: 'parakeet-tdt-0.6b-v3-int8', purpose: 'stt', tier: 'small', kind: 'nemo-transducer', label: 'Parakeet TDT 0.6B v3', publisher: 'NVIDIA',
    languages: PARAKEET_LANGUAGES, licence: 'CC-BY-4.0', licenceUrl: CC_BY,
    ...pinned('csukuangfj/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8', '47ae16ffe8296c615b38407145d645adf5f9e8c0', [
      ['encoder.int8.onnx', 653_312_901, '269c3819b33395c9a85b68afa6378d76cb52ccb2f38cb9e657285c23e0a1ebe8'],
      ['decoder.int8.onnx', 11_845_274, '0222a86147299d4dee90edf95b6d13827edb42ad8b7c9cf0b2582f030937c0b5'],
      ['joiner.int8.onnx', 6_355_277, 'cbd02f3696e9944970111fb439d9c3fd365a80374565f13f2b9c7007d253fc98'],
      ['tokens.txt', 93_939, 'd58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d'],
    ], ['a2bc508667e1016024d4a335627c1f3d866a0b9e70a2279fed299b18e756e3d1', '5793d0fd397c5778d2cf2126994d58e9d56b1be7c04d13c7a15bb1b4eafb16bf']),
    sizeMb: 672, ramMb: 1_100, timestamps: true, note: '25 European languages with word timing; more accurate, needs more memory.',
  },
];

/** Silero VAD: cuts long recordings into utterances and drops silence; comes with every speech-to-text download. */
export const SILERO_VAD: LocalSpeechModel = {
  id: 'silero-vad', purpose: 'vad', tier: 'tiny', kind: 'silero-vad', label: 'Silero VAD', publisher: 'Silero',
  languages: [], licence: 'MIT', licenceUrl: 'https://github.com/snakers4/silero-vad/blob/master/LICENSE',
  // Mirror of the sherpa-onnx export, checked byte for byte against its original pin.
  ...pinned('LlamaPal/silero-vad', '62381436898075d797f59ab2054a1a8caf5cd52b', [
    ['silero_vad.onnx', 643_854, '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'],
  ]),
  sizeMb: 1, ramMb: 30, note: 'Voice activity detection.',
};

/**
 * B-082 decision 8: Smart Turn v3.2 CPU (int8, pipecat-ai/smart-turn-v3, BSD-2-Clause; 23 languages incl. German) –
 * whether a spoken line is finished, run in the conversation page (ui/lib/turn-models.ts). Pinned to the repo revision
 * of 08.11.2026, SHA-256 from Hugging Face's LFS record. Fetched with Silero VAD, never listed on its own.
 */
export const SMART_TURN: LocalSpeechModel = {
  id: 'smart-turn-v3.2-cpu', purpose: 'vad', tier: 'tiny', kind: 'smart-turn', label: 'Smart Turn v3.2', publisher: 'Pipecat',
  languages: [], licence: 'BSD-2-Clause', licenceUrl: 'https://huggingface.co/pipecat-ai/smart-turn-v3',
  ...pinned('pipecat-ai/smart-turn-v3', 'f766f81d3cfdf7737ac64aad813d91bbfd56bf93', [
    ['smart-turn-v3.2-cpu.onnx', 8_679_182, '2bb026316b14a660486a75b1733cd3fbab8c2fd0314dc9af7be49f8cca967e4f'],
  ]),
  sizeMb: 9, ramMb: 40, note: 'End of turn: whether a spoken line is finished.',
};

/** B-082: where the conversation page loads its turn detector's files – app://app/turn/<name> and the runtime's /turn/<name>. */
export const TURN_ROUTE = '/turn/';
/** onnxruntime-web's single-thread WebAssembly build and its loader, as shipped under node_modules/onnxruntime-web/dist. */
export const ORT_WASM_FILES: readonly string[] = ['ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.mjs'];

/** What one fixed name under TURN_ROUTE serves: an ort file or a model's one file; anything else is no file. */
export function turnFile(name: string): { ort: string } | { model: LocalSpeechModel } | undefined {
  if (ORT_WASM_FILES.includes(name)) return { ort: name };
  const model = [SILERO_VAD, SMART_TURN].find((entry) => entry.files[0] === name);
  return model ? { model } : undefined;
}

/**
 * B-058 G9: CED-mini audio tagging (sherpa-onnx AudioTagging, 527 AudioSet sound classes with scores; 9.6M
 * parameters, AudioSet mAP 49.0). Only the int8 model and labels are needed, not the fp32 model or test files.
 * Weights Apache-2.0 on Hugging Face (mispeech/ced-mini; the training code
 * repo RicherMans/CED is GPL-3.0). `ramMb` is an estimate, not measured. Not in LOCAL_SPEECH_MODELS (no fit, no setting).
 */
export const AUDIO_TAGGER: LocalSpeechModel = {
  id: 'ced-mini', purpose: 'tagging', tier: 'tiny', kind: 'ced', label: 'CED Mini', publisher: 'Xiaomi (mispeech)',
  languages: [], licence: 'Apache-2.0', licenceUrl: 'https://huggingface.co/mispeech/ced-mini',
  ...pinned('k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19', '4da6df50dc47b25f91074b5ef7df4c1cc0dd7d4d', [
    ['model.int8.onnx', 10_451_715, 'ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946'],
    ['class_labels_indices.csv', 14_675, 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'],
  ], ['bec8bfa0af2c20ec3a9e7c6dd6c92d0fb6e96d6b25370ebe7a48e7283a60a02c']),
  sizeMb: 10, ramMb: 80, note: 'Recognises sounds (music, voices, animals, alarms, traffic …) and when they occur.',
};

/** B-058: the local audio taggers (one today); kept apart from the speech lists the fit rule ranks. */
export const LOCAL_TAGGING_MODELS: readonly LocalSpeechModel[] = [AUDIO_TAGGER];

/** A catalog model by id (listed models, the VAD and – B-058 – the audio tagger); `purpose` narrows it. */
export function localSpeechModel(id: string | undefined, purpose?: LocalSpeechPurpose | 'vad' | 'tagging'): LocalSpeechModel | undefined {
  const wanted = (id ?? '').trim();
  const found = wanted === SILERO_VAD.id ? SILERO_VAD : wanted === SMART_TURN.id ? SMART_TURN : LOCAL_SPEECH_MODELS.find((entry) => entry.id === wanted) ?? LOCAL_TAGGING_MODELS.find((entry) => entry.id === wanted);
  return found && (!purpose || found.purpose === purpose) ? found : undefined;
}

/** The ids `settings.voice.localStt` accepts besides '' (validate.ts). */
export const localSpeechIds =(purpose: LocalSpeechPurpose): string[] => LOCAL_SPEECH_MODELS.filter((entry) => entry.purpose === purpose).map((entry) => entry.id);

/** This PC as the fit sees it (memory in MB). */
export interface SpeechHardware { totalRamMb: number; freeRamMb: number; cpuCores: number }

export type LocalSpeechFit = 'good' | 'tight' | 'too-big';

/** One row of voice.localModels. */
export interface LocalSpeechOffer {
  id: string;
  purpose: LocalSpeechPurpose;
  tier: LocalSpeechTier;
  label: string;
  publisher: string;
  /** Download size (MB). */
  downloadMb: number;
  /** Unpacked on disk (MB). */
  sizeMb: number;
  /** Memory while loaded (estimate, MB). */
  ramMb: number;
  languages: string[];
  licence: string;
  licenceUrl: string;
  note: string;
  fit: LocalSpeechFit;
  recommended: boolean;
  installed: boolean;
}

/** Memory kept for Windows, the app and the person's programs (MB). */
export const SPEECH_RAM_RESERVE_MB = 4_096;
/** What a fit means, as Settings and the AI read it. */
export const FIT_WORDS: Readonly<Record<LocalSpeechFit, string>> = { good: 'fits well', tight: 'tight on this PC', 'too-big': 'too big for this PC' };

/** How a local model that takes `ramMb` while loaded fits a PC of `totalRamMb`: well at most half of what the reserve leaves, tight up to all of it. */
export function memoryFit(ramMb: number, totalRamMb: number): LocalSpeechFit {
  const spare = Math.max(0, totalRamMb - SPEECH_RAM_RESERVE_MB);
  return ramMb <= spare / 2 ? 'good' : ramMb <= spare ? 'tight' : 'too-big';
}

/**
 * 21.11.2026: the usual memory of a local chat model on a local server (Ollama, LM Studio …) by its name – the common 4-bit
 * builds take about 0.6 GB per billion parameters plus about 0.5 GB for the runtime and a short context (a standard estimate,
 * never measured here; "30b-a3b" counts all 30B, they are all loaded). Undefined when the name carries no size.
 */
export function localChatRamMb(model: string): number | undefined {
  const size = /(?:^|[^a-z0-9.])(\d{1,3}(?:\.\d)?)b(?![a-z])/i.exec(model.replace(/^.*\//, ''));
  const billions = size ? Number(size[1]) : NaN;
  return Number.isFinite(billions) && billions > 0 ? Math.round(billions * 600 + 500) : undefined;
}

/** The small tier is only recommended with this many cores (a 0.6B encoder on two cores is slow). */
const SMALL_TIER_CORES = 4;

/**
 * The listed models with their fit and one recommended model: of the models that fit well
 * and speak `language`, the one measured best for it (`prefer`, B-058 G2), else the strongest; else the
 * smallest tight one that speaks it; else the same two without the language (then the model that speaks
 * the most languages among equals).
 * Fits well: its memory is at most half of what the reserve leaves of the total – the small tier also
 * needs SMALL_TIER_CORES cores, or 16 GB, or 3 GB free on 8 GB –; at most all of it is tight.
 */
export function fitLocalSpeech(hardware: SpeechHardware, language = 'en', installed: (id: string) => boolean = () => false): LocalSpeechOffer[] {
  const lang = (/^([a-z]{2,3})/i.exec(language.trim())?.[1] ?? 'en').toLowerCase();
  const rows = LOCAL_SPEECH_MODELS.map((entry): LocalSpeechOffer => {
    const roomy = hardware.totalRamMb >= 16_384 || (hardware.totalRamMb >= 8_192 && hardware.freeRamMb >= 3_072);
    const strongEnough = entry.tier === 'tiny' || (hardware.cpuCores >= SMALL_TIER_CORES && roomy);
    const memory = memoryFit(entry.ramMb, hardware.totalRamMb);
    const fit: LocalSpeechFit = memory === 'good' && !strongEnough ? 'tight' : memory;
    return {
      id: entry.id, purpose: entry.purpose as LocalSpeechPurpose, tier: entry.tier, label: entry.label, publisher: entry.publisher,
      downloadMb: Math.round(entry.download.bytes / 1_000_000), sizeMb: entry.sizeMb, ramMb: entry.ramMb, languages: [...entry.languages],
      licence: entry.licence, licenceUrl: entry.licenceUrl, note: entry.note, fit, recommended: false, installed: installed(entry.id),
    };
  });
  const rank = (row: LocalSpeechOffer) => ({ tiny: 1, small: 2, medium: 3 })[row.tier];
  const preferred = (row: LocalSpeechOffer) => (localSpeechModel(row.id)?.prefer?.includes(lang) ? 1 : 0);
  const breadth = (a: LocalSpeechOffer, b: LocalSpeechOffer) => b.languages.length - a.languages.length;
  const strongest = (fit: LocalSpeechFit, speaks: boolean) => rows.filter((row) => row.fit === fit && (!speaks || row.languages.includes(lang))).sort((a, b) => preferred(b) - preferred(a) || rank(b) - rank(a) || breadth(a, b))[0];
  const smallest = (speaks: boolean) => rows.filter((row) => row.fit === 'tight' && (!speaks || row.languages.includes(lang))).sort((a, b) => a.ramMb - b.ramMb || breadth(a, b))[0];
  const pick = strongest('good', true) ?? smallest(true) ?? strongest('good', false) ?? smallest(false);
  if (pick) pick.recommended = true;
  return rows;
}

/** Claude Code as the ear of this PC (runtime/voice/claude/hearing.ts): a Claude login is here (`can`), the person chose it and said yes (`on`),
 *  they had said yes before and turned it off since (`again`: the notice comes once more). */
export interface ClaudeHears { can: boolean; on: boolean; again: boolean }

/** voice.localModels: the rows, whether the local speech engine runs on this PC at all (`error`: why not), and whether anything set up – a login,
 *  a service, a model here or another PC of the person – turns speech into text now (`hears`; SpeechToText.state). */
export interface LocalSpeechModels { models: LocalSpeechOffer[]; engine: { ready: boolean; error?: string }; hears?: 'ready' | 'off' | 'missing'; claude?: ClaudeHears }

/** Progress of one voice.pullLocal (event 'voice.pull'): bytes so far and in all, then 'done' or 'failed'. */
export interface LocalSpeechPull {
  id: string;
  state: 'downloading' | 'unpacking' | 'done' | 'failed';
  done: number;
  total: number;
  error?: string;
  /** The runtime fetches this model on its own behalf (the audio tagger on demand): the notice band shows it. */
  auto?: boolean;
}
