// ============================================================
// FILE: src/app/api/projects/start-render/route.ts
// ============================================================
// COMMIT 12 — Image quality (Freepik + news-event detection)
// COMMIT 12.5 — Listicle scene splitting
// COMMIT 14 — Cuisine query polish
// COMMIT 14.5 — Whisper vocabulary hint
// COMMIT 15 — Sanitizer whitelist
// COMMIT 16a — Audio-first static-image video support (NEW)
//
// Adds support for video_type === "audio_static": a single
// user-provided image stretched across the full video duration,
// with normal narration + captions but NO scene splitting and
// NO Pexels/DALL-E image generation.
//
// Use case: motivational, podcast, audiobook, sleep meditation —
// any audio-heavy content where the visual is brand texture
// rather than a story device.
//
// Cost: image generation cost drops from ~$0.08 per scene to
// $0.00 (image is provided). Saves $0.40–$2.00 on long-form.
// ============================================================

import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

import { recordPremiumVoiceUsage } from "@/lib/premiumVoiceUsage";

type AnySupabaseClient = SupabaseClient<any, any, any>;
export const runtime = "nodejs";

type CaptionWord = { word: string; start: number; end: number };

type Scene = {
  index: number;
  title: string;
  narrationText: string;
  imagePrompt: string;
  imageUrl: string | null;
  imageObjectPath: string | null;
  startSec: number;
  endSec: number;
  transition: "crossfade" | "fade-black" | "slide-left" | "zoom-in";
  imageSource?: "pexels" | "pixabay" | "freepik" | "dalle" | "upload";
};

type SceneSplitResult = {
  index: number;
  title: string;
  narrationText: string;
  imagePrompt: string;
  startWordIndex: number;
  endWordIndex: number;
  transition: string;
};

type ProjectRow = {
  id: string;
  user_id: string;
  status: string | null;
  topic: string | null;
  topic_instructions: string | null;
  style: string | null;
  voice: string | null;
  length: string | null;
  resolution: string | null;
  language: string | null;
  tone: string | null;
  music: string | null;
  script: string | null;
  video_url: string | null;
  pending_video_url: string | null;
  active_job_id: string | null;
  render_attempt: number | null;
  voice_provider: string | null;
  voice_id: string | null;
  audio_url: string | null;
  audio_object_path: string | null;
  caption_words: CaptionWord[] | null;
  scenes: Scene[] | null;
  image_source: string | null;
  elevenlabs_voice_id: string | null;
  // 🆕 Commit 16a — Audio-first static video fields
  static_image_url: string | null;
  static_image_source: string | null;
};

function nowIso() {
  return new Date().toISOString();
}

function clamp(n: number, lo: number, hi: number) {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}

function lengthToSeconds(lengthStr: string | null): number {
  if (!lengthStr) return 60;
  const s = String(lengthStr).toLowerCase().trim();
  const secMatch = s.match(/(\d+)\s*(sec|secs|second|seconds)\b/);
  if (secMatch) return clamp(Number(secMatch[1]), 10, 1800);
  const minMatch = s.match(/(\d+)\s*(min|mins|minute|minutes)\b/);
  if (minMatch) return clamp(Number(minMatch[1]) * 60, 10, 1800);
  if (s.includes("5")) return 300;
  if (s.includes("8")) return 480;
  if (s.includes("12")) return 720;
  if (s.includes("16")) return 960;
  if (s.includes("20")) return 1200;
  if (s.includes("24")) return 1440;
  if (s.includes("30")) return 1800;
  return 60;
}

function countWords(text: string): number {
  return (text || "").trim().split(/\s+/).filter(Boolean).length;
}

/* ============================================================
   Whitelist of safe Title-cased words (Commit 15)
============================================================ */
const SAFE_TITLECASED_WORDS: Set<string> = new Set([
  // Nationalities & Ethnicities
  "algerian","angolan","beninese","botswanan","burkinabe","burundian","cameroonian",
  "cape","verdean","chadian","comoran","congolese","djiboutian","egyptian","equatorial",
  "guinean","eritrean","ethiopian","gabonese","gambian","ghanaian","guinean","ivorian",
  "kenyan","lesotho","liberian","libyan","malagasy","malawian","malian","mauritanian",
  "mauritian","moroccan","mozambican","namibian","nigerien","nigerian","rwandan",
  "senegalese","seychellois","sierra","leonean","somali","sudanese","tanzanian","togolese",
  "tunisian","ugandan","zambian","zimbabwean","african","north","african",
  "south","african","sub-saharan","saharan",
  "afghan","armenian","azerbaijani","bahraini","bangladeshi","bhutanese","bruneian",
  "burmese","cambodian","chinese","cypriot","emirati","filipino","georgian","hong",
  "konger","indian","indonesian","iranian","iraqi","israeli","japanese","jordanian",
  "kazakh","khmer","korean","kuwaiti","kyrgyz","laotian","lao","lebanese","malaysian",
  "maldivian","mongolian","myanmar","nepalese","nepali","omani","pakistani","palestinian",
  "qatari","saudi","singaporean","sinhalese","sri","lankan","syrian","taiwanese",
  "tajik","thai","tibetan","timorese","turkish","turkmen","uzbek","vietnamese","yemeni",
  "asian","central","asian","east","asian","south","asian","southeast","asian","arabian","arab",
  "albanian","andorran","austrian","belarusian","belgian","bosnian","bulgarian",
  "catalan","croatian","czech","danish","dutch","english","estonian","european",
  "faroese","finnish","french","german","greek","greenlandic","hungarian","icelandic",
  "irish","italian","kosovar","latvian","liechtensteiner","lithuanian","luxembourgish",
  "macedonian","maltese","moldovan","monégasque","monegasque","montenegrin","norwegian",
  "polish","portuguese","romanian","russian","san","marinese","scottish","serbian",
  "slovak","slovenian","spanish","swedish","swiss","ukrainian","welsh","scandinavian",
  "nordic","balkan","slavic","baltic","mediterranean","iberian","bavarian","sicilian",
  "tuscan","catalonian","basque","galician","andalusian",
  "american","argentine","argentinian","bahamian","barbadian","belizean","bolivian",
  "brazilian","canadian","chilean","colombian","costa","rican","cuban","dominican",
  "ecuadorian","salvadoran","guatemalan","guyanese","haitian","honduran","jamaican",
  "mexican","nicaraguan","panamanian","paraguayan","peruvian","puerto","rican","quebecois",
  "surinamese","trinidadian","uruguayan","venezuelan","latin","hispanic","latino","latina",
  "latinx","caribbean","mesoamerican","amazonian","andean","patagonian",
  "australian","fijian","kiribati","marshallese","micronesian","nauruan","papuan",
  "samoan","tongan","tuvaluan","vanuatuan","aboriginal","polynesian","melanesian",
  "maori","new","zealander","kiwi","aussie","oceanic","pacific","islander",
  "cherokee","navajo","apache","sioux","inuit","aleut","hawaiian","incan","aztec",
  "mayan","zulu","maasai","tuareg","berber","bedouin","cossack","romani","kurdish",
  "yoruba","igbo","hausa","amhara",
  // Major cities & places
  "tokyo","kyoto","osaka","yokohama","beijing","shanghai","guangzhou","shenzhen",
  "hong","kong","taipei","seoul","busan","pyongyang","bangkok","chiang","mai",
  "phuket","hanoi","saigon","danang","singapore","kuala","lumpur","jakarta","bali",
  "manila","yangon","phnom","penh","vientiane","dhaka","kolkata","mumbai","delhi",
  "bangalore","chennai","jaipur","karachi","lahore","islamabad","kabul","tehran",
  "baghdad","damascus","jerusalem","riyadh","mecca","medina","istanbul","ankara",
  "london","manchester","liverpool","edinburgh","glasgow","dublin","paris","lyon",
  "marseille","nice","barcelona","madrid","seville","rome","milan","florence","venice",
  "naples","athens","amsterdam","brussels","berlin","munich","frankfurt","hamburg",
  "vienna","prague","budapest","warsaw","krakow","moscow","stockholm","oslo","helsinki",
  "copenhagen","reykjavik","lisbon","porto","zurich","geneva",
  "newyork","boston","chicago","seattle","sanfrancisco","losangeles","miami","austin",
  "denver","atlanta","philadelphia","washington","toronto","montreal","vancouver",
  "mexicocity","havana","sansalvador","bogota","quito","lima","caracas","santiago",
  "buenosaires","montevideo","saopaulo","riodejaneiro","brasilia",
  "cairo","alexandria","tripoli","tunis","casablanca","marrakech","lagos","nairobi",
  "kampala","capetown","johannesburg","addisababa","dubai","abudhabi","doha",
  "sahara","kalahari","amazon","andes","alps","himalayas","alaska","arctic","antarctic",
  "everest","kilimanjaro","mediterranean","atlantic","pacific","caribbean","baltic",
  "balkans","scandinavia","siberia","mongolia","tibet","patagonia","gobi","savanna",
  // Cultural / Religious / Temporal
  "buddhist","catholic","christian","hindu","muslim","islamic","jewish","sikh","jain",
  "shinto","taoist","confucian","orthodox","protestant","baptist","mormon","pagan",
  "secular","atheist","evangelical","quaker",
  "medieval","ancient","modern","contemporary","prehistoric","renaissance","baroque",
  "gothic","romanesque","victorian","edwardian","georgian","colonial","ottoman",
  "byzantine","mesozoic","jurassic","paleolithic","neolithic",
]);

function isSafeTitleCasedWord(tok: string): boolean {
  return SAFE_TITLECASED_WORDS.has(tok.toLowerCase());
}

/* ============================================================
   Script Generation
============================================================ */

function buildPrompt(p: ProjectRow) {
  const topic = p.topic ?? "Untitled video";
  const style = p.style ?? "modern";
  const tone = p.tone ?? "friendly";
  const language = p.language ?? "English";
  const seconds = lengthToSeconds(p.length);
  const targetWords = Math.round(seconds * 2.2);
  const minWords = Math.round(targetWords * 0.92);
  const instructions = p.topic_instructions;
  const hasInstructions = typeof instructions === "string" && instructions.trim().length > 0;

  return `
Write a YouTube-style narration script.

Constraints:
- Language: ${language}
- Tone: ${tone}
- Style: ${style}
- Topic: "${topic}"
- Target duration: ${seconds} seconds (~${targetWords} words)
- Minimum length: ${minWords} words (DO NOT be shorter)

${hasInstructions ? "Additional topic instructions:\n" + instructions!.trim() + "\n" : ""}

Write the script as ONE continuous piece of flowing narration — exactly the words the narrator will speak, nothing else.

The narration should naturally include:
- An opening hook that grabs attention (but do NOT write the word "Hook" or any label)
- The main content in clear, detailed paragraphs
- A brief recap near the end (but do NOT write "Recap" or "Summary")
- A closing call to action (but do NOT write "Call to action" or any label)

CRITICAL — no labels, headers, or structural markers:
- Do NOT write section names like "Hook:", "Title:", "Main script:", "Quick recap:", "Call to action:", "Intro:", "Outro:", "Body:", or any similar label.
- Do NOT number the sections.
- Do NOT use markdown headers (#), bold (**), or bullet points.
- Output ONLY the spoken words, as flowing prose paragraphs separated by blank lines.
- Every word you write WILL be read aloud by a text-to-speech voice, so write only what should be spoken.

Important:
- If the topic says a specific number (e.g. "5 tips", "10 places", "3 reasons"), you MUST cover EXACTLY that many items. Do not skip any.
- If the script is short, expand with substance (steps, examples, mini-story, details).
- Avoid filler and repetition, but do not be brief.
`.trim();
}
/* ============================================================
   🆕 Strip section labels from generated scripts
   ────────────────────────────────────────────────────────────
   Safety net for the script-header bug: even with prompt
   instructions, GPT occasionally prefixes lines with labels
   like "Hook:", "Call to action:", etc. These get read aloud
   by TTS and shown in captions. Strip them before TTS.
============================================================ */
function stripSectionLabels(script: string): string {
  if (!script) return script;

  // Labels GPT sometimes emits at the start of a line, optionally
  // numbered ("1) Hook:", "2. Main script:") and case-insensitive.
  const LABELS = [
    "title", "hook", "intro", "introduction", "main script", "main",
    "body", "script", "quick recap", "recap", "summary", "conclusion",
    "outro", "call to action", "cta", "closing",
  ];

  const labelPattern = new RegExp(
    "^\\s*(?:\\d+[\\.\\)]\\s*)?(?:" + LABELS.join("|") + ")\\s*[:\\-–—]\\s*",
    "i"
  );

  const cleaned = script
    .split("\n")
    .map((line) => {
      // Remove a leading label like "Hook:" or "3) Call to action -"
      let out = line.replace(labelPattern, "");
      // Also handle a line that is ONLY a label (e.g. "Hook" on its own line)
      const onlyLabel = new RegExp(
        "^\\s*(?:\\d+[\\.\\)]\\s*)?(?:" + LABELS.join("|") + ")\\s*$",
        "i"
      );
      if (onlyLabel.test(out)) out = "";
      return out;
    })
    .join("\n")
    // Collapse 3+ blank lines down to a max of 2
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return cleaned;
}
async function generateScriptWithOpenAI(p: ProjectRow) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const seconds = lengthToSeconds(p.length);
  const targetWords = Math.round(seconds * 2.2);
  const minWords = Math.round(targetWords * 0.92);
  const basePrompt = buildPrompt(p);

  async function runOnce(extra?: string) {
    const prompt = extra ? basePrompt + "\n\n" + extra : basePrompt;
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.7,
        messages: [
          { role: "system", content: "You write scripts that match the requested duration." },
          { role: "user", content: prompt },
        ],
      }),
    });
    const json: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(json?.error?.message || "OpenAI error (" + resp.status + ")");
    }
    const text: string = json?.choices?.[0]?.message?.content?.trim() || "";
    if (!text) throw new Error("OpenAI returned empty script");
    return text;
  }

  let script = await runOnce();
  let words = countWords(script);

  if (words < minWords) {
    script = await runOnce(
      "Too short (" + words + " words). Rewrite the FULL script to be at least " + minWords + " words (target ~" + targetWords + "). Add substance, not filler."
    );
    words = countWords(script);
  }

  if (words < minWords) {
    console.warn("[start-render] script still short: " + words + " (min " + minWords + ")");
  }

  // 🆕 Strip any section labels GPT may have emitted before TTS
  const beforeStrip = script;
  script = stripSectionLabels(script);
  if (script !== beforeStrip) {
    console.log("[start-render] stripped section labels from script");
  }

  return script;
}

/* ============================================================
   TTS — OpenAI
============================================================ */

async function generateTtsMp3(script: string, voiceId: string, voiceInstructions?: string) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const body: any = {
    model: process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts",
    voice: (voiceId || "coral").trim(),
    format: "mp3",
    input: script,
  };

  if (voiceInstructions) {
    body.instructions = voiceInstructions;
  }

  console.log("[tts] voice:", body.voice, "instructions:", voiceInstructions ? voiceInstructions.slice(0, 60) + "..." : "(none)");

  const resp = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (!resp.ok) {
    const t = await resp.text().catch(() => "");
    throw new Error("OpenAI TTS failed (" + resp.status + "): " + (t || "No body"));
  }
  return Buffer.from(await resp.arrayBuffer());
}

/* ============================================================
   TTS — ElevenLabs (for non-English)
============================================================ */

const ELEVENLABS_RENDER_VOICES: Record<string, {
  voiceId: string; model: string; languageCode: string;
}> = {
  vi: { voiceId: "0ggMuQ1r9f9jqBu50nJn", model: "eleven_v3",             languageCode: "vi" },
  th: { voiceId: "JBFqnCBsd6RMkjVDRZzb", model: "eleven_flash_v2_5",     languageCode: "th" },
  es: { voiceId: "pFZP5JQG7iQjIQuC4Bku", model: "eleven_multilingual_v2", languageCode: "es" },
  pt: { voiceId: "pFZP5JQG7iQjIQuC4Bku", model: "eleven_multilingual_v2", languageCode: "pt" },
  fr: { voiceId: "pFZP5JQG7iQjIQuC4Bku", model: "eleven_multilingual_v2", languageCode: "fr" },
  id: { voiceId: "pFZP5JQG7iQjIQuC4Bku", model: "eleven_multilingual_v2", languageCode: "id" },
  de: { voiceId: "9BWtsMINqrJLrRacOk9x", model: "eleven_multilingual_v2", languageCode: "de" },
  ja: { voiceId: "9BWtsMINqrJLrRacOk9x", model: "eleven_multilingual_v2", languageCode: "ja" },
  ko: { voiceId: "9BWtsMINqrJLrRacOk9x", model: "eleven_multilingual_v2", languageCode: "ko" },
  hi: { voiceId: "JBFqnCBsd6RMkjVDRZzb", model: "eleven_multilingual_v2", languageCode: "hi" },
  ar: { voiceId: "JBFqnCBsd6RMkjVDRZzb", model: "eleven_multilingual_v2", languageCode: "ar" },
  zh: { voiceId: "JBFqnCBsd6RMkjVDRZzb", model: "eleven_multilingual_v2", languageCode: "zh" },
};

const LANG_NAME_TO_CODE: Record<string, string> = {
  vietnamese: "vi", spanish: "es", portuguese: "pt", french: "fr",
  german: "de", japanese: "ja", korean: "ko", hindi: "hi",
  arabic: "ar", chinese: "zh", "chinese (mandarin)": "zh",
  indonesian: "id", thai: "th",
};

async function generateTtsElevenLabsRender(
  text: string,
  langCode: string,
  customVoiceId?: string | null
): Promise<Buffer> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("Missing ELEVENLABS_API_KEY");

  const config = ELEVENLABS_RENDER_VOICES[langCode] || ELEVENLABS_RENDER_VOICES["es"];
  const voiceId = customVoiceId || config.voiceId;

  console.log("[tts-elevenlabs] voice=" + voiceId + " model=" + config.model + " lang=" + config.languageCode);

  const resp = await fetch("https://api.elevenlabs.io/v1/text-to-speech/" + voiceId, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text,
      model_id: config.model,
      language_code: config.languageCode,
      voice_settings: { stability: 0.5, similarity_boost: 0.75, style: 0.3, use_speaker_boost: true },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error("ElevenLabs TTS failed (" + resp.status + "): " + errText);
  }

  return Buffer.from(await resp.arrayBuffer());
}

/* ============================================================
   Audio Upload
============================================================ */

async function uploadAudioAndGetPublicUrl(opts: {
  supabaseUrl: string;
  admin: AnySupabaseClient;
  bucket: string;
  userId: string;
  projectId: string;
  attempt: number;
  mp3: Buffer;
}) {
  const { supabaseUrl, admin, bucket, userId, projectId, attempt, mp3 } = opts;
  const objectPath = userId + "/" + projectId + "/attempt-" + attempt + ".mp3";

  const { error } = await admin.storage.from(bucket).upload(objectPath, mp3, {
    contentType: "audio/mpeg",
    upsert: true,
    cacheControl: "3600",
  });
  if (error) throw new Error(error.message);

  return {
    publicUrl: supabaseUrl + "/storage/v1/object/public/" + bucket + "/" + objectPath,
    objectPath,
  };
}

/* ============================================================
   Whisper Captions — with vocabulary hint (Commit 14.5)
============================================================ */

function buildWhisperHint(script: string | null | undefined): string {
  if (!script) return "";
  const trimmed = script.trim();
  if (!trimmed) return "";

  const HINT_MAX_CHARS = 800;
  if (trimmed.length <= HINT_MAX_CHARS) {
    return trimmed;
  }

  const half = Math.floor(HINT_MAX_CHARS / 2);
  const start = trimmed.slice(0, half);
  const end = trimmed.slice(-half);
  return start + " ... " + end;
}

async function transcribeWordsFromMp3(
  mp3: Buffer,
  scriptHint?: string | null
): Promise<CaptionWord[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const fd = new FormData();
  const blob = new Blob([new Uint8Array(mp3)], { type: "audio/mpeg" });
  fd.append("file", blob, "narration.mp3");
  fd.append("model", "whisper-1");
  fd.append("response_format", "verbose_json");
  fd.append("timestamp_granularities[]", "word");
  fd.append("timestamp_granularities[]", "segment");

  const hint = buildWhisperHint(scriptHint);
  if (hint) {
    fd.append("prompt", hint);
    console.log("[whisper] vocabulary hint length:", hint.length, "chars");
  }

  const resp = await fetch("https://api.openai.com/v1/audio/transcriptions", {
    method: "POST",
    headers: { Authorization: "Bearer " + apiKey },
    body: fd,
  });

  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(json?.error?.message || "Transcription failed (" + resp.status + ")");
  }

  const rawWords: any[] = Array.isArray(json?.words) ? json.words : [];
  const segments: any[] = Array.isArray(json?.segments) ? json.segments : [];

  const punctMap = new Map<number, string>();
  if (segments.length > 0) {
    let wordIdx = 0;
    for (const seg of segments) {
      const tokens = (seg.text || "").trim().split(/\s+/);
      for (const token of tokens) {
        if (wordIdx >= rawWords.length) break;
        const tokenWord = token.replace(/[^a-zA-Z0-9À-ÿ]/g, "");
        const rawWord = String(rawWords[wordIdx]?.word ?? "").trim().replace(/[^a-zA-Z0-9À-ÿ]/g, "");
        if (tokenWord.toLowerCase() === rawWord.toLowerCase() || tokenWord.length === 0) {
          const trailing = token.replace(/^[a-zA-Z0-9À-ÿ'']+/, "");
          if (trailing) punctMap.set(wordIdx, trailing);
          wordIdx++;
        }
      }
    }
  }

  return rawWords
    .map((w: any, i: number) => ({
      word: String(w.word ?? "").trim().replace(/^[,.\!?;:]+$/, "")
            + (punctMap.get(i) || ""),
      start: Number(w.start ?? 0),
      end: Number(w.end ?? 0),
    }))
    .filter(
      (w: CaptionWord) => w.word && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start
    );
}

/* ============================================================
   Scene Splitting (GPT) — with listicle detection (Commit 12.5)
============================================================ */

async function splitScriptIntoScenes(opts: {
  script: string;
  captionWords: CaptionWord[];
  topic: string;
  style: string;
  tone: string;
  durationSec: number;
  videoType: string;
}): Promise<Scene[]> {
  const { script, captionWords, topic, style, tone, durationSec, videoType } = opts;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const isVertical = videoType === "youtube_shorts" || videoType === "tiktok";
  const aspectRatio = isVertical ? "9:16 portrait (vertical)" : "16:9 landscape";

  function detectListicleCount(text: string): number {
    if (!text) return 0;
    const lower = text.toLowerCase();

    const listicleWords = ["landmarks","reasons","ways","tips","places","items","facts","things","mistakes","secrets","steps","habits","foods","cities","countries","destinations","people","myths","truths","signs","examples","ideas","strategies","tricks","ports","cars","movies","books","songs","apps","sites","brands","products","wonders","hacks","rules","lessons","types","kinds"];
    const wordPattern = listicleWords.join("|");

    const m1 = lower.match(/top\s+(\d{1,2})\b/);
    if (m1) {
      const n = Number(m1[1]);
      if (n >= 3 && n <= 25) return n;
    }
    const m2 = lower.match(new RegExp("\\b(\\d{1,2})\\s+(" + wordPattern + ")\\b"));
    if (m2) {
      const n = Number(m2[1]);
      if (n >= 3 && n <= 25) return n;
    }

    const numericMarkers = (text.match(/\b(?:\d{1,2}[.)]|number\s+\d{1,2}|#\d{1,2})/gi) || []).length;
    if (numericMarkers >= 4 && numericMarkers <= 25) return numericMarkers;

    return 0;
  }

  const expectedItems = detectListicleCount(script);

  const baseScenes = durationSec <= 60
    ? Math.max(4, Math.min(8, Math.round(durationSec / 8)))
    : Math.max(5, Math.min(15, Math.round(durationSec / 15)));

  const targetScenes = expectedItems > 0
    ? Math.max(baseScenes, Math.min(20, expectedItems + 2))
    : baseScenes;

  if (expectedItems > 0) {
    console.log("[scenes] listicle detected: " + expectedItems + " items → targetScenes=" + targetScenes);
  }

  const prompt = [
    "You are a professional video director creating scene breakdowns for a YouTube video.",
    "",
    "Topic: \"" + topic + "\"",
    "Style: " + style,
    "Tone: " + tone,
    "Duration: " + durationSec + " seconds",
    "Total words: " + captionWords.length,
    "Target scenes: " + targetScenes,
    "",
    "SCRIPT:",
    "\"\"\"",
    script,
    "\"\"\"",
    "",
    expectedItems > 0
      ? "This script is a LISTICLE/COUNTDOWN with " + expectedItems + " items. You MUST create one scene per item (plus intro and outro). Do NOT lump multiple items into one scene. Split into exactly " + targetScenes + " scenes total. For each provide:"
      : "Split this into exactly " + targetScenes + " visual scenes. For each provide:",
    "1. \"title\": short label (2-4 words)",
    "2. \"narrationText\": the exact script portion for this scene",
    "3. \"imagePrompt\": a SPECIFIC image generation prompt",
    "4. \"startWordIndex\": starting word index (0-based)",
    "5. \"endWordIndex\": ending word index (0-based, inclusive)",
    "6. \"transition\": one of \"crossfade\", \"fade-black\", \"slide-left\", \"zoom-in\"",
    "",
    "CRITICAL IMAGE PROMPT RULES:",
    "- NEVER combine two subjects in one scene.",
    "- Each scene MUST show ONE specific subject, location, or moment",
    "- If the script lists items, create a SEPARATE scene for EACH item",
    "- Each image must be VISUALLY DISTINCT from every other scene",
    "- Describe a SINGLE camera shot: wide establishing shot, close-up, aerial view, etc.",
    "- Include specific details: time of day, weather, lighting, colors, textures, architecture",
    "- If the narration mentions a specific place, describe THAT EXACT place",
    "- NO text, watermarks, labels, numbers, or writing in the image",
    "- Style: " + style + ", cinematic, high quality, " + aspectRatio + " aspect ratio, photorealistic",
    "",
    "SCENE RULES:",
    "- Create exactly " + targetScenes + " scenes (or close to it)",
    "- Cover the ENTIRE script with no gaps",
    "- Each scene: 5-15 seconds of narration",
    "- NEVER combine two different topics into one scene",
    "- Match scene breaks to natural topic transitions",
    "- First and last scene transition: \"fade-black\"",
    "- Vary other transitions for visual interest",
    "",
    "Respond with ONLY a valid JSON array. No markdown, no explanation.",
  ].join("\n");

  const resp = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
      temperature: 0.5,
      messages: [
        { role: "system", content: "You are a professional video director. Always respond with valid JSON arrays only." },
        { role: "user", content: prompt },
      ],
    }),
  });

  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(json?.error?.message || "OpenAI scene split error");
  }

  let rawText: string = json?.choices?.[0]?.message?.content?.trim() || "";
  rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");

  let rawScenes: SceneSplitResult[];
  try {
    rawScenes = JSON.parse(rawText);
  } catch {
    throw new Error("Failed to parse scene JSON from GPT");
  }

  if (!Array.isArray(rawScenes) || rawScenes.length === 0) {
    throw new Error("GPT returned empty scene array");
  }

  const validTransitions = ["crossfade", "fade-black", "slide-left", "zoom-in"];

  const wordTexts = captionWords.map((w) =>
    w.word.toLowerCase().replace(/[^a-z0-9]/g, "")
  );

  function findPhraseStart(text: string, searchAfter: number): number {
    if (!text) return -1;
    const phraseWords = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter((w) => w.length > 2);

    if (phraseWords.length < 3) return -1;

    const seqLen = 3;
    for (let offset = 0; offset < Math.min(phraseWords.length - seqLen + 1, 8); offset++) {
      const seq = phraseWords.slice(offset, offset + seqLen);
      for (let i = Math.max(0, searchAfter); i <= wordTexts.length - seqLen; i++) {
        let match = true;
        for (let j = 0; j < seqLen; j++) {
          if (!wordTexts[i + j].includes(seq[j])) {
            match = false;
            break;
          }
        }
        if (match) return i;
      }
    }

    for (let offset = 0; offset < Math.min(phraseWords.length - 1, 6); offset++) {
      const w1 = phraseWords[offset];
      const w2 = phraseWords[offset + 1];
      if (w1.length < 5 && w2.length < 5) continue;
      for (let i = Math.max(0, searchAfter); i <= wordTexts.length - 2; i++) {
        if (wordTexts[i].includes(w1) && wordTexts[i + 1].includes(w2)) {
          return i;
        }
      }
    }

    return -1;
  }

  let lastMatchedIdx = 0;

  const scenes: Scene[] = rawScenes.map((raw, i) => {
    const gptStartIdx = Math.max(0, Math.min(raw.startWordIndex ?? 0, captionWords.length - 1));

    let smartIdx = findPhraseStart(raw.narrationText || "", lastMatchedIdx);
    if (smartIdx < 0) {
      smartIdx = findPhraseStart(raw.title || "", lastMatchedIdx);
    }

    let finalIdx: number;
    if (smartIdx >= 0) {
      finalIdx = smartIdx;
    } else {
      finalIdx = Math.max(gptStartIdx, lastMatchedIdx);
    }

    if (i === 0) finalIdx = 0;

    const startSec = i === 0
      ? 0
      : Math.max(0, (captionWords[finalIdx]?.start ?? (i * (durationSec / rawScenes.length))) - 1.0);

    console.log(
      "[scenes] timing scene-" + i + " (" + (raw.title || "?") + "):" +
      " gptIdx=" + gptStartIdx +
      " smartIdx=" + smartIdx +
      " finalIdx=" + finalIdx +
      " startSec=" + startSec.toFixed(1) + "s"
    );

    lastMatchedIdx = finalIdx + 1;

    const transition = validTransitions.includes(raw.transition)
      ? (raw.transition as Scene["transition"])
      : "crossfade";

    return {
      index: i,
      title: raw.title || "Scene " + (i + 1),
      narrationText: raw.narrationText || "",
      imagePrompt: raw.imagePrompt || "",
      imageUrl: null,
      imageObjectPath: null,
      startSec,
      endSec: 0,
      transition,
    };
  });

  for (let i = 0; i < scenes.length - 1; i++) {
    scenes[i].endSec = scenes[i + 1].startSec;
  }
  scenes[scenes.length - 1].endSec = durationSec;

  for (let i = 0; i < scenes.length; i++) {
    if (scenes[i].endSec <= scenes[i].startSec) {
      scenes[i].endSec = scenes[i].startSec + (durationSec / scenes.length);
    }
  }

  for (const s of scenes) {
    console.log(
      "[scenes] FINAL scene-" + s.index +
      " (" + s.title + "): " +
      s.startSec.toFixed(1) + "s - " +
      s.endSec.toFixed(1) + "s (" +
      (s.endSec - s.startSec).toFixed(1) + "s)"
    );
  }

  return scenes;
}

/* ============================================================
   🆕 Commit 16a: Build a single Scene for audio-static videos
   ────────────────────────────────────────────────────────────
   When video_type === "audio_static", we skip scene splitting
   entirely. Instead we build a single Scene object that uses
   the user-provided image for the full video duration.
   
   The existing SceneRenderer in Video.tsx will handle this:
   - One scene means no transitions between scenes
   - The KenBurnsImage component animates the single image
   - Captions render normally based on caption_words timing
   
   Returns one Scene spanning [0, durationSec], with
   imageUrl=staticImageUrl and imageSource=staticImageSource.
============================================================ */

function buildSingleSceneForStatic(opts: {
  topic: string;
  durationSec: number;
  staticImageUrl: string;
  staticImageSource: string;
}): Scene[] {
  const { topic, durationSec, staticImageUrl, staticImageSource } = opts;

  // Validate that the source string is one of the allowed values.
  // Default to 'upload' if it's an unknown string.
  const validSources = ["upload", "pexels", "pixabay", "freepik", "dalle"] as const;
  type ValidSource = typeof validSources[number];
  const sourceTyped: ValidSource = validSources.includes(staticImageSource as ValidSource)
    ? (staticImageSource as ValidSource)
    : "upload";

  const scene: Scene = {
    index: 0,
    title: topic || "Audio video",
    narrationText: "",
    imagePrompt: "Static image provided by user for audio-first video",
    imageUrl: staticImageUrl,
    imageObjectPath: null, // image is at staticImageUrl; we don't track object path here
    startSec: 0,
    endSec: durationSec,
    transition: "fade-black",
    imageSource: sourceTyped,
  };

  console.log(
    "[scenes] audio_static: single scene built, " +
    "duration=" + durationSec + "s, " +
    "image=" + staticImageUrl.slice(0, 80) + "..."
  );

  return [scene];
}

/* ============================================================
   Image Generation (DALL-E)
============================================================ */

async function callImageApi(imagePrompt: string, imageSize?: string): Promise<Buffer> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("Missing OPENAI_API_KEY");

  const model = process.env.IMAGE_MODEL || "dall-e-3";
  const quality = process.env.IMAGE_QUALITY || "standard";
  const size = imageSize || process.env.IMAGE_SIZE || "1792x1024";

  const resp = await fetch("https://api.openai.com/v1/images/generations", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      prompt: imagePrompt,
      n: 1,
      size,
      quality,
      response_format: "b64_json",
    }),
  });

  const json: any = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    throw new Error(json?.error?.message || "Image gen failed (" + resp.status + ")");
  }

  const b64 = json?.data?.[0]?.b64_json;
  if (!b64) throw new Error("No image data returned");

  return Buffer.from(b64, "base64");
}

async function generateOneImage(imagePrompt: string, sceneTitle: string, imageSize?: string): Promise<Buffer> {
  try {
    return await callImageApi(imagePrompt, imageSize);
  } catch (err: any) {
    const msg = (err?.message || "").toLowerCase();
    console.warn("[scenes]   attempt 1 failed: " + err?.message);

    if (msg.includes("rate") || msg.includes("429") || msg.includes("too many")) {
      console.log("[scenes]   rate limited, waiting 8 seconds...");
      await new Promise((r) => setTimeout(r, 8000));
      try {
        return await callImageApi(imagePrompt, imageSize);
      } catch (err2: any) {
        console.warn("[scenes]   retry after rate limit also failed: " + err2?.message);
      }
    }

    if (msg.includes("safety") || msg.includes("policy") || msg.includes("content") || msg.includes("refused")) {
      const safePrompt = "A beautiful cinematic landscape photograph of " + sceneTitle + ". Golden hour lighting, dramatic clouds, photorealistic, no text, no people, no religious symbols. High quality professional photography.";
      console.log("[scenes]   retrying with safe prompt for: " + sceneTitle);
      try {
        return await callImageApi(safePrompt, imageSize);
      } catch (err3: any) {
        console.warn("[scenes]   safe prompt also failed: " + err3?.message);
      }
    }

    const fallbackPrompt = "Beautiful cinematic wide shot of " + sceneTitle + ". Dramatic lighting, vivid colors, photorealistic landscape, no text or watermarks.";
    console.log("[scenes]   retrying with fallback prompt for: " + sceneTitle);
    return await callImageApi(fallbackPrompt, imageSize);
  }
}

/* ============================================================
   Stock photo search — Pexels → Pixabay → FREEPIK
============================================================ */

type StockSearchResult = {
  url: string;
  photographer: string;
  photographerUrl: string;
  source: "pexels" | "pixabay" | "freepik";
};

async function searchPexelsForScene(
  searchQuery: string,
  orientation: "landscape" | "portrait"
): Promise<StockSearchResult | null> {
  const PEXELS_API_KEY = process.env.PEXELS_API_KEY;
  const PIXABAY_API_KEY = process.env.PIXABAY_API_KEY;
  const FREEPIK_API_KEY = process.env.FREEPIK_API_KEY;

  const words = searchQuery.toLowerCase().split(/\s+/).filter(Boolean);
  const tier1 = words.filter((w: string) => !["the","a","an","of","in","at","on","by","for","and","or","with","from"].includes(w)).slice(0, 4).join(" ");
  const tier2 = words.filter((w: string) => w.length >= 5).slice(0, 2).join(" ") || words.slice(0, 2).join(" ");
  const queries = [searchQuery, tier1, tier2].filter((q, i, arr) => q && arr.indexOf(q) === i);

  for (const query of queries) {
    if (PEXELS_API_KEY) {
      try {
        const params = new URLSearchParams({ query, orientation, per_page: "5", size: "large" });
        const resp = await fetch(`https://api.pexels.com/v1/search?${params}`, {
          headers: { Authorization: PEXELS_API_KEY },
        });
        if (resp.ok) {
          const data: any = await resp.json();
          const photos = data?.photos || [];
          if (photos.length > 0) {
            const photo = photos[Math.floor(Math.random() * Math.min(photos.length, 4))];
            console.log("[pexels]   ✅ Pexels hit for '" + query + "' by " + photo.photographer);
            return {
              url: orientation === "portrait" ? photo.src.portrait : photo.src.landscape,
              photographer: photo.photographer,
              photographerUrl: photo.photographer_url,
              source: "pexels",
            };
          }
        }
      } catch (err: any) {
        console.warn("[pexels] search error: " + err?.message);
      }
    }

    if (PIXABAY_API_KEY) {
      try {
        const pixOrientation = orientation === "portrait" ? "vertical" : "horizontal";
        const params = new URLSearchParams({
          key: PIXABAY_API_KEY, q: query,
          orientation: pixOrientation, per_page: "5",
          safesearch: "true", image_type: "photo",
        });
        const resp = await fetch(`https://pixabay.com/api/?${params}`);
        if (resp.ok) {
          const data: any = await resp.json();
          const hits = data?.hits || [];
          if (hits.length > 0) {
            const photo = hits[Math.floor(Math.random() * Math.min(hits.length, 4))];
            const url = photo.largeImageURL || photo.webformatURL;
            if (url) {
              console.log("[pixabay]  ✅ Pixabay hit for '" + query + "'");
              return {
                url,
                photographer: photo.user || "Pixabay",
                photographerUrl: `https://pixabay.com/users/${photo.user}-${photo.user_id}/`,
                source: "pixabay",
              };
            }
          }
        }
      } catch (err: any) {
        console.warn("[pixabay] search error: " + err?.message);
      }
    }

    if (FREEPIK_API_KEY) {
      try {
        const freepikOrientation = orientation === "portrait" ? "portrait" : "landscape";
        const params = new URLSearchParams({
          term: query,
          limit: "5",
          "filters[orientation]": freepikOrientation,
          "filters[content_type][photo]": "1",
        });

        const resp = await fetch(`https://api.freepik.com/v1/resources?${params}`, {
          headers: {
            "x-freepik-api-key": FREEPIK_API_KEY,
            "Accept": "application/json",
          },
        });

        if (resp.ok) {
          const data: any = await resp.json();
          const items: any[] = Array.isArray(data?.data) ? data.data : [];
          if (items.length > 0) {
            const photo = items[Math.floor(Math.random() * Math.min(items.length, 4))];
            const imgUrl = photo?.image?.source?.url
                        || photo?.image?.url
                        || photo?.preview?.url;
            if (imgUrl) {
              console.log("[freepik]  ✅ Freepik hit for '" + query + "'");
              return {
                url: imgUrl,
                photographer: photo?.author?.name || "Freepik",
                photographerUrl: photo?.author?.url || "https://www.freepik.com/",
                source: "freepik",
              };
            }
          }
        } else {
          const errText = await resp.text().catch(() => "");
          console.warn("[freepik]  Freepik error " + resp.status + ": " + errText.slice(0, 100));
        }
      } catch (err: any) {
        console.warn("[freepik] search error: " + err?.message);
      }
    }

    if (query !== searchQuery) {
      console.log("[image]    no results for '" + searchQuery + "', tried '" + query + "'");
    }
  }

  return null;
}

/* ============================================================
   Improved scene → search query
============================================================ */

async function convertSceneToSearchQuery(imagePrompt: string, topic: string, sceneTitle?: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const topicWords = topic.split(" ").filter(w => w.length > 3).slice(0, 2).join(" ");
    return (sceneTitle ? (sceneTitle + " " + topicWords).trim() : imagePrompt.split(" ").slice(0, 4).join(" ")).slice(0, 50);
  }

  try {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        temperature: 0.2,
        messages: [
          {
            role: "system",
            content: `You convert video scene descriptions into stock photo search queries for Pexels, Pixabay, and Freepik.

STRICT RULES:

1. NEVER include names of real people (politicians, celebrities, etc.) — stock libraries have no photos of them.
   BAD: "Trump tariffs trade war" → GOOD: "shipping containers port crane"
   BAD: "Biden speech podium" → GOOD: "politician podium speech crowd"

2. PLACES: ALWAYS append the country name, even if obvious. Stock libraries tag by country.
   "Da Nang beach" → "Da Nang Vietnam beach tropical"
   "Santorini sunset" → "Santorini Greece sunset white buildings"
   "Tokyo street" → "Tokyo Japan street neon night"
   "Paris cafe" → "Paris France cafe sidewalk"

3. FOOD/CUISINE: ALWAYS prepend the nationality. NEVER translate cultural dish names to generic concepts — preserve the original name AND add nationality.
   FAMOUS DISHES (preserve name + nationality):
     "bowl of pho" → "Vietnamese pho soup bowl noodles"
     "sushi platter" → "Japanese sushi platter"
     "tacos" → "Mexican tacos street food"
     "pad thai" → "Thai pad thai noodles"
   LESSER-KNOWN DISHES (CRITICAL — keep the original name, do not generalize):
     "che" → "Vietnamese che dessert beans coconut" (NOT "sweet dessert bowl")
     "hu tieu" → "Vietnamese hu tieu noodle soup" (NOT "noodle soup")
     "banh xeo" → "Vietnamese banh xeo crispy pancake" (NOT "savory pancake")
     "com tam" → "Vietnamese com tam broken rice grilled pork" (NOT "rice plate")
     "goi cuon" → "Vietnamese goi cuon fresh spring rolls rice paper" (NOT "spring rolls" — would match Chinese egg rolls)
     "nem ran" → "Vietnamese nem ran fried spring rolls" (NOT "fried rolls")
     "ca phe trung" → "Vietnamese egg coffee Hanoi cafe" (NOT "coffee cup")
     "bun cha" → "Vietnamese bun cha grilled pork noodles" (NOT "noodles bowl")
   The pattern: original-name + nationality + 1-2 visual descriptors.

4. SPECIFIC ANIMALS, OBJECTS, PLANTS: name them precisely.
   "cherry blossoms" → "cherry blossom Japan spring"
   "pyramid" → "Egyptian pyramids Giza desert"

5. Use 3-5 words. Think: "what physical object would a camera point at?"
   BAD: "economic growth" → GOOD: "stock market graph rising green"
   BAD: "political tension" → GOOD: "government building protest crowd"
   BAD: "technology future" → GOOD: "robot arm factory manufacturing"

6. NEVER use these stylistic adjectives: cinematic, dramatic, stunning, beautiful, golden hour, concept, abstract, conceptual.

7. For news/geopolitics topics use proven B-roll patterns:
   Trade/Economy → "cargo ship port aerial" or "stock market red graph"
   War/Military → "military helicopter aerial" or "soldiers training desert"
   Technology → "server room blue lights" or "circuit board macro"
   Politics → "government building exterior" or "protest crowd street"

8. TOPIC-CONTEXT FALLBACK: If the topic mentions a specific country or cuisine, AND the scene is a generic intro/outro/recap (no specific subject named), the query MUST include that country qualifier.
   Topic="Best Vietnamese street food" + Scene="recap of foods" → "Vietnamese street food market vendors" (NOT "street food market" — would match Turkish/generic markets)
   Topic="10 wonders of Egypt" + Scene="closing thoughts" → "Egypt monuments desert" (NOT "ancient ruins")
   Topic="Tokyo travel guide" + Scene="introduction" → "Tokyo Japan skyline neon" (NOT "city skyline")
   This is critical — generic scenes often pull wrong-country imagery without a country anchor.

Reply with ONLY the search query, nothing else.`,
          },
          {
            role: "user",
            content: `Video topic: "${topic}"
Scene title: "${sceneTitle || "(none)"}"
Scene description: "${imagePrompt}"

Best stock photo search query (3-5 words, country/nationality required, no person names):`,
          },
        ],
      }),
    });

    const json: any = await resp.json().catch(() => ({}));
    const query = json?.choices?.[0]?.message?.content?.trim();

    if (query && query.length > 0 && query.length < 80) {
      const cleaned = query.replace(/^["']|["']$/g, "").trim();
      if (cleaned.length > 0) {
        const tokens = cleaned.split(/\s+/);
        const sanitized = tokens.filter((tok: string) => {
          if (tok.length <= 2) return true;
          if (tok === tok.toUpperCase()) return true;
          if (/^[A-Z][a-z]{2,}$/.test(tok)) {
            return isSafeTitleCasedWord(tok);
          }
          return true;
        });
        return sanitized.length >= 2 ? sanitized.join(" ") : cleaned;
      }
    }
  } catch (err: any) {
    console.warn("[query] conversion failed: " + err?.message);
  }

  const topicWords = topic.split(" ").filter(w => w.length > 3).slice(0, 2).join(" ");
  const fallback = sceneTitle
    ? (sceneTitle + " " + topicWords).trim().slice(0, 50)
    : imagePrompt.split(" ").slice(0, 4).join(" ");

  return fallback;
}

/* ============================================================
   Scene Pipeline (split + generate images + upload)
============================================================ */

async function generateScenesWithImages(opts: {
  script: string;
  captionWords: CaptionWord[];
  topic: string;
  style: string;
  tone: string;
  durationSec: number;
  videoType: string;
  userId: string;
  projectId: string;
  attempt: number;
  supabaseUrl: string;
  admin: AnySupabaseClient;
  imageBucket: string;
  imageSource: string;
}): Promise<{ scenes: Scene[]; pexelsCredits: any[]; imageCost: number }> {
  const {
    script, captionWords, topic, style, tone, durationSec, videoType,
    userId, projectId, attempt, supabaseUrl, admin, imageBucket,
    imageSource,
  } = opts;

  const isVertical = videoType === "youtube_shorts" || videoType === "tiktok";
  const imageSize = isVertical ? "1024x1792" : "1792x1024";
  const stockOrientation = isVertical ? "portrait" as const : "landscape" as const;

  const useRealPhotos = imageSource === "real-photos";
  console.log("[scenes] imageSource:", imageSource, "useRealPhotos:", useRealPhotos);
  console.log("[scenes] videoType:", videoType, "imageSize:", imageSize);

  console.log("[scenes] splitting script into scenes...");

  const scenes = await splitScriptIntoScenes({
    script, captionWords, topic, style, tone, durationSec, videoType,
  });

  console.log("[scenes] got " + scenes.length + " scenes, generating images...");

  const credits: { photographer: string; photographerUrl: string; sceneIndex: number; source: string }[] = [];
  let stockCount = 0;
  let dalleCount = 0;
  const sourceCounts = { pexels: 0, pixabay: 0, freepik: 0, dalle: 0 };

  for (let i = 0; i < scenes.length; i++) {
    const scene = scenes[i];
    const label = "scene-" + String(scene.index).padStart(2, "0");

    try {
      if (useRealPhotos) {
        console.log("[scenes]   " + label + " (" + scene.title + "): searching stock libraries...");

        const searchQuery = await convertSceneToSearchQuery(scene.imagePrompt, topic, scene.title);
        console.log("[scenes]   " + label + ": search query = '" + searchQuery + "'");

        const stockResult = await searchPexelsForScene(searchQuery, stockOrientation);

        if (stockResult) {
          scene.imageUrl = stockResult.url;
          scene.imageSource = stockResult.source;
          credits.push({
            photographer: stockResult.photographer,
            photographerUrl: stockResult.photographerUrl,
            sceneIndex: scene.index,
            source: stockResult.source,
          });
          stockCount++;
          sourceCounts[stockResult.source]++;
          console.log("[scenes]   " + label + ": ✅ " + stockResult.source + " by " + stockResult.photographer);

          if (i < scenes.length - 1) {
            await new Promise((r) => setTimeout(r, 300));
          }
          continue;
        }

        console.log("[scenes]   " + label + ": no stock results, falling back to DALL-E");
      }

      console.log("[scenes]   " + label + " (" + scene.title + "): generating DALL-E image...");
      const imgBuffer = await generateOneImage(scene.imagePrompt, scene.title, imageSize);

      const objectPath = userId + "/" + projectId + "/attempt-" + attempt + "/" + label + ".png";
      const { error: upErr } = await admin.storage
        .from(imageBucket)
        .upload(objectPath, imgBuffer, {
          contentType: "image/png",
          upsert: true,
          cacheControl: "3600",
        });

      if (upErr) {
        console.warn("[scenes]   " + label + ": upload failed: " + upErr.message);
      } else {
        scene.imageUrl = supabaseUrl + "/storage/v1/object/public/" + imageBucket + "/" + objectPath;
        scene.imageObjectPath = objectPath;
        scene.imageSource = "dalle";
        dalleCount++;
        sourceCounts.dalle++;
        console.log("[scenes]   " + label + ": ✅ DALL-E done");
      }
    } catch (err: any) {
      console.error("[scenes]   " + label + ": ❌ ALL attempts failed: " + (err?.message || err));
    }

    if (i < scenes.length - 1) {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  const successCount = scenes.filter((s) => s.imageUrl).length;
  const failCount = scenes.length - successCount;
  const imageCost = dalleCount * 0.08;

  console.log(
    "[scenes] done: " + successCount + "/" + scenes.length + " images" +
    " (Pexels: " + sourceCounts.pexels +
    ", Pixabay: " + sourceCounts.pixabay +
    ", Freepik: " + sourceCounts.freepik +
    ", DALL-E: " + sourceCounts.dalle + ")" +
    " cost: $" + imageCost.toFixed(2) +
    " saved: $" + (stockCount * 0.08).toFixed(2) +
    (failCount > 0 ? " (" + failCount + " failed)" : "")
  );

  return { scenes, pexelsCredits: credits, imageCost };
}

/* ============================================================
   Webhook Trigger
============================================================ */

async function triggerRenderWebhook(opts: {
  projectId: string;
  attempt: number;
  secret: string;
}) {
  const url = (process.env.RENDER_WEBHOOK_URL || "").trim();
  if (!url) throw new Error("Missing RENDER_WEBHOOK_URL");

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.secret) headers["x-webhook-secret"] = opts.secret;

  const payload: any = { project_id: opts.projectId, attempt: opts.attempt };
  if (opts.secret) payload.secret = opts.secret;

  const timeoutMs = Number(process.env.RENDER_WEBHOOK_TIMEOUT_MS || 15000);
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const r = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await r.text().catch(() => "");
    if (!r.ok) {
      throw new Error("Render webhook failed (" + r.status + "): " + (text || "No body"));
    }
    console.log("[start-render] webhook ok: " + (text || "").slice(0, 300));
    return null;
  } catch (e: any) {
    if (e?.name === "AbortError") {
      throw new Error("Render webhook timed out after " + timeoutMs + "ms");
    }
    throw e;
  } finally {
    clearTimeout(t);
  }
}

/* ============================================================
   POST Handler
============================================================ */

export async function POST(req: Request) {
  const now = nowIso();

  try {
    const SUPABASE_URL = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").trim();
    const SERVICE_ROLE_KEY = (process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    const secret = (process.env.RENDER_WEBHOOK_SECRET || "").trim();
    const AUDIO_BUCKET = (process.env.AUDIO_BUCKET || "audio").trim();

    if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
      return NextResponse.json(
        { error: "Missing env: NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY" },
        { status: 500 }
      );
    }

    const authHeader = req.headers.get("authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!token) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });

    const { data: userData, error: userErr } = await admin.auth.getUser(token);
    const user = userData?.user;
    if (userErr || !user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    /* ── Usage guard ───────────────────────────────────────── */
    const { checkAndIncrementUsage } = await import("@/lib/usageGuard");
    const usageCheck = await checkAndIncrementUsage(user.id, "create");
    if (!usageCheck.allowed) {
      return NextResponse.json(
        { error: usageCheck.error, upgrade_required: true, used: usageCheck.used, limit: usageCheck.limit },
        { status: 429 }
      );
    }


    const body = await req.json().catch(() => ({} as any));
    const projectId = body?.project_id as string | undefined;
    const force = Boolean(body?.force);

    if (!projectId) {
      return NextResponse.json({ error: "Missing project_id" }, { status: 400 });
    }

    /* ── load project ──────────────────────────────────────── */
    // 🆕 Commit 16a: include static_image_url, static_image_source
    const { data: project, error: projErr } = await admin
      .from("projects")
      .select(
        "id,user_id,status,topic,topic_instructions,style,voice,length," +
        "resolution,language,tone,music,script,video_url," +
        "pending_video_url,active_job_id,render_attempt," +
        "voice_provider,voice_id,audio_url,audio_object_path," +
        "caption_words,scenes,video_type,image_source," +
        "elevenlabs_voice_id," +
        "static_image_url,static_image_source"
      )
      .eq("id", projectId)
      .eq("user_id", user.id)
      .single<ProjectRow>();

    if (projErr || !project) {
      return NextResponse.json(
        { error: projErr?.message || "Project not found" },
        { status: 404 }
      );
    }

    /* ── guard: already running ───────────────────────────── */
    const running = new Set(["queued", "processing", "rendering"]);
    if (!force && project.status && running.has(project.status)) {
      return NextResponse.json({
        ok: true,
        reused: true,
        status: project.status,
        render_attempt: project.render_attempt ?? 0,
        audio_url: project.audio_url ?? null,
      }, { status: 200 });
    }

    /* ── 🆕 Commit 16a: audio_static validation ─────────────
       For audio_static videos, the user must have selected an image
       before submitting. If static_image_url is missing, fail fast
       with a clear error so the frontend can guide them. */
    const projectVideoType = (project as any).video_type ?? "conventional";
    const isAudioStatic = projectVideoType === "audio_static";

    if (isAudioStatic && (!project.static_image_url || project.static_image_url.trim().length === 0)) {
      return NextResponse.json({
        error: "Audio-static videos require a static_image_url. Please choose or upload an image first."
      }, { status: 400 });
    }

    /* ── script ───────────────────────────────────────────── */
    const seconds = lengthToSeconds(project.length);
    const targetWords = Math.round(seconds * 2.2);
    const minWords = Math.round(targetWords * 0.92);

    let scriptGenerated = false;
    let script = project.script;

    if (!script || script.trim().length === 0 || countWords(script) < minWords) {
      script = await generateScriptWithOpenAI(project);
      scriptGenerated = true;

      const { error } = await admin
        .from("projects")
        .update({ script, updated_at: now, error_message: null })
        .eq("id", projectId)
        .eq("user_id", user.id);

      if (error) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
    }

    /* ── bump attempt ─────────────────────────────────────── */
    const nextAttempt = (project.render_attempt ?? 0) + 1;

    /* ── TTS -> upload -> Whisper ─────────────────────────── */
    const voiceLabel = (project.voice || "").toLowerCase().trim();
    const voiceMap: Record<string, string> = {
      "coral (warm female)": "coral",
      "nova (bright female)": "nova",
      "sage (calm male)": "sage",
      "ash (deep male)": "ash",
      "alloy (neutral)": "alloy",
      "echo (soft male)": "echo",
      "onyx (deep narrator)": "onyx",
      "shimmer (gentle female)": "shimmer",
      "fable (storyteller)": "fable",
      "ballad (expressive)": "ballad",
      "verse (clear)": "verse",
      "marin (crisp female)": "marin",
      "cedar (smooth male)": "cedar",
      "ai voice": "coral",
      "narrator": "onyx",
      "friendly": "nova",
      "serious": "ash",
    };
    const voiceId = voiceMap[voiceLabel] || "coral";
    console.log("[tts] voiceLabel:", JSON.stringify(voiceLabel), "→ voiceId:", voiceId);

    const toneLabel = (project.tone || "friendly").toLowerCase();
    const toneInstructions: Record<string, string> = {
      friendly: "Speak in a warm, friendly, and conversational tone. Be engaging and approachable, like talking to a good friend.",
      professional: "Speak in a clear, professional, and authoritative tone. Be measured and confident, like a news anchor.",
      excited: "Speak with high energy and enthusiasm! Be upbeat and dynamic, like a passionate presenter. Vary your pace for emphasis.",
      calm: "Speak in a calm, soothing, and measured tone. Be gentle and relaxed, like a meditation guide. Use a slower pace.",
    };
    const voiceInstructions = toneInstructions[toneLabel] || toneInstructions["friendly"];

    const projectLang = (project.language || "English").toLowerCase().trim();
    const langCode = LANG_NAME_TO_CODE[projectLang] || null;
    const hasElevenLabs = !!process.env.ELEVENLABS_API_KEY;
    const isNonEnglish = projectLang !== "english" && langCode;

    let userClonedVoiceId: string | null = project.elevenlabs_voice_id || null;
    if (!userClonedVoiceId) {
      try {
        const { data: profileRow } = await admin
          .from("user_profiles")
          .select("cloned_voice_id, plan")
          .eq("id", user.id)
          .single();
        if (profileRow?.cloned_voice_id && profileRow?.plan === "studio") {
          userClonedVoiceId = profileRow.cloned_voice_id;
          console.log("[tts] Phase 3: Auto-injecting cloned voice:", userClonedVoiceId);
        }
      } catch (profileErr) {
        console.warn("[tts] Could not fetch cloned voice from profile:", profileErr);
      }
    }

    let mp3: Buffer;
    if (userClonedVoiceId && hasElevenLabs) {
      const clonedLangCode = langCode || "en";
      console.log("[tts] Using cloned voice " + userClonedVoiceId + " for lang=" + project.language);
      mp3 = await generateTtsElevenLabsRender(script!, clonedLangCode, userClonedVoiceId);
      // 🆕 VC2 — record ElevenLabs premium voice usage
      await recordPremiumVoiceUsage(user.id, (script || "").length);
    } else if (isNonEnglish && hasElevenLabs && langCode) {
      console.log("[tts] Using ElevenLabs default for " + project.language + " (code: " + langCode + ")");
      mp3 = await generateTtsElevenLabsRender(script!, langCode, null);
      // 🆕 VC2 — record ElevenLabs premium voice usage
      await recordPremiumVoiceUsage(user.id, (script || "").length);
    } else {
      console.log("[tts] Using OpenAI TTS for " + project.language);
      mp3 = await generateTtsMp3(script!, voiceId, voiceInstructions);
    }

    const { publicUrl: audioUrl, objectPath: audioObjectPath } =
      await uploadAudioAndGetPublicUrl({
        supabaseUrl: SUPABASE_URL,
        admin,
        bucket: AUDIO_BUCKET,
        userId: user.id,
        projectId,
        attempt: nextAttempt,
        mp3,
      });

    const captionWords = await transcribeWordsFromMp3(mp3, script);
    console.log("[start-render] captionWords count:", captionWords.length, "first:", JSON.stringify(captionWords[0]));

    /* ── 🆕 Commit 16a: branch for scene generation ────────
       For audio_static videos, build a single Scene with the
       user-provided image and skip Pexels/DALL-E entirely.
       For all other video types, use the normal scene pipeline. */
    console.log("[start-render] video_type: " + projectVideoType +
                (isAudioStatic ? " (audio-first static)" : " (normal scene generation)"));

    let scenes: Scene[] | null = null;
    let pexelsCredits: any[] = [];
    let imageCost = 0;

    if (isAudioStatic) {
      // Audio-first static: skip scene splitting + image generation
      try {
        scenes = buildSingleSceneForStatic({
          topic: project.topic ?? "Audio video",
          durationSec: seconds,
          staticImageUrl: project.static_image_url!, // validated above
          staticImageSource: project.static_image_source ?? "upload",
        });
        pexelsCredits = []; // no stock attribution for static
        imageCost = 0;       // no image generation cost
        console.log("[start-render] audio_static: 1 scene, $0 image cost");
      } catch (err: any) {
        console.error("[start-render] AUDIO_STATIC SCENE BUILD FAILED:", err?.message);
        scenes = null;
      }
    } else {
      // Normal video: split script into scenes + generate per-scene images
      console.log("[start-render] starting scene generation (image_source: " + (project.image_source || "ai-art") + ")...");
      try {
        const result = await generateScenesWithImages({
          script: script!,
          captionWords,
          topic: project.topic ?? "Untitled",
          style: project.style ?? "cinematic",
          tone: project.tone ?? "friendly",
          durationSec: seconds,
          videoType: projectVideoType,
          userId: user.id,
          projectId,
          attempt: nextAttempt,
          supabaseUrl: SUPABASE_URL,
          admin,
          imageBucket: process.env.SCENE_IMAGE_BUCKET || "scene-images",
          imageSource: project.image_source || "ai-art",
        });

        scenes = result.scenes;
        pexelsCredits = result.pexelsCredits;
        imageCost = result.imageCost;

        const imgCount = scenes ? scenes.filter((s) => s.imageUrl).length : 0;
        console.log("[start-render] scenes: " + (scenes ? scenes.length : 0) + ", images: " + imgCount);
      } catch (err: any) {
        console.error("[start-render] SCENE GENERATION FAILED:", err?.message);
        console.error("[start-render] stack:", err?.stack);
        scenes = null;
      }
    }

    /* ── queue the project ────────────────────────────────── */
    const oldUrl = project.video_url;

    const { data: queuedRow, error: queueErr } = await admin
      .from("projects")
      .update({
        status: "queued",
        error_message: null,
        updated_at: now,
        queued_at: now,
        render_attempt: nextAttempt,
        active_job_id: null,
        pending_video_url: oldUrl ?? null,
        audio_url: audioUrl,
        audio_object_path: audioObjectPath,
        audio_updated_at: now,
        caption_words: captionWords,
        scenes: scenes,
        pexels_credits: pexelsCredits,
        image_cost_usd: imageCost,
      })
      .eq("id", projectId)
      .eq("user_id", user.id)
      .select("id,status,render_attempt,video_url,pending_video_url,audio_url")
      .single();

    if (queueErr) {
      return NextResponse.json({ error: queueErr.message }, { status: 400 });
    }

    /* ── project_renders row ──────────────────────────────── */
    await admin.from("project_renders").upsert(
      {
        project_id: projectId,
        user_id: user.id,
        attempt: nextAttempt,
        status: "queued",
        started_at: null,
        completed_at: null,
        render_started_at: null,
        render_completed_at: null,
      },
      { onConflict: "project_id,attempt" }
    );

    /* ── trigger webhook ──────────────────────────────────── */
    try {
      await triggerRenderWebhook({ projectId, attempt: nextAttempt, secret });
    } catch (err: any) {
      const message = err?.message || String(err);
      console.error("[start-render] webhook trigger failed:", message);

      await admin
        .from("projects")
        .update({ status: "error", error_message: message, updated_at: nowIso() })
        .eq("id", projectId)
        .eq("user_id", user.id);

      await admin
        .from("project_renders")
        .update({ status: "error", error_message: message, updated_at: nowIso() })
        .eq("project_id", projectId)
        .eq("attempt", nextAttempt);

      return NextResponse.json({ error: message }, { status: 500 });
    }

    /* ── success ──────────────────────────────────────────── */
    return NextResponse.json({
      ok: true,
      reused: false,
      scriptGenerated,
      requested_seconds: seconds,
      target_words: targetWords,
      min_words: minWords,
      actual_words: countWords(script!),
      render_attempt: (queuedRow as any)?.render_attempt ?? nextAttempt,
      status: (queuedRow as any)?.status ?? "queued",
      audio_url: (queuedRow as any)?.audio_url ?? audioUrl,
      caption_words_count: captionWords.length,
      scene_count: scenes?.length ?? 0,
      scene_images_count: scenes?.filter((s) => s.imageUrl).length ?? 0,
      image_source: isAudioStatic ? "static" : (project.image_source || "ai-art"),
      pexels_images: scenes?.filter((s) => s.imageSource === "pexels").length ?? 0,
      pixabay_images: scenes?.filter((s) => s.imageSource === "pixabay").length ?? 0,
      freepik_images: scenes?.filter((s) => s.imageSource === "freepik").length ?? 0,
      dalle_images: scenes?.filter((s) => s.imageSource === "dalle").length ?? 0,
      image_cost_usd: imageCost,
      cost_saved_usd: (scenes?.filter((s) => s.imageSource && s.imageSource !== "dalle").length ?? 0) * 0.08,
    }, { status: 200 });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || String(e) }, { status: 500 });
  }
}