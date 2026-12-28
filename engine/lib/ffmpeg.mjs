// Thin wrappers around ffmpeg/ffprobe shared by the edit engine.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

export const FFMPEG = process.env.FFMPEG_BIN || "ffmpeg";
export const FFPROBE = process.env.FFPROBE_BIN || "ffprobe";

// What ffmpeg may open when the plan came from outside (the helper turns this on; the author's command
// line leaves it off). ffmpeg picks a reader by what is inside a file, not by its name, and some readers
// are scripts that open other files: a text file named clip.mp4 that starts "ffconcat version 1.0" is read
// as a list of files to join. ffmpeg's own check stops such a list from spelling a path out of its folder,
// but not from following a link, and the list is one script reader among several. The guard has already
// decided which files a plan may name; this keeps ffmpeg from being talked into opening others, by
// holding every input to plain media containers and to local files.
const SAFE_FORMATS = "mov,matroska,webm,mp3,wav,flac,ogg,aac,image2,png_pipe,jpeg_pipe,webp_pipe";
let safeInputs = false;

/** Hold every ffmpeg and ffprobe input to plain media files on this disk. Off by default. */
export function setSafeInputs(on) {
  safeInputs = Boolean(on);
}

/**
 * `args` with the allowlists placed before each `-i`. Inputs the engine writes itself keep working:
 * a `-f lavfi` source is a graph the engine built, and a `-f concat` list is its own batch list.
 * Pure; exported for tests.
 */
export function guardInputs(args, on = safeInputs) {
  if (!on) return args;
  const out = [];
  let forced = null;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-f") forced = args[i + 1];
    if (a === "-i") {
      if (forced !== "lavfi") out.push("-protocol_whitelist", "file", "-format_whitelist", forced === "concat" ? `concat,${SAFE_FORMATS}` : SAFE_FORMATS);
      forced = null;
    }
    out.push(a);
  }
  return out;
}

/**
 * Make the working file `file` unless it is there already, and say whether it was made.
 *
 * `write(tmp)` writes it under another name, and it gets its own only once the write has ended. A
 * working file is reused because its name exists, so one a stopped run left half-written must never
 * carry that name: a render that is stopped (Cancel, the app quitting) is killed mid-write, and a cut
 * mix reused as "cached" is a video whose sound ends early with no error. The other name keeps the
 * file's ending, because ffmpeg picks what to write from it.
 */
export function madeWhole(file, write) {
  if (existsSync(file)) return false;
  const tmp = `${file}.part${path.extname(file)}`;
  rmSync(tmp, { force: true });
  write(tmp);
  renameSync(tmp, file);
  return true;
}

/** ffprobe arguments for one file, under the same allowlists. */
export function probeArgs(args, file) {
  return [...(safeInputs ? ["-protocol_whitelist", "file", "-format_whitelist", SAFE_FORMATS] : []), ...args, file];
}

export function run(args, { quiet = true } = {}) {
  const res = spawnSync(FFMPEG, ["-hide_banner", ...(quiet ? ["-loglevel", "error"] : []), "-y", ...guardInputs(args)], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  if (res.status !== 0) {
    const why = res.error ? res.error.message : res.signal ? `signal ${res.signal}` : `exit ${res.status}`;
    throw new Error(`ffmpeg failed (${why}): ${(res.stderr || "").trim().split("\n").slice(-12).join("\n")}`);
  }
  return res.stderr || "";
}

/**
 * A recording opened `sec` seconds in, with the picture that was on screen then as its first.
 *
 * A screen recorder writes a picture only when the screen changes, so `sec` can fall between two pictures
 * that are seconds apart. ffmpeg's own `-ss` throws away every picture before `sec`, the one on screen
 * then among them, and the next change is the first picture it hands over. A stretch that then called its
 * first picture time zero ran early by however long the screen had stood still, and one that began after
 * the file's last picture had no picture at all (#940).
 *
 * So the file is opened at the key frame before `sec` (`openAt`: ffmpeg still calls `sec` zero, and what
 * came earlier is below it), and `picturesFrom` is the start of the filter chain that reads it: `fps`
 * told to begin at zero keeps the last picture at or before zero and shows every later one when it was,
 * at `rate`. A screen that stood still until the recording was stopped has a picture track shorter than
 * its sound, so the last picture is held as far as `reach` seconds into the file, which is as far as the
 * caller reads.
 *
 * **Give such an input no length (`-t`).** ffmpeg counts one from the first picture it reads, which is
 * now the key frame and not `sec`, so the stretch would end early. End it in the chain (`trim`,
 * `-frames:v`): ffmpeg stops reading a file once its chain has what it asked for.
 */
export const openAt = (sec) => ["-noaccurate_seek", "-ss", String(sec)];
export const picturesFrom = ({ rate, reach, speed = 1 }) => `tpad=stop_mode=clone:stop_duration=${reach},setpts=PTS/${speed},fps=${rate}:start_time=0`;

/** ffmpeg with stderr returned even on success, for filters that report through the log (loudnorm, ebur128). */
export function runForLog(args) {
  const res = spawnSync(FFMPEG, ["-hide_banner", "-nostats", ...guardInputs(args)], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (res.status !== 0) throw new Error(`ffmpeg failed: ${(res.stderr || "").trim().split("\n").slice(-12).join("\n")}`);
  return res.stderr || "";
}

export function hasFfmpeg() {
  return spawnSync(FFMPEG, ["-version"]).status === 0;
}

let drawsCaptions = null;

/**
 * Whether this ffmpeg can draw captions on a video. It can when it was built with libass, which is what
 * its `ass` filter is; the ffmpeg inside Duct is from a release that carries it, and the one on a
 * contributor's machine may not be. Asked once.
 */
export function canDrawCaptions() {
  if (drawsCaptions === null) {
    const res = spawnSync(FFMPEG, ["-hide_banner", "-filters"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
    drawsCaptions = res.status === 0 && /^\s*\S+\s+ass\s+V->V/m.test(res.stdout || "");
  }
  return drawsCaptions;
}

/**
 * A file's path as the value of one filter option, for a filter that opens a file by itself (`ass`).
 *
 * A filter graph is read twice. The option's own reader takes a backslash, a colon and a quote as
 * syntax, so each is escaped; then the whole value is quoted for the graph's reader, where a quote
 * inside has to close the quotes, stand escaped, and open them again. A folder is a person's, and
 * may be called `Q4: Maya's cut [final]`, or sit on `C:\`.
 */
export function filterPath(file) {
  const option = file.replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/'/g, "\\'");
  return `'${option.replace(/'/g, "'\\''")}'`;
}

/** "30000/1001" | "30" | 30 → { num, den, value } */
export function parseRate(rate) {
  if (typeof rate === "number") return { num: rate, den: 1, value: rate };
  const [n, d = "1"] = String(rate).split("/");
  const num = Number(n);
  const den = Number(d);
  if (!num || !den) throw new Error(`Bad frame rate: ${rate}`);
  return { num, den, value: num / den };
}

/**
 * The frame rate Duct works at for a recording whose file says `rate`: that rate, or the nearest whole
 * fraction of it at `TOP_RATE` or under. 120 → 60, 240 → 60, 100 → 50, "120000/1001" → "60000/1001".
 *
 * What a file says is ffprobe's guess from the smallest gap between two pictures, not a count of
 * pictures. Duct's recorder asks for 30 a second and macOS hands them over on the screen's own beat, so
 * a take from a 120 Hz screen says 120: rendered at that, three frames in four were copies, the render
 * took 1.7 times as long, and the file was faster than the 60 most places take (#943). A whole fraction
 * keeps a recording that really is that fast even: every second or third picture, never a stutter.
 *
 * Cuts snap to this rate's frames and the render makes this many, so `probe`, `cut` and `render` must
 * all take it from here.
 */
export const TOP_RATE = 60;
export function workingRate(rate) {
  const { num, den, value } = parseRate(rate);
  const parts = Math.ceil(value / TOP_RATE - 1e-9);
  if (parts <= 1) return { num, den, value };
  // A rate given as a number that is not whole (59.94) has no fraction to keep exact.
  if (!Number.isInteger(num) || !Number.isInteger(den)) return parseRate(value / parts);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const shared = gcd(num, den * parts);
  return { num: num / shared, den: (den * parts) / shared, value: value / parts };
}

const probeCache = new Map();

/** Video size, frame rate, duration and audio stream count of a media file. */
export function probe(path) {
  const st = statSync(path);
  // The answer depends on what ffmpeg was allowed to read the file as, so the two modes never share one.
  const key = `${safeInputs ? "safe" : "any"}:${path}:${st.size}:${st.mtimeMs}`;
  if (probeCache.has(key)) return probeCache.get(key);
  const out = execFileSync(
    FFPROBE,
    probeArgs(["-v", "error", "-show_entries", "stream=codec_type,width,height,r_frame_rate:stream_side_data=rotation:format=duration", "-of", "json"], path),
    // stderr is kept (it ends up in the error's message) rather than written over whatever runs the engine.
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const json = JSON.parse(out);
  const video = json.streams.find((s) => s.codec_type === "video");
  // A phone stores a portrait clip on its side and says how far to turn it, and ffmpeg turns it as it
  // reads. The size here is the picture's as everything after this sees it, not as it lies in the file.
  const turned = Math.abs(Number(video?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
  const result = {
    width: (turned ? video?.height : video?.width) ?? null,
    height: (turned ? video?.width : video?.height) ?? null,
    rate: video ? video.r_frame_rate : null,
    duration: Number(json.format?.duration ?? 0),
    audioStreams: json.streams.filter((s) => s.codec_type === "audio").length,
  };
  probeCache.set(key, result);
  return result;
}

/** Exact frame count of a file's first video stream (decodes; use on small outputs and in tests). */
export function countFrames(path) {
  const out = execFileSync(
    FFPROBE,
    probeArgs(["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0"], path),
    { encoding: "utf8" },
  );
  return Number(out.trim());
}

/**
 * Video encoder arguments.
 * - "hw": Apple VideoToolbox HEVC (M1 media engine): fast, cool, low memory. macOS only.
 * - "x264": portable software H.264 (CI, Linux). Default off macOS.
 * - "draft": fast low-quality H.264 for review renders.
 * - "youtube": the upload master. H.264 High at CRF 14 (visually lossless), YouTube's recommended closed GOP
 *   of half the frame rate, 2 B-frames and BT.709 tags; slow, so only for the final render.
 */
export function encoderArgs(mode = process.platform === "darwin" ? "hw" : "x264") {
  switch (mode) {
    case "hw":
      return ["-c:v", "hevc_videotoolbox", "-q:v", "65", "-tag:v", "hvc1", "-pix_fmt", "yuv420p"];
    case "hw-h264":
      return ["-c:v", "h264_videotoolbox", "-q:v", "65", "-pix_fmt", "yuv420p"];
    case "draft":
      return ["-c:v", "libx264", "-preset", "veryfast", "-crf", "28", "-pix_fmt", "yuv420p"];
    case "x264":
      return ["-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p"];
    case "youtube":
      return [
        "-c:v", "libx264", "-preset", "slow", "-crf", "14", "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-g", "30", "-bf", "2", "-flags", "+cgop",
        "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", "-color_range", "tv",
      ];
    default:
      throw new Error(`Unknown encoder mode "${mode}" (hw | hw-h264 | x264 | draft | youtube)`);
  }
}

let majorVersion = null;
/** ffmpeg's major version (7+ reads option values from files with `-/option file`). */
export function ffmpegMajor() {
  if (majorVersion != null) return majorVersion;
  const out = spawnSync(FFMPEG, ["-version"], { encoding: "utf8" }).stdout || "";
  majorVersion = Number(out.match(/ffmpeg version n?(\d+)/)?.[1] ?? 6);
  return majorVersion;
}

/**
 * Arguments that hand ffmpeg a filter graph from a file, so long graphs never hit the command-line
 * length limit (128 KB per argument on Linux).
 */
export function filterGraphArgs(graph, file) {
  writeFileSync(file, graph);
  return ffmpegMajor() >= 7 ? ["-/filter_complex", file] : ["-filter_complex_script", file];
}
